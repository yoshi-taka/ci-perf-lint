import path from "node:path";
import type { AnalysisWarning, Diagnostic, RuleMeta } from "../types.ts";
import type { RepositorySignals } from "../repository-signals/types.ts";
import { RepositoryScanContext } from "../repository-scan-context.ts";
import {
  collectPackageNpmCompatibility,
  hasScriptLifecycleHooks,
} from "../repository-npm-compatibility.ts";
import {
  packageAllowsNodeRun,
  workflowsAllowNodeRun,
} from "../repository-node-run-compatibility.ts";
import type { WorkflowDocument } from "../workflow.ts";
import { isMap, isScalar, parseDocument } from "../yaml/index.ts";
import { buildRepositoryDiagnostic } from "./diagnostics.ts";
import { nodeRunRemediation } from "../rules/shared/node-run-diagnostics.ts";
import {
  detectSimpleNpmRunFromText,
  shellCommandSegments,
  lineColumnForIndex,
} from "../rules/shared/command-patterns.ts";
import { shellNonDisplayInvocations } from "../rules/shared/shell-invocations.ts";

const preferNodeRunOverNpmRunMeta = {
  id: "prefer-node-run-over-npm-run",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/prefer-node-run-over-npm-run.md",
} satisfies RuleMeta;

function packageJsonScriptLocations(
  packageJsonText: string,
): Map<string, { line: number; column: number }> {
  const locations = new Map<string, { line: number; column: number }>();
  // JSON was already validated by loadPackageJson. Match JSON's last-key-wins
  // behavior while retaining decoded keys and precise source offsets.
  const document = parseDocument(packageJsonText, { uniqueKeys: false });
  if (!isMap(document.contents)) {
    return locations;
  }
  const scripts = document.contents.items.findLast(
    (pair) => isScalar(pair.key) && pair.key.value === "scripts",
  )?.value;
  if (isMap(scripts)) {
    for (const pair of scripts.items) {
      if (isScalar(pair.key) && typeof pair.key.value === "string") {
        locations.set(pair.key.value, lineColumnForIndex(packageJsonText, pair.key.range[0]));
      }
    }
  }
  return locations;
}

function collectNpmRunScriptReferences(
  scriptCommand: string,
  scripts: Record<string, unknown>,
): {
  script: string;
  replacement: string;
}[] {
  const references: { script: string; replacement: string }[] = [];
  if (
    shellNonDisplayInvocations(scriptCommand).some(([tool]) =>
      ["cd", "pushd", "popd", "source", "."].includes(tool ?? ""),
    )
  ) {
    return references;
  }
  for (const command of shellCommandSegments(scriptCommand)) {
    const reference = detectSimpleNpmRunFromText(command);
    if (
      reference &&
      typeof scripts[reference.script] === "string" &&
      !hasScriptLifecycleHooks(scripts, reference.script)
    ) {
      references.push(reference);
    }
  }

  return references;
}

function npmCompatibilityEvidence(
  npm: Awaited<ReturnType<typeof collectPackageNpmCompatibility>>,
): string {
  const evidence: string[] = [];

  if (npm.npmrcRelevantSettings.length > 0) {
    evidence.push(
      `npmrc settings ${npm.npmrcRelevantSettings.map((setting) => `\`${setting}\``).join(", ")} in ${npm.npmrcFiles.map((file) => `\`${file}\``).join(", ")}`,
    );
  } else if (npm.npmrcFiles.length > 0) {
    evidence.push(`npmrc files ${npm.npmrcFiles.map((file) => `\`${file}\``).join(", ")}`);
  }

  if (npm.packageScriptEnvReferences.length > 0) {
    evidence.push(
      `package scripts reference npm-provided env in ${npm.packageScriptEnvReferences.map((name) => `"${name}"`).join(", ")}`,
    );
  }

  return evidence.length > 0
    ? `Visible npm-specific compatibility evidence: ${evidence.join("; ")}.`
    : "Package scan found no visible ancestor/local .npmrc file, matching pre/post lifecycle script, or npm-specific script environment reference.";
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function normalizeRelativePath(repoRoot: string, filePath: string): string {
  return path.relative(repoRoot, filePath).replace(/\\/g, "/") || path.basename(filePath);
}

export async function collectPackageJsonNodeRunDiagnostics(
  repoRoot: string,
  repository: RepositorySignals,
  warnings?: AnalysisWarning[],
  scanContext?: RepositoryScanContext,
  workflows: WorkflowDocument[] = [],
): Promise<Diagnostic[]> {
  if (!workflowsAllowNodeRun(workflows)) {
    return [];
  }
  const context = scanContext ?? new RepositoryScanContext(repoRoot, warnings ?? []);
  const diagnostics: Diagnostic[] = [];
  for (const manifestPath of await context.workspacePackageJsonPaths()) {
    const packageJsonEntry = await context.loadPackageJson(manifestPath);
    const packageJson = packageJsonEntry.value;
    const packageJsonText = packageJsonEntry.text ?? "";
    const scripts = asRecord(packageJson?.scripts);
    if (!scripts || packageJsonText.length === 0) {
      continue;
    }
    const relativePath = normalizeRelativePath(repoRoot, packageJsonEntry.path);
    let locations: ReturnType<typeof packageJsonScriptLocations> | undefined;
    let allowsNodeRun: boolean | undefined;
    let npm: Awaited<ReturnType<typeof collectPackageNpmCompatibility>> | undefined;

    for (const [scriptName, scriptCommand] of Object.entries(scripts)) {
      if (typeof scriptCommand !== "string") {
        continue;
      }

      const references = collectNpmRunScriptReferences(scriptCommand, scripts);
      if (references.length === 0) {
        continue;
      }
      allowsNodeRun ??= await packageAllowsNodeRun(context, manifestPath, packageJson!);
      if (!allowsNodeRun) {
        break;
      }
      locations ??= packageJsonScriptLocations(packageJsonText);
      const location = locations.get(scriptName);
      if (!location) {
        continue;
      }
      const scriptList = references.map((r) => r.script);
      const quotedScripts = scriptList.map((s) => `"${s}"`);
      const replacementText = references.map((r) => `\`${r.replacement}\``).join(" and ");
      npm ??= await collectPackageNpmCompatibility(context, manifestPath, packageJson!);
      const evidence = npmCompatibilityEvidence(npm);
      diagnostics.push(
        buildRepositoryDiagnostic(repository, preferNodeRunOverNpmRunMeta, {
          location: {
            path: relativePath,
            line: location.line,
            column: location.column,
          },
          message:
            references.length === 1
              ? `package.json script "${scriptName}" invokes package script ${quotedScripts[0]} through npm run.`
              : `package.json script "${scriptName}" invokes package scripts through npm run: ${quotedScripts.join(", ")}.`,
          why: "For simple package-script delegation on recent Node.js, node --run can avoid npm startup overhead. It is not a drop-in replacement when npm-specific behavior is required.",
          ...nodeRunRemediation,
          aiHandoff: `Review ${relativePath} script "${scriptName}". Only replace its npm run delegation(s) with ${replacementText} after checking the collected compatibility evidence. ${evidence} Ancestor/local npmrc files are potential evidence, not resolved effective configuration. Verify this package's Node.js version, workflow environment and user/global npm configuration separately.`,
          score: 30,
        }),
      );
    }
  }

  return diagnostics;
}
