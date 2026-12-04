import path from "node:path";
import type { AnalysisWarning, Diagnostic, RuleMeta, SourceLocation } from "../types.ts";
import type { RepositorySignals } from "../repository-signals-types.ts";
import { RepositoryScanContext } from "../repository-scan-context.ts";
import {
  effectiveDependencyVersionSpec,
  versionSpecIsBelow,
} from "../repository-dependency-versions.ts";
import { buildRepositoryDiagnostic } from "./diagnostics.ts";
import { packageJsonMemberLocation } from "../package-json-locations.ts";
import { shellNonDisplayInvocations } from "../rules/shared/shell-invocations.ts";
import { toolInvocations } from "../rules/shared/tool-command-evidence.ts";
import {
  textRunsEslintWithoutConcurrency,
  textSelectsLegacyEslintConfig,
} from "../rules/shared/eslint-concurrency.ts";

const meta = {
  id: "prefer-eslint-concurrency",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/prefer-eslint-concurrency.md",
} satisfies RuleMeta;

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function normalizeRelativePath(repoRoot: string, filePath: string): string {
  return path.relative(repoRoot, filePath).replace(/\\/g, "/") || path.basename(filePath);
}

export async function collectPreferEslintConcurrencyDiagnostics(
  repoRoot: string,
  repository: RepositorySignals,
  warnings?: AnalysisWarning[],
  scanContext?: RepositoryScanContext,
): Promise<Diagnostic[]> {
  const context = scanContext ?? new RepositoryScanContext(repoRoot, warnings ?? []);
  const diagnostics: Diagnostic[] = [];
  for (const manifestPath of await context.workspacePackageJsonPaths()) {
    const packageJsonEntry = await context.loadPackageJson(manifestPath);
    const eslintVersionSpec = await effectiveDependencyVersionSpec(context, "eslint", manifestPath);
    if (!eslintVersionSpec) {
      continue;
    }
    const belowConcurrency = versionSpecIsBelow(eslintVersionSpec, [9, 34, 0]);
    const packageJsonText = packageJsonEntry.text ?? "";
    const relativePath = normalizeRelativePath(repoRoot, packageJsonEntry.path);
    const scripts = asRecord(packageJsonEntry.value?.scripts);
    // Upgrading within ESLint 9 does not make concurrency available in legacy mode.
    if (
      Object.values(scripts ?? {}).some(
        (command) => typeof command === "string" && textSelectsLegacyEslintConfig(command),
      )
    ) {
      continue;
    }

    if (versionSpecIsBelow(eslintVersionSpec, [9, 0, 0]) === false && belowConcurrency === true) {
      diagnostics.push(
        buildRepositoryDiagnostic(repository, meta, {
          location: {
            path: relativePath,
            ...packageJsonMemberLocation(
              packageJsonText,
              ["devDependencies", "dependencies", "optionalDependencies"],
              "eslint",
            ),
          },
          severity: "warning",
          message: `${relativePath} pins eslint ${eslintVersionSpec}, below the release that added multithread linting.`,
          why: "ESLint v9.34.0 added multithread linting and the --concurrency CLI flag. On large projects with multiple CPU cores, ESLint reports a speedup of roughly 1.30x to 3.01x once files are linted across worker threads, and the driver also spent years fixing config-loader caching regressions. Staying on an older ESLint leaves CI lint jobs single-threaded and slower.",
          suggestion:
            "Move the ESLint dependency to the latest 9.x release (at least 9.34), then enable multithread linting by passing --concurrency=auto in lint commands or package scripts.",
          measurementHint:
            "Compare ESLint wall-clock time before and after the upgrade and the --concurrency change, and re-measure on the actual CI runner because virtualized or limited CPU cores can reduce the gain.",
          aiHandoff: `Review ${relativePath} and raise its eslint dependency to the latest 9.x release (at least 9.34). Preserve this package's config format, plugin behavior and any explicitly selected legacy-config mode. Verify worker compatibility before enabling --concurrency=auto in its lint scripts; keep existing concurrency settings unchanged and confirm the same files are linted. Do not upgrade another workspace's ESLint by inference.`,
          score: 48,
        }),
      );
      continue;
    }

    if (belowConcurrency !== false) {
      continue;
    }

    if (!scripts) {
      continue;
    }

    const offendingScripts: string[] = [];
    for (const [scriptName, command] of Object.entries(scripts)) {
      if (
        typeof command !== "string" ||
        shellNonDisplayInvocations(command).some(([tool]) =>
          ["cd", "pushd", "popd", "source", "."].includes(tool ?? ""),
        ) ||
        /(?:--(?:prefix|cwd|directory|filter|workspaces?)(?:[=\s]|$)|(?:^|\s)-(?:C|w)(?:[=\s]|$))/.test(
          command,
        ) ||
        toolInvocations(command).some(([tool]) => tool?.startsWith("eslint@"))
      ) {
        continue;
      }
      if (textRunsEslintWithoutConcurrency(command)) {
        offendingScripts.push(scriptName);
      }
    }

    if (offendingScripts.length === 0) {
      continue;
    }

    const quotedScripts = offendingScripts.map((scriptName) => `"${scriptName}"`);
    const location: SourceLocation = {
      path: relativePath,
      ...packageJsonMemberLocation(packageJsonText, ["scripts"], offendingScripts[0]!),
    };

    diagnostics.push(
      buildRepositoryDiagnostic(repository, meta, {
        location,
        severity: "warning",
        message:
          offendingScripts.length === 1
            ? `${relativePath} script ${quotedScripts[0]} runs ESLint without multithread linting.`
            : `${relativePath} scripts run ESLint without multithread linting: ${quotedScripts.join(", ")}.`,
        why: "ESLint 9.34 and later can lint files across worker threads with --concurrency. The flag is opt-in and defaults to off, so lint scripts that do not pass it stay single-threaded and take longer on multi-core CI runners.",
        suggestion:
          "Pass --concurrency=auto to the ESLint invocation in the affected package scripts, or set a fixed thread count that matches the CI runner cores.",
        measurementHint:
          "Compare package script duration before and after adding --concurrency, and test auto against a fixed thread count on the actual CI runner because initialization-heavy configs or limited cores can reduce the gain.",
        aiHandoff: `Review ${relativePath} (its ESLint version evidence is ${eslintVersionSpec}) and add --concurrency=auto to its ESLint invocation in script ${quotedScripts[0]}. Do not change another workspace's ESLint dependency or scripts. Check the actual command version, config/plugin worker compatibility and runner CPU limits; keep an explicit concurrency setting unchanged. Leave the rest of each script unchanged and confirm the same files are linted.`,
        score: 40,
      }),
    );
  }
  return diagnostics;
}
