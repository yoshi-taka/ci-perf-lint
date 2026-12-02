import path from "node:path";
import type { AnalysisWarning, Diagnostic, RuleMeta, Severity, Confidence } from "../types.ts";
import type { RepositorySignals } from "../repository-signals-types.ts";
import { RepositoryScanContext } from "../repository-scan-context.ts";
import {
  effectiveDependencyVersionSpec,
  versionSpecIsBelow,
} from "../repository-dependency-versions.ts";
import { parseSemverLikeVersionSpec } from "../repository-package-helpers.ts";
import { lineColumnForIndex } from "../rules/shared/command-patterns.ts";
import { buildRepositoryDiagnostic } from "./diagnostics.ts";

const dependencyNames = ["prisma", "@prisma/client"] as const;

interface PrismaMilestoneConfig {
  id: string;
  docsPath: string;
  milestone: readonly [number, number, number];
  severity: Severity;
  confidence: Confidence;
  why: string;
  suggestion: string;
  measurementHint: string;
  aiHandoff: (spec: string) => string;
  score: number;
}

function createPrismaMilestoneCollector(config: PrismaMilestoneConfig) {
  const meta = {
    id: config.id,
    severity: config.severity,
    confidence: config.confidence,
    docsPath: config.docsPath,
  } satisfies RuleMeta;

  return async function collect(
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

    const [major, minor, patch] = config.milestone;
    const resolved = await Promise.all(
      dependencyNames.map(async (name) => ({
        name,
        spec: await effectiveDependencyVersionSpec(context, name),
      })),
    );
    // Mixed major lines (for example prisma 5.x with @prisma/client 6.x) describe
    // one ecosystem. Keep the finding on the newest major instead of reporting
    // the same repository against several milestones.
    const resolvedMajors = resolved.flatMap((entry) => {
      if (!entry.spec) {
        return [];
      }
      const parsedMajor = parseSemverLikeVersionSpec(entry.spec).major;
      return parsedMajor === undefined ? [] : [parsedMajor];
    });
    if (resolvedMajors.length === 0 || Math.max(...resolvedMajors) !== major) {
      return [];
    }

    const offender = resolved.find((entry) => {
      if (!entry.spec) {
        return false;
      }
      const parsed = parseSemverLikeVersionSpec(entry.spec);
      return (
        parsed.major === major && versionSpecIsBelow(entry.spec, [major, minor, patch]) === true
      );
    });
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
        message: `Repository is on Prisma ${major} at ${offender.spec}, below the ${major}.${minor}.${patch} performance milestone.`,
        why: config.why,
        suggestion: config.suggestion,
        measurementHint: config.measurementHint,
        aiHandoff: config.aiHandoff(offender.spec),
        score: config.score,
      }),
    ];
  };
}

export const collectPreferPrisma4MinorPerformanceMilestoneDiagnostics =
  createPrismaMilestoneCollector({
    id: "prefer-prisma-4-minor-performance-milestone",
    docsPath: "docs/rules/prefer-prisma-4-minor-performance-milestone.md",
    milestone: [4, 8, 0],
    severity: "warning",
    confidence: "medium",
    why: "Prisma 4.8.0 reduced the query engine binary size by roughly half (for example, the Debian/OpenSSL 3.0 engine went from about 39 MB to 14 MB) and optimized how large schemas are loaded for the first query. Smaller engines and faster schema loading reduce download, install and cold-start work in CI; gains depend on platform, schema size and cache state.",
    suggestion:
      "If staying on Prisma 4.x, require prisma and @prisma/client 4.8.0 or later and refresh the lockfile. Prisma 4 is no longer supported, so treat a newer major (which also removes the engine binary) as a separate migration.",
    measurementHint:
      "Compare Prisma install/generate time, first-query latency on a large schema, and total CI duration before and after the bump, keeping cache and runner state comparable.",
    aiHandoff: (spec) =>
      `Update package.json so prisma and @prisma/client are at least 4.8.0 (currently ${spec}), regenerate the existing lockfile, and keep the Prisma schema and migrations unchanged. Run prisma validate, prisma generate and the test suite, and do not relax assertions. If a newer Prisma major is being considered, handle that as a separate migration.`,
    score: 40,
  });

