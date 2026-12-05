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
  id: "prefer-ruff-import-sorting-over-isort",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/prefer-ruff-import-sorting-over-isort.md",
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

export async function collectPreferRuffImportSortingOverIsortDiagnostics(
  repoRoot: string,
  repository: RepositorySignals,
  warnings?: AnalysisWarning[],
  scanContext?: RepositoryScanContext,
): Promise<Diagnostic[]> {
  const context = scanContext ?? new RepositoryScanContext(repoRoot, warnings ?? []);
  const diagnostics: Diagnostic[] = [];
  for (const directory of await context.pythonProjectDirectories()) {
    const { usesIsort, usesRuff } =
      directory === "." ? repository.python : await collectPythonSignals(context, directory);
    if (!usesIsort || usesRuff) {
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

    const configPatterns = [/\bisort\b/gi];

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

      const found = findEvidenceLocation(configText, configPatterns);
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

    location ??= { path: path.posix.join(directory, "pyproject.toml"), line: 1, column: 1 };

    diagnostics.push(
      buildRepositoryDiagnostic(repository, meta, {
        location,
        message: `${directory === "." ? "Repository" : `Project "${directory}"`} appears to use isort without visible local Ruff import-sorting adoption.`,
        why: "Ruff can often cover import sorting in the same toolchain used for other Python checks.",
        suggestion:
          "If repository lint policy allows it, consider replacing isort with ruff check --select I or consolidating import sorting under Ruff.",
        measurementHint:
          "Compare import-sorting step duration and diff output after testing Ruff on the same files.",
        aiHandoff: `Review project "${directory}" at ${location.path}. Confirm actual isort commands, workflow cwd, selected files, inherited/shared policy and config ownership before considering migration. Ruff formatting does not sort imports: evaluate ruff check --select I separately. Compare isort profiles, custom sections, first/third-party classification, src roots, exclusions and aliased-import/comment behavior on the same files; preserve import-order side effects and intentional isort use. Do not remove root/sibling dependencies or alter shared/symlinked configs solely for this finding. Change only this project's own entrypoints/config after compatibility review and measure equivalent checks; local evidence alone does not prove slow CI work.`,
        score: 47,
      }),
    );
  }
  (warnings ?? context.warnings).push(...context.pythonWorkspaceWarnings);
  return diagnostics;
}
