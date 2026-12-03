import path from "node:path";
import type { AnalysisWarning, Diagnostic, RuleMeta } from "../types.ts";
import type { RepositorySignals } from "../repository-signals-types.ts";
import { RepositoryScanContext } from "../repository-scan-context.ts";
import {
  packageJsonHasDependency,
  packageJsonDependencyVersionSpec,
} from "../repository-package-helpers.ts";
import {
  effectiveDependencyVersionSpec,
  versionSpecIsBelow,
} from "../repository-dependency-versions.ts";
import { shellNonDisplayInvocations } from "../rules/shared/shell-invocations.ts";
import { toolInvocations, invocationOptions } from "../rules/shared/tool-command-evidence.ts";
import { lineColumnForIndex } from "../rules/shared/command-patterns.ts";
import { buildRepositoryDiagnostic } from "./diagnostics.ts";
import {
  oxlintTypeCheckMeasurementHint,
  oxlintTypeCheckSuggestionForPackage,
  oxlintTypeCheckWhy,
  textRunsTscTypeCheck,
} from "../rules/shared/oxlint-type-check.ts";

const meta = {
  id: "prefer-oxlint-type-check-over-tsc",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/prefer-oxlint-type-check-over-tsc.md",
} satisfies RuleMeta;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function scriptLocation(
  packageJsonText: string,
  scriptName: string,
): { line: number; column: number } {
  const keyMatch = new RegExp(`"${escapeRegex(scriptName)}"\\s*:`).exec(packageJsonText);
  return lineColumnForIndex(packageJsonText, keyMatch?.index ?? 0);
}

export async function collectPackageJsonOxlintTypeCheckDiagnostics(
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
    if (!packageJson || !packageJsonHasDependency(packageJson, "oxlint")) {
      continue;
    }
    const oxlintDeclaration = packageJsonDependencyVersionSpec(packageJson, "oxlint")?.trim();
    if (oxlintDeclaration?.startsWith("npm:") && !oxlintDeclaration.startsWith("npm:oxlint@")) {
      continue;
    }
    const packageJsonText = packageJsonEntry.text ?? "";
    const scripts = asRecord(packageJson.scripts);
    if (!scripts || packageJsonText.length === 0) {
      continue;
    }

    const relativePath = path.relative(repoRoot, packageJsonEntry.path).replace(/\\/g, "/");
    let suggestion: string | undefined;

    for (const [scriptName, scriptCommand] of Object.entries(scripts)) {
      if (typeof scriptCommand !== "string" || !textRunsTscTypeCheck(scriptCommand)) {
        continue;
      }
      if (
        shellNonDisplayInvocations(scriptCommand).some(([tool]) =>
          ["cd", "pushd", "popd", "source", "."].includes(tool ?? ""),
        ) ||
        /(?:--(?:prefix|cwd|directory|filter|workspaces?)(?:[=\s]|$)|(?:^|\s)-(?:C|w)(?:[=\s]|$))/.test(
          scriptCommand,
        ) ||
        toolInvocations(scriptCommand).some((words) => {
          if (words[0]?.startsWith("tsc@")) {
            return true;
          }
          if (words[0] !== "tsc") {
            return false;
          }
          return invocationOptions(words).some(
            ({ name, value }) =>
              ["--project", "-p"].includes(name) &&
              (value === undefined ||
                /[$`\\]/.test(value) ||
                value.split("/").includes("..") ||
                path.posix.isAbsolute(value) ||
                /^[A-Za-z]:/.test(value)),
          );
        })
      ) {
        continue;
      }
      if (suggestion === undefined) {
        const oxlint = await effectiveDependencyVersionSpec(context, "oxlint", manifestPath);
        const typescript = await effectiveDependencyVersionSpec(
          context,
          "typescript",
          manifestPath,
        );
        const tsgolint = await effectiveDependencyVersionSpec(
          context,
          "oxlint-tsgolint",
          manifestPath,
        );
        const tsrs = await effectiveDependencyVersionSpec(context, "tsrs", manifestPath);
        const tsrsSpec = packageJsonDependencyVersionSpec(packageJson, "tsrs");
        // The text-lock resolver deliberately rejects prereleases; a canonical,
        // explicit tsrs prerelease declaration still establishes backend presence.
        const tsrsPresent =
          tsrs !== undefined ||
          Boolean(
            tsrsSpec &&
            /^(?:npm:tsrs@)?[\^~]?\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(tsrsSpec),
          );
        const tsgolint7 =
          tsgolint !== undefined &&
          versionSpecIsBelow(tsgolint, [7, 0, 0]) === false &&
          versionSpecIsBelow(tsgolint, [8, 0, 0]) === true;
        const needsTsrsDetection = tsrsPresent && !tsgolint7;
        suggestion = oxlintTypeCheckSuggestionForPackage({
          oxlintCurrent:
            oxlint !== undefined &&
            versionSpecIsBelow(oxlint, [1, needsTsrsDetection ? 92 : 51, 0]) === false,
          backendPresent: tsrsPresent || tsgolint7,
          minimumOxlint: needsTsrsDetection ? "1.92.0" : "1.51.0",
          typescript7:
            typescript !== undefined && versionSpecIsBelow(typescript, [7, 0, 0]) === false,
        });
      }

      const location = scriptLocation(packageJsonText, scriptName);
      diagnostics.push(
        buildRepositoryDiagnostic(repository, meta, {
          location: {
            path: relativePath || "package.json",
            line: location.line,
            column: location.column,
          },
          message: `package.json script "${scriptName}" runs a separate tsc type-check ("${scriptCommand}") while this package declares oxlint.`,
          why: oxlintTypeCheckWhy,
          suggestion,
          measurementHint: oxlintTypeCheckMeasurementHint,
          aiHandoff: `Review ${relativePath || "package.json"} script "${scriptName}". ${suggestion} These are this package's declaration/lockfile prerequisites, not proof of installed tool or config compatibility. Verify identical projects, source coverage, references and compiler diagnostics before replacing the standalone check; preserve compiler options and separate declaration/build emit. Do not borrow another workspace's oxlint, TypeScript or backend.`,
          score: 45,
        }),
      );
    }
  }

  return diagnostics;
}
