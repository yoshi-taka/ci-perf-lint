import path from "node:path";
import type { AnalysisWarning, Diagnostic, RuleMeta } from "../types.ts";
import type { RepositorySignals } from "../repository-signals-types.ts";
import { RepositoryScanContext } from "../repository-scan-context.ts";
import {
  effectiveDependencyVersionSpec,
  versionSpecIsBelow,
} from "../repository-dependency-versions.ts";
import { buildRepositoryDiagnostic } from "./diagnostics.ts";
import { collectPeerUpgradeBlockers } from "../repository-peer-constraints.ts";
import { collectTypeScriptCompatibilityTests } from "../typescript-compatibility-matrix.ts";
import type { WorkflowDocument } from "../workflow.ts";

const meta = {
  id: "prefer-typescript-5-performance-milestone",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/prefer-typescript-5-performance-milestone.md",
} satisfies RuleMeta;

function milestoneWhy(versionSpec: string, nextMinor: number): string {
  if (nextMinor === 2) {
    return `TypeScript ${versionSpec} is below the 5.2 performance milestone, where the compiler improved some heavy type relation checks. The TypeScript team reported over 33% speed-up on a drizzle case.`;
  }

  if (nextMinor === 5) {
    return `TypeScript ${versionSpec} is below the 5.5 performance milestone, where the language service and public TypeScript API got notable allocator and monomorphization improvements. The TypeScript team reported 5-8% build speed-ups through the public API and 10-20% faster language service operations.`;
  }

  return `TypeScript ${versionSpec} is below the 5.9 performance milestone. The TypeScript 5.9 release notes describe caching for repeated intermediate type instantiations in complex libraries such as Zod or tRPC-style code, and also mention file existence check improvements of around 11%. TypeScript 5.7 adds extra startup wins on Node 22 through compile caching.`;
}

function milestoneSuggestion(versionSpec: string, nextMinor: number): string {
  return nextMinor === 9
    ? `If upgrading is feasible, move TypeScript from ${versionSpec} to at least 5.9.x.`
    : `If upgrading is feasible, move TypeScript from ${versionSpec} to at least 5.${nextMinor}.x before aiming for 5.9.x as the longer-term target.`;
}

function lineColumnForIndex(text: string, index: number): { line: number; column: number } {
  const before = text.slice(0, Math.max(0, index));
  const lines = before.split("\n");
  return {
    line: lines.length,
    column: lines.at(-1)?.length ? lines.at(-1)!.length + 1 : 1,
  };
}

function findTypeScriptDependencyLocation(packageJsonText: string): {
  line: number;
  column: number;
} {
  const keyMatch = /"typescript"\s*:/.exec(packageJsonText);
  return lineColumnForIndex(packageJsonText, keyMatch?.index ?? 0);
}

