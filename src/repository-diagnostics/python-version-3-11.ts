import type { AnalysisWarning, Diagnostic } from "../types.ts";
import type { RepositorySignals } from "../repository-signals/types.ts";
import { RepositoryScanContext } from "../repository-scan-context.ts";
import { collectPythonVersionSignals } from "../repository-signals/tooling/python.ts";
import { buildRepositoryDiagnostic } from "./diagnostics.ts";
import {
  preferPython311MeasurementHint,
  preferPython311Meta as meta,
  preferPython311Suggestion,
  preferPython311Why,
} from "../rules/shared/python-versions.ts";

export async function collectPythonVersion311Diagnostics(
  repoRoot: string,
  repository: RepositorySignals,
  warnings?: AnalysisWarning[],
  scanContext?: RepositoryScanContext,
): Promise<Diagnostic[]> {
  const context = scanContext ?? new RepositoryScanContext(repoRoot, warnings ?? []);
  const diagnostics: Diagnostic[] = [];
  for (const directory of await context.pythonProjectDirectories()) {
    const occurrences =
      directory === "." && repository.python.versionOccurrences.length
        ? repository.python.versionOccurrences
        : await collectPythonVersionSignals(context, directory);
    const occurrence = occurrences[0];
    if (!occurrence) {
      continue;
    }

    diagnostics.push(
      buildRepositoryDiagnostic(repository, meta, {
        location: { path: occurrence.path, line: occurrence.line, column: 1 },
        message: `${directory === "." ? "Repository" : directory} has Python configuration below 3.11 (${occurrence.versionSpec}) in ${occurrence.path}.`,
        why: preferPython311Why,
        suggestion: preferPython311Suggestion,
        measurementHint: preferPython311MeasurementHint,
        aiHandoff: `Review ${occurrence.path} at ${occurrence.line}:1 for project "${directory}". This is local configuration evidence, not proof of the CI runtime or wasted work. Consider Python 3.11+ only for tooling that does not require an older runtime. Preserve supported-version matrices, requires-python/package support declarations and intentional compatibility environments; do not raise a support floor or remove an old-version test solely for speed. Verify the actual command/cwd and dependency compatibility, then measure total job time. Do not infer another project's version or upgrade all workspace members.`,
        score: 52,
      }),
    );
  }
  (warnings ?? context.warnings).push(...context.pythonWorkspaceWarnings);
  return diagnostics;
}
