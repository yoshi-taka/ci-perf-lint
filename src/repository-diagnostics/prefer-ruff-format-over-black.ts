import path from "node:path";
import type { AnalysisWarning, Diagnostic, RuleMeta, SourceLocation } from "../types.ts";
import type { RepositorySignals } from "../repository-signals-types.ts";
import { RepositoryScanContext } from "../repository-scan-context.ts";
import { buildRepositoryDiagnostic } from "./diagnostics.ts";
import {
  collectPythonSignals,
  pythonConfigInsideRepository,
} from "../repository-tooling-signals-python.ts";

const meta = {
  id: "prefer-ruff-format-over-black",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/prefer-ruff-format-over-black.md",
} satisfies RuleMeta;

const pythonToolSignalFileNames = [
  "pyproject.toml",
  "setup.cfg",
  "tox.ini",
  ".flake8",
  "requirements.txt",
  "requirements-dev.txt",
  "dev-requirements.txt",
  ".pre-commit-config.yaml",
  ".pre-commit-config.yml",
  "Pipfile",
  "Pipfile.lock",
  "poetry.lock",
  "uv.lock",
];

function lineColumnForIndex(text: string, index: number): { line: number; column: number } {
  const before = text.slice(0, Math.max(0, index));
  const lines = before.split("\n");
  return {
    line: lines.length,
    column: lines.at(-1)?.length ? lines.at(-1)!.length + 1 : 1,
  };
}

function findEvidenceLocation(
  text: string,
  patterns: RegExp[],
): { line: number; column: number } | undefined {
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match) {
      return lineColumnForIndex(text, match.index);
    }
  }
  return undefined;
}

function normalizeRelativePath(repoRoot: string, filePath: string): string {
  return path.relative(repoRoot, filePath).replace(/\\/g, "/") || path.basename(filePath);
}

export async function collectPreferRuffFormatOverBlackDiagnostics(
  repoRoot: string,
  repository: RepositorySignals,
  warnings?: AnalysisWarning[],
  scanContext?: RepositoryScanContext,
): Promise<Diagnostic[]> {
  const context = scanContext ?? new RepositoryScanContext(repoRoot, warnings ?? []);
  const diagnostics: Diagnostic[] = [];
  for (const directory of await context.pythonProjectDirectories()) {
    const { usesBlack, usesRuff } =
      directory === "." ? repository.python : await collectPythonSignals(context, directory);
    if (!usesBlack || usesRuff) {
      continue;
    }
    if (directory !== ".") {
      let hasRuffConfig = false;
      for (const fileName of ["ruff.toml", ".ruff.toml"]) {
        const configPath = context.resolve(directory, fileName);
        if (await context.pathExists(configPath)) {
          // An external effective config is unknown, not evidence for migration.
          await pythonConfigInsideRepository(context, configPath, directory);
          hasRuffConfig = true;
        }
      }
      if (hasRuffConfig) {
        continue;
      }
    }

    let location: SourceLocation | undefined;

    const configPatterns = [/\bblack\b/gi];

    for (const fileName of pythonToolSignalFileNames) {
      const relativePath = path.posix.join(directory, fileName);
      const configPath = context.resolve(relativePath);
      if (!(await context.pathExists(configPath))) {
        continue;
      }
      if (!(await pythonConfigInsideRepository(context, configPath, directory))) {
        continue;
      }
      const configText = await context.readTextFileOrWarn(configPath);
      if (!configText) {
        continue;
      }

      // In newly covered members, an isort compatibility profile is not a Black
      // invocation/dependency. Blanking preserves the original source positions.
      const evidenceText =
        directory === "."
          ? configText
          : configText.replace(
              /^[ \t]*profile[ \t]*=[ \t]*["']black["'][ \t]*(?:[#;][^\r\n]*)?\r?$/gm,
              (match) => match.replace(/[^\r\n]/g, " "),
            );
      const found = findEvidenceLocation(evidenceText, configPatterns);
      if (found) {
        location = { path: relativePath, line: found.line, column: found.column };
        break;
      }
    }

    if (!location && directory === ".") {
      const packageJsonEntry = await context.loadPackageJson();
      if (packageJsonEntry.text) {
        const found = findEvidenceLocation(packageJsonEntry.text, configPatterns);
        if (found) {
          location = {
            path: normalizeRelativePath(repoRoot, packageJsonEntry.path),
            line: found.line,
            column: found.column,
          };
        }
      }
    }

    if (!location && directory !== ".") {
      continue;
    }
    location ??= { path: path.posix.join(directory, "pyproject.toml"), line: 1, column: 1 };

    diagnostics.push(
      buildRepositoryDiagnostic(repository, meta, {
        location,
        message: `${directory === "." ? "Repository" : `Project "${directory}"`} appears to use Black without visible local Ruff formatting adoption.`,
        why: "Ruff can often replace a dedicated Python formatter path with a faster unified toolchain.",
        suggestion:
          "If repository formatting policy allows it, consider replacing Black with ruff format or consolidating formatting under Ruff.",
        measurementHint:
          "Compare formatter step duration and output parity after testing ruff format on the same files.",
        aiHandoff: `Review project "${directory}" at ${location.path}. Confirm the actual formatter commands, workflow cwd, pre-commit file selection, inherited/shared policy and config ownership before considering migration. Compare Black and ruff format on the same files and review known output differences, target Python version, preview/line-length settings and exclusions. Preserve intentional Black use; Ruff linting alone does not establish formatting adoption. Do not remove root/sibling dependencies or alter shared/symlinked configs solely for this finding. Change only this project's own entrypoints/config after compatibility review and measure equivalent formatter checks; local evidence alone does not prove slow CI work.`,
        score: 46,
      }),
    );
  }
  (warnings ?? context.warnings).push(...context.pythonWorkspaceWarnings);
  return diagnostics;
}
