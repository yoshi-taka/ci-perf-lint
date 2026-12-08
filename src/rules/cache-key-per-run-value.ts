import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { WorkflowDocument, WorkflowStep } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import {
  perRunCacheKeySeverity,
  type PerRunCacheSeverity,
} from "./shared/per-run-cache-key-decision.ts";
import { manualCacheStepMatchesDependencyFamily } from "./shared/workflow-caches.ts";
import { jobIsStaticallyDisabled, stepIsStaticallyDisabled } from "./shared/workflow-jobs.ts";
import type { DependencyFamily } from "./shared/tools.ts";

const meta = {
  id: "cache-key-per-run-value",
  severity: "warning",
  confidence: "high",
  docsPath: "docs/rules/cache-key-per-run-value.md",
} satisfies RuleMeta;

const dependencyFamilies: readonly DependencyFamily[] = [
  "npm",
  "pnpm",
  "yarn",
  "bun",
  "pip",
  "pipenv",
  "poetry",
  "uv",
  "go",
  "maven",
  "gradle",
  "sbt",
  "bundler",
  "nuget",
];

const extraDependencyCachePattern =
  /(?:^|\/)(?:node_modules|ccache|sccache|\.ccache|vcpkg|bazel|bazel-disk-cache|\.turbo|\.nx\/cache|ms-playwright|\.cache\/(?:pre-commit|prek|hatch)|\.m2|\.gitlibs|\.cargo|\.gradle|\.ivy2)(?:\/|$)/i;

// Context property lookup is case-insensitive in the Actions runner.
const perRunValuePattern =
  /\bgithub\.(?:sha|run_id|run_number|run_attempt)\b|\bgithub\.event\.pull_request\.head\.sha\b|\bgithub\.event\.merge_group\.head_sha\b/i;

function cachePathEntries(step: WorkflowStep): string[] {
  const value = step.with?.path;
  if (typeof value === "string") {
    return value
      .split("\n")
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
  }
  if (Array.isArray(value)) {
    return value.filter((entry): entry is string => typeof entry === "string");
  }
  return [];
}

function isDependencyCache(step: WorkflowStep): boolean {
  if (dependencyFamilies.some((family) => manualCacheStepMatchesDependencyFamily(step, family))) {
    return true;
  }
  return cachePathEntries(step).some((entry) =>
    extraDependencyCachePattern.test(entry.replaceAll("\\", "/")),
  );
}

function cacheKey(step: WorkflowStep): string | undefined {
  const key = step.with?.key;
  return typeof key === "string" ? key : undefined;
}

function hasRestoreKeys(step: WorkflowStep): boolean {
  const value = step.with?.["restore-keys"];
  if (typeof value === "string") {
    return value.trim().length > 0;
  }
  if (Array.isArray(value)) {
    return value.some((entry) => typeof entry === "string" && entry.trim().length > 0);
  }
  return false;
}

interface Offender {
  step: WorkflowStep;
  key: string;
  path: string;
  severity: Exclude<PerRunCacheSeverity, "none">;
}

export const cacheKeyPerRunValueRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    const findings: Diagnostic[] = [];

    for (const job of workflow.jobs) {
      if (jobIsStaticallyDisabled(job)) {
        continue;
      }

      const offenders: Offender[] = [];
      for (const step of job.steps) {
        if (stepIsStaticallyDisabled(step)) {
          continue;
        }
        const key = cacheKey(step);
        if (!key || !perRunValuePattern.test(key) || !isDependencyCache(step)) {
          continue;
        }

        const severity = perRunCacheKeySeverity({
          dependencyCache: true,
          perRunKey: true,
          hasRestoreKeys: hasRestoreKeys(step),
        });
        if (severity === "none") {
          continue;
        }

        offenders.push({
          step,
          key,
          path: cachePathEntries(step).join(", ") || "dependency cache",
          severity,
        });
      }

      if (offenders.length === 0) {
        continue;
      }

      const anchor = offenders[0]!;
      const hasWarning = offenders.some((offender) => offender.severity === "warning");
      const paths = [...new Set(offenders.map((offender) => offender.path))].join("; ");
      const keys = [...new Set(offenders.map((offender) => offender.key))].join("; ");

      findings.push(
        buildDiagnostic(
          workflow,
          meta,
          anchor.step.withNode ?? anchor.step.usesNode ?? anchor.step.node,
          {
            severity: hasWarning ? "warning" : "suggestion",
            message: `Job "${job.id}" keys the ${paths} cache with a per-run value (${keys}), so an entry cannot be restored by a later run.`,
            why: "A cache key containing github.sha, run_id, run_number or run_attempt changes on every run. Dependency and compiler caches are meant to be reused across runs, so the exact entry is never read again while each run uploads a new copy and evicts older useful entries.",
            suggestion: hasWarning
              ? "Key dependency caches on stable inputs (lockfile hash, runner OS, tool version) instead of per-run values, and add restore-keys with the stable prefix when a fallback is useful."
              : "restore-keys can still hit an older entry, but the exact key changes every run: remove the per-run value from the key and keep the stable prefix.",
            measurementHint:
              "Compare cache hit rate, uploaded bytes and evictions before and after; a per-run key shows an exact-hit rate near zero.",
            aiHandoff: `Review ${workflow.relativePath} job "${job.id}". Replace github.sha/run_id/run_number/run_attempt in the cache key with the stable lockfile or toolchain hash, keep restore-keys aligned to the same prefix, and do not change the cache path.`,
            score: hasWarning ? 60 : 45,
          },
        ),
      );
    }

    return findings;
  },
};
