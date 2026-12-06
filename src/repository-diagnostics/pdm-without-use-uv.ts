import type { AnalysisWarning, Diagnostic, RuleMeta, SourceLocation } from "../types.ts";
import type { RepositorySignals } from "../repository-signals-types.ts";
import type { AnyWorkflowDocument } from "../ci-types.ts";
import { RepositoryScanContext } from "../repository-scan-context.ts";
import { buildRepositoryDiagnostic } from "./diagnostics.ts";
import path from "node:path";
import {
  collectPdmSignals,
  pythonConfigInsideRepository,
} from "../repository-tooling-signals-python.ts";

const meta = {
  id: "pdm-without-use-uv",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/pdm-without-use-uv.md",
} satisfies RuleMeta;

const pdmConfigFileNames = ["pyproject.toml", "pdm.toml"] as const;

function pdmConfigLocation(text: string): { line: number; column: number } | undefined {
  const patterns = [/\[tool\.pdm\]/i, /^\[pdm\]/im];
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

export async function collectPdmWithoutUseUvDiagnostics(
  repoRoot: string,
  repository: RepositorySignals,
  warnings?: AnalysisWarning[],
  scanContext?: RepositoryScanContext,
  documents: readonly AnyWorkflowDocument[] = [],
): Promise<Diagnostic[]> {
  const context = scanContext ?? new RepositoryScanContext(repoRoot, warnings ?? []);
  const diagnostics: Diagnostic[] = [];
  for (const directory of await context.pythonProjectDirectories()) {
    const localConfigPath = context.resolve(directory, "pdm.toml");
    if (
      (await context.pathExists(localConfigPath)) &&
      !(await pythonConfigInsideRepository(context, localConfigPath, directory))
    ) {
      continue; // Unknown effective config; local writes would follow this link.
    }
    // Repository advice needs checked-in manager evidence, not workflow-only
    // usage that may belong to an undeclared child or a foreign checkout.
    const lockPath = context.resolve(directory, "pdm.lock");
    const hasLocalPdmEvidence =
      ((await context.pathExists(lockPath)) &&
        (await pythonConfigInsideRepository(context, lockPath, directory))) ||
      ((await context.pathExists(localConfigPath)) &&
        (await pythonConfigInsideRepository(context, localConfigPath, directory)));
    const evidenceWorkflows = directory === "." ? documents : [];
    const signals = await collectPdmSignals(context, evidenceWorkflows, directory);
    if (!hasLocalPdmEvidence || !signals.usesPdm || signals.usesUv) {
      continue;
    }
    let location: SourceLocation | undefined;

    for (const fileName of pdmConfigFileNames) {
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

      const found = pdmConfigLocation(configText);
      if (found) {
        location = { path: relativePath, line: found.line, column: found.column };
        break;
      }
    }

    location ??= {
      path: path.posix.join(
        directory,
        (await context.pathExists(context.resolve(directory, "pdm.toml")))
          ? "pdm.toml"
          : (await context.pathExists(context.resolve(directory, "pdm.lock")))
            ? "pdm.lock"
            : "pyproject.toml",
      ),
      line: 1,
      column: 1,
    };

    diagnostics.push(
      buildRepositoryDiagnostic(repository, meta, {
        location,
        message: `${directory === "." ? "Repository" : `Project "${directory}"`} uses PDM without "use_uv = true" configured.`,
        why: "PDM can use uv for dependency resolution and installation through its use_uv configuration. This speeds up lock operations and package installation. PDM's build backend alone does not imply use of the PDM package manager.",
        suggestion:
          'Install uv and run "pdm config --local use_uv true", which writes use_uv = true to pdm.toml.',
        measurementHint: "Compare pdm lock and install times before and after enabling use_uv.",
        aiHandoff: `Review project "${directory}" at ${location.path}. Confirm this project actually uses PDM for lock/install work, not only pdm-backend builds. Check PDM >=2.19 and uv availability, PEP 582 layout, editable VCS requirements, source filters, resolution exclusions and lock/update strategies before changing the experimental backend. If compatible, run "pdm config --local use_uv true" from this project's own directory to update its pdm.toml, not pyproject.toml or global/root/sibling config. Check shared/symlinked config ownership before writing. Preserve intentional backend choices and compare equivalent lock/install/test results. Verify workflow cwd separately; local evidence alone does not prove CI waste.`,
        score: 46,
      }),
    );
  }
  (warnings ?? context.warnings).push(...context.pythonWorkspaceWarnings);
  return diagnostics;
}
