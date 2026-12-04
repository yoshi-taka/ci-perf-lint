import type { AnalysisWarning, Diagnostic, RuleMeta, SourceLocation } from "../types.ts";
import type { RepositorySignals } from "../repository-signals-types.ts";
import { RepositoryScanContext } from "../repository-scan-context.ts";
import { buildRepositoryDiagnostic } from "./diagnostics.ts";
import path from "node:path";
import {
  collectHatchSignals,
  pythonConfigInsideRepository,
} from "../repository-tooling-signals-python.ts";

const meta = {
  id: "hatch-without-uv-installer",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/hatch-without-uv-installer.md",
} satisfies RuleMeta;

const hatchConfigFileNames = ["pyproject.toml", "hatch.toml"] as const;

function hatchConfigLocation(text: string): { line: number; column: number } | undefined {
  const patterns = [
    /\[tool\.hatch\.envs?(?:\.[^\]]+)?\]/i,
    /^\[envs?(?:\.[^\]]+)?\]/im,
    /\[tool\.hatch\]/i,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match) {
      const before = text.slice(0, Math.max(0, match.index));
      const lines = before.split("\n");
      return { line: lines.length, column: (lines.at(-1)?.length ?? 0) + 1 };
    }
  }
  return undefined;
}

export async function collectHatchWithoutUvInstallerDiagnostics(
  repoRoot: string,
  repository: RepositorySignals,
  warnings?: AnalysisWarning[],
  scanContext?: RepositoryScanContext,
): Promise<Diagnostic[]> {
  const context = scanContext ?? new RepositoryScanContext(repoRoot, warnings ?? []);
  const diagnostics: Diagnostic[] = [];
  for (const directory of await context.pythonProjectDirectories()) {
    const overridePath = context.resolve(directory, "hatch.toml");
    if (
      (await context.pathExists(overridePath)) &&
      !(await pythonConfigInsideRepository(context, overridePath, directory))
    ) {
      continue; // Effective override is unknown; do not advise editing its link.
    }
    const signals = await collectHatchSignals(context, directory, true);
    if (!signals.usesHatch || signals.usesUvInstaller) {
      continue;
    }
    let location: SourceLocation | undefined;

    for (const fileName of hatchConfigFileNames) {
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

      const found = hatchConfigLocation(configText);
      if (found) {
        location = { path: relativePath, line: found.line, column: found.column };
        break;
      }
    }

    location ??= { path: path.posix.join(directory, "pyproject.toml"), line: 1, column: 1 };

    diagnostics.push(
      buildRepositoryDiagnostic(repository, meta, {
        location,
        message: `${directory === "." ? "Repository" : `Project "${directory}"`} uses Hatch without installer = "uv" configured.`,
        why: "Hatch virtual environments can use uv instead of pip/virtualenv for dependency installation and environment creation. Actual savings depend on the selected environments and dependencies; Hatch build metadata alone does not establish slow CI work.",
        suggestion:
          'After checking compatibility, set installer = "uv" in [tool.hatch.envs.default] in pyproject.toml (or [envs.default] in hatch.toml), or in the specific virtual environment that needs it.',
        measurementHint:
          "Compare hatch environment creation time before and after adding the uv installer setting.",
        aiHandoff: `Review project "${directory}" at ${location.path}. Confirm Hatch actually manages the relevant CI virtual environment, not just builds/publishing. Check pip-specific dependencies, custom environment plugins, templates and overrides before considering installer = "uv" in [tool.hatch.envs.default] in this project's pyproject.toml or [envs.default] in its hatch.toml. Prefer the specific environment when necessary; preserve intentional pip environments. Do not edit root/sibling projects or infer their settings; check shared/symlinked config ownership before editing. Verify actual workflow cwd and environment selection, and compare equivalent installs/tests; this finding alone does not establish CI waste.`,
        score: 46,
      }),
    );
  }
  (warnings ?? context.warnings).push(...context.pythonWorkspaceWarnings);
  return diagnostics;
}
