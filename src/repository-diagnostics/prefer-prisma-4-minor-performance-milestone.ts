import path from "node:path";
import type { AnalysisWarning, Diagnostic, RuleMeta } from "../types.ts";
import type { RepositorySignals } from "../repository-signals-types.ts";
import { RepositoryScanContext } from "../repository-scan-context.ts";
import {
  effectiveDependencyVersionSpec,
  versionSpecIsBelow,
} from "../repository-dependency-versions.ts";
import { parseSemverLikeVersionSpec } from "../repository-package-helpers.ts";
import { lineColumnForIndex } from "../rules/shared/command-patterns.ts";
import { buildRepositoryDiagnostic } from "./diagnostics.ts";

const meta = {
  id: "prefer-prisma-4-minor-performance-milestone",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/prefer-prisma-4-minor-performance-milestone.md",
} satisfies RuleMeta;

const MILESTONE: readonly [number, number, number] = [4, 8, 0];

const dependencyNames = ["prisma", "@prisma/client"] as const;

function isBelowMilestone(spec: string | undefined): spec is string {
  if (!spec) {
    return false;
  }
  const { major } = parseSemverLikeVersionSpec(spec);
  return major === 4 && versionSpecIsBelow(spec, MILESTONE) === true;
}

export async function collectPreferPrisma4MinorPerformanceMilestoneDiagnostics(
  repoRoot: string,
  repository: RepositorySignals,
  warnings?: AnalysisWarning[],
  scanContext?: RepositoryScanContext,
): Promise<Diagnostic[]> {
  const context = scanContext ?? new RepositoryScanContext(repoRoot, warnings ?? []);
  const packageJsonEntry = await context.loadPackageJson();
  if (!packageJsonEntry.value) {
    return [];
  }

  const resolved = await Promise.all(
    dependencyNames.map(async (name) => ({
      name,
      spec: await effectiveDependencyVersionSpec(context, name),
    })),
  );
  const offender = resolved.find((entry) => isBelowMilestone(entry.spec));
  if (!offender?.spec) {
    return [];
  }

  const packageJsonText = packageJsonEntry.text ?? "";
  const keyMatch = new RegExp(`"${offender.name.replace(/[/@]/g, "\\$&")}"\\s*:`).exec(
    packageJsonText,
  );
  const location = lineColumnForIndex(packageJsonText, keyMatch?.index ?? 0);
  const relativePath =
    path.relative(repoRoot, packageJsonEntry.path).replace(/\\/g, "/") || "package.json";

  return [
    buildRepositoryDiagnostic(repository, meta, {
      location: {
        path: relativePath,
        line: location.line,
        column: location.column,
      },
      message: `Repository is on Prisma 4 at ${offender.spec}, below the 4.8.0 engine-size and schema-load milestone.`,
      why: "Prisma 4.8.0 reduced the query engine binary size by roughly half (for example, the Debian/OpenSSL 3.0 engine went from about 39 MB to 14 MB) and optimized how large schemas are loaded for the first query. Smaller engines and faster schema loading reduce download, install and cold-start work in CI; gains depend on platform, schema size and cache state.",
      suggestion:
        "If staying on Prisma 4.x, require prisma and @prisma/client 4.8.0 or later and refresh the lockfile. Prisma 4 is no longer supported, so treat a newer major (which also removes the engine binary) as a separate migration.",
      measurementHint:
        "Compare Prisma install/generate time, first-query latency on a large schema, and total CI duration before and after the bump, keeping cache and runner state comparable.",
      aiHandoff: `Update package.json so prisma and @prisma/client are at least 4.8.0, regenerate the existing lockfile, and keep the Prisma schema and migrations unchanged. Run prisma validate, prisma generate and the test suite, and do not relax assertions. If a newer Prisma major is being considered, handle that as a separate migration.`,
      score: 40,
    }),
  ];
}