export async function collectTypeScriptMilestoneDiagnostics(
  repoRoot: string,
  repository: RepositorySignals,
  warnings?: AnalysisWarning[],
  scanContext?: RepositoryScanContext,
  workflows: readonly WorkflowDocument[] = [],
): Promise<Diagnostic[]> {
  const context = scanContext ?? new RepositoryScanContext(repoRoot, warnings ?? []);
  const diagnostics: Diagnostic[] = [];
  const compatibilityTests = await collectTypeScriptCompatibilityTests(workflows, context);
  for (const manifestPath of await context.workspacePackageJsonPaths()) {
    const packageJsonEntry = await context.loadPackageJson(manifestPath);
    const packageJsonText = packageJsonEntry.text ?? "";
    const packageJson = packageJsonEntry.value;
    if (
      !packageJson ||
      typeof packageJson.types === "string" ||
      typeof packageJson.typings === "string"
    ) {
      continue;
    }
    const versionSpec = await effectiveDependencyVersionSpec(context, "typescript", manifestPath);
    if (
      !versionSpec ||
      versionSpecIsBelow(versionSpec, [5, 0, 0]) !== false ||
      versionSpecIsBelow(versionSpec, [6, 0, 0]) !== true
    ) {
      continue;
    }
    const nextMinor = ([2, 5, 9] as const).find(
      (minor) => versionSpecIsBelow(versionSpec, [5, minor, 0]) === true,
    );
    if (!nextMinor) {
      continue;
    }
    const relativePath =
      path.relative(repoRoot, packageJsonEntry.path).replace(/\\/g, "/") || "package.json";
    const compatibilityTest = compatibilityTests
      .get(relativePath)
      ?.find((evidence) => evidence.versions.includes(versionSpec));
    if (compatibilityTest) {
      const diagnostic = buildRepositoryDiagnostic(repository, meta, {
        location: { path: relativePath, ...findTypeScriptDependencyLocation(packageJsonText) },
        severity: "suggestion",
        message: `${relativePath} retains TypeScript ${versionSpec} as a compatibility-test target in ${compatibilityTest.workflow} job "${compatibilityTest.job}" (tested versions: ${compatibilityTest.versions.join(", ")}).`,
        why: "This job explicitly installs multiple TypeScript versions in this package and then runs its compiler script. Updating the older test target would change the compatibility coverage, not merely improve tooling speed.",
        suggestion:
          "Preserve the existing compatibility-test targets. Change the version matrix only when the project's supported TypeScript versions change.",
        measurementHint:
          "Confirm every declared version still reaches the package's compiler check; benchmark production tooling separately from compatibility targets.",
        aiHandoff: `Review ${relativePath} and ${compatibilityTest.workflow} job "${compatibilityTest.job}". Preserve TypeScript compatibility coverage for ${compatibilityTest.versions.join(", ")}; do not replace an older test target solely for performance.`,
        score: 0,
      });
      diagnostic.compatibilityTest = compatibilityTest;
      diagnostics.push(diagnostic);
      continue;
    }
    const blockers = await collectPeerUpgradeBlockers(
      context,
      manifestPath,
      "typescript",
      versionSpec,
      [5, nextMinor],
    );
    const blockedBy = blockers
      .map(
        ({ dependency, version, range }) => `${dependency}@${version} (peer typescript ${range})`,
      )
      .join(", ");
    const location = findTypeScriptDependencyLocation(packageJsonText);

    diagnostics.push(
      buildRepositoryDiagnostic(repository, meta, {
        location: {
          path: relativePath,
          line: location.line,
          column: location.column,
        },
        message: `${relativePath === "package.json" ? "Repository" : relativePath} is on TypeScript ${versionSpec}, below the 5.${nextMinor} speed milestone.${blockers.length ? " Updating TypeScript alone conflicts with resolved dependency peers." : ""}`,
        why: `${milestoneWhy(versionSpec, nextMinor)}${blockers.length ? ` The selected package's resolved dependencies exclude the entire 5.${nextMinor}.x line: ${blockedBy}.` : ""}`,
        suggestion: blockers.length
          ? `Do not upgrade TypeScript alone. Review a coordinated update of ${blockedBy} before moving to TypeScript 5.${nextMinor}.x; retain the current pin if it is required for compatibility testing.`
          : milestoneSuggestion(versionSpec, nextMinor),
        measurementHint:
          "Compare type-check, transpile, and editor-facing build times before and after upgrading TypeScript to the next milestone release.",
        aiHandoff: blockers.length
          ? `Review ${relativePath}: ${blockedBy} excludes TypeScript 5.${nextMinor}.x. Do not upgrade TypeScript alone or widen peer ranges without evidence. Check whether this is an intentional compatibility test; preserve its target if so. Otherwise coordinate dependency upgrades and verify with the repository's approved checker.`
          : `Review ${relativePath}'s TypeScript dependency, not another workspace's. If compatibility allows, upgrade TypeScript from ${versionSpec} to at least 5.${nextMinor}.x${nextMinor === 9 ? "" : " as the next speed milestone, while keeping 5.9.x as the longer-term target"}. Preserve compiler options and published declaration compatibility; verify the same files and diagnostics with the repository's approved checker.`,
        score: nextMinor === 9 ? 50 : 47,
      }),
    );
  }
  return diagnostics;
}
