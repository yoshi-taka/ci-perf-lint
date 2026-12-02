import path from "node:path";
import type { AnalysisWarning, Diagnostic, RuleMeta } from "../types.ts";
import type { RepositorySignals } from "../repository-signals-types.ts";
import { RepositoryScanContext } from "../repository-scan-context.ts";
import { collectPackageNpmCompatibility } from "../repository-npm-compatibility.ts";
import { buildRepositoryDiagnostic } from "./diagnostics.ts";
import { nodeRunRemediation } from "../rules/shared/node-run-diagnostics.ts";
import {
  detectSimpleNpmRunFromText,
  shellCommandSegments,
} from "../rules/shared/command-patterns.ts";
import { shellNonDisplayInvocations } from "../rules/shared/shell-invocations.ts";

const preferNodeRunOverNpmRunMeta = {
  id: "prefer-node-run-over-npm-run",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/prefer-node-run-over-npm-run.md",
} satisfies RuleMeta;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function lineColumnForIndex(text: string, index: number): { line: number; column: number } {
  const before = text.slice(0, Math.max(0, index));
  const lines = before.split("\n");
  return {
    line: lines.length,
    column: lines.at(-1)?.length ? lines.at(-1)!.length + 1 : 1,
  };
}

function findPackageJsonScriptLocation(
  packageJsonText: string,
  scriptName: string,
): { line: number; column: number } {
  const keyMatch = new RegExp(`"${escapeRegex(scriptName)}"\\s*:`).exec(packageJsonText);
  return lineColumnForIndex(packageJsonText, keyMatch?.index ?? 0);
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
    if (reference && typeof scripts[reference.script] === "string") {
      references.push(reference);
    }
  }

  return references;
}

function npmCompatibilityEvidence(
  npm: Awaited<ReturnType<typeof collectPackageNpmCompatibility>>,
  scripts: string[],
): string {
  const evidence: string[] = [];
  const lifecycleHooks: string[] = [];
  for (const script of scripts) {
    for (const hook of [`pre${script}`, `post${script}`]) {
      if (npm.lifecycleHookScripts.includes(hook)) {
        lifecycleHooks.push(hook);
      }
    }
  }

  if (lifecycleHooks.length > 0) {
    evidence.push(`lifecycle hooks ${lifecycleHooks.join("/")}`);
  }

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
): Promise<Diagnostic[]> {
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
    let npm: Awaited<ReturnType<typeof collectPackageNpmCompatibility>> | undefined;

    for (const [scriptName, scriptCommand] of Object.entries(scripts)) {
      if (typeof scriptCommand !== "string") {
        continue;
      }

      const references = collectNpmRunScriptReferences(scriptCommand, scripts);
      if (references.length === 0) {
        continue;
      }

      const location = findPackageJsonScriptLocation(packageJsonText, scriptName);
      const scriptList = references.map((r) => r.script);
      const quotedScripts = scriptList.map((s) => `"${s}"`);
      const replacementText = references.map((r) => `\`${r.replacement}\``).join(" and ");
      npm ??= await collectPackageNpmCompatibility(context, manifestPath, packageJson!);
      const evidence = npmCompatibilityEvidence(npm, scriptList);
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