export const collectPreferPrisma5MinorPerformanceMilestoneDiagnostics =
  createPrismaMilestoneCollector({
    id: "prefer-prisma-5-minor-performance-milestone",
    docsPath: "docs/rules/prefer-prisma-5-minor-performance-milestone.md",
    milestone: [5, 17, 0],
    severity: "warning",
    confidence: "medium",
    why: "Prisma 5.17.0 changed the queryRaw response format to reduce its average size, cutting serialization CPU overhead and memory use; the upstream report shows up to 2x faster queryRaw for large result sets. The gain depends on how much the workload uses queryRaw and on result size, so it is not a blanket CI speedup.",
    suggestion:
      "If you use queryRaw on large datasets while on Prisma 5.x, move prisma and @prisma/client to 5.17.0 or later and refresh the lockfile. Projects without queryRaw-heavy CI paths should not expect a measurable gain.",
    measurementHint:
      "Compare queryRaw latency, peak memory, and total job time on representative large result sets before and after the bump, holding cache and runner state constant.",
    aiHandoff: (spec) =>
      `Update package.json so prisma and @prisma/client are at least 5.17.0 (currently ${spec}) only if the repository uses queryRaw on large datasets, then regenerate the existing lockfile. Run prisma validate, prisma generate and the test suite, and confirm raw-query result shapes and types are unchanged. Do not relax assertions.`,
    score: 34,
  });

export const collectPreferPrisma6MinorPerformanceMilestoneDiagnostics =
  createPrismaMilestoneCollector({
    id: "prefer-prisma-6-minor-performance-milestone",
    docsPath: "docs/rules/prefer-prisma-6-minor-performance-milestone.md",
    milestone: [6, 16, 0],
    severity: "warning",
    confidence: "medium",
    why: "Prisma 6.16.0 makes the Rust-free ORM (query compiler) and driver adapters generally available and promotes the ESM-first prisma-client generator. That removes the Rust query engine binary from the client, lowering install and bundle size, reducing CPU overhead, and improving type-checking performance; upstream benchmarks also show faster queries. The bundling and startup gains require opting into the new generator and engine type, so a version bump alone may not change runtime behavior.",
    suggestion:
      'On Prisma 6.x, move prisma and @prisma/client to 6.16.0 or later, then evaluate the Rust-free prisma-client generator with engineType = "client" and a driver adapter for your database. Keep the existing generator until the migration is verified.',
    measurementHint:
      "Compare install/generate time, generated client size, type-check time, peak memory and query latency before and after enabling the Rust-free generator, holding cache and runner state constant.",
    aiHandoff: (spec) =>
      `Update package.json so prisma and @prisma/client are at least 6.16.0 (currently ${spec}) and regenerate the existing lockfile. Then follow the Prisma 6.16 migration guide to opt into the prisma-client generator, engineType = "client" and a driver adapter for the configured database. Run prisma validate, prisma generate and the test suite, keep the old generator until behavior is verified, and do not relax assertions.`,
    score: 44,
  });

export const collectPreferPrisma7MinorPerformanceMilestoneDiagnostics =
  createPrismaMilestoneCollector({
    id: "prefer-prisma-7-minor-performance-milestone",
    docsPath: "docs/rules/prefer-prisma-7-minor-performance-milestone.md",
    milestone: [7, 10, 0],
    severity: "warning",
    confidence: "medium",
    why: "Prisma 7.10.0 reduces ordinary query setup overhead (lazily building fluent-relation field maps in linear time) and optimizes query-plan execution (eagerly evaluating plans with one unconditional database operation and synchronously interpreting the rest; cached plans stay immutable). It builds on 7.4.0's query caching, which cut per-query compilation cost from roughly 0.1-1ms to 1-10µs at high cache-hit rates. Query-heavy CI suites can get faster, and install no longer needs the Rust engine binary. Be careful: Rust-free Prisma 7 connects more slowly per process in independent measurements, so suites that start many short-lived processes may see less gain or a regression. Measure total CI time, not just query time.",
    suggestion:
      "On Prisma 7.x below 7.10.0, move prisma and @prisma/client to 7.10.0 or later and refresh the lockfile. Keep the prisma.config.ts, driver adapter and generator setup unchanged.",
    measurementHint:
      "Compare total CI wall-clock time, per-process startup/connect time, query latency, memory and install time before and after, holding cache and runner state constant and including process-per-test-file workers.",
    aiHandoff: (spec) =>
      `Update package.json so prisma and @prisma/client are at least 7.10.0 (currently ${spec}) and regenerate the existing lockfile. Keep prisma.config.ts, the driver adapter and generator settings unchanged, run prisma validate, prisma generate and the full test suite, and compare total CI time including per-process startup. Do not relax assertions.`,
    score: 42,
  });
