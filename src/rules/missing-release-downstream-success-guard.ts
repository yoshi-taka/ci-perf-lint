import type { RuleContext } from "../rule-engine.ts";
import type { Diagnostic, RuleMeta } from "../types.ts";
import type { WorkflowDocument, WorkflowJob } from "../workflow.ts";
import type { YAMLMap } from "../yaml/index.ts";
import { getScalarValue, getStringOrArrayValue, getNode } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { pipe } from "./shared/diagnostic-transform.ts";
import { withRepositoryReleaseDownstreamGuardPrecedent } from "./shared/similar-workflow-consensus.ts";
import { workflowLooksReleaseLike } from "./shared/workflow-jobs.ts";
import { staticShellWords } from "./shared/command-patterns.ts";

function isYamlMap(node: unknown): node is YAMLMap<unknown, unknown> {
  return Boolean(node && typeof node === "object" && "items" in (node as Record<string, unknown>));
}

const meta = {
  id: "missing-release-downstream-success-guard",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/missing-release-downstream-success-guard.md",
} satisfies RuleMeta;

function jobHasNeeds(job: WorkflowJob): boolean {
  if (isYamlMap(job.node)) {
    const needs = getStringOrArrayValue(job.node, "needs");
    return (
      (typeof needs === "string" && needs.trim().length > 0) ||
      (Array.isArray(needs) &&
        needs.some((entry) => typeof entry === "string" && entry.trim().length > 0))
    );
  }
  const needs = job.raw.needs;
  return (
    (typeof needs === "string" && needs.trim().length > 0) ||
    (Array.isArray(needs) &&
      needs.some((entry) => typeof entry === "string" && entry.trim().length > 0))
  );
}

function getJobIfText(job: WorkflowJob): string {
  if (isYamlMap(job.node)) {
    const value = getScalarValue(job.node, "if");
    return typeof value === "string" ? value : "";
  }
  return typeof job.raw.if === "string" ? job.raw.if : "";
}

function hasNeedsSuccessGuard(ifText: string): boolean {
  return /needs\.[^.]+\.result\s*==\s*['"]success['"]/.test(ifText);
}

function hasFailureCancelledGuard(ifText: string): boolean {
  return /!failure\(\)\s*&&\s*!cancelled\(\)|!cancelled\(\)\s*&&\s*!failure\(\)/.test(ifText);
}

/**
 * A `!cancelled()` or `!failure()` override paired with explicit
 * `needs.<job>.result == 'success'` requirements is already a complete
 * guard: the enumerated jobs must have succeeded, and the override only
 * re-admits intentionally optional upstreams (lumia's release pipeline
 * enumerates the gating jobs and deliberately ignores preview builds).
 */
function hasNegativeStatusOverrideWithSuccessGuard(ifText: string): boolean {
  return /!cancelled\s*\(\s*\)|!failure\s*\(\s*\)/.test(ifText) && hasNeedsSuccessGuard(ifText);
}

function hasStatusFunction(ifText: string): boolean {
  return /\b(?:always|failure|cancelled|success)\s*\(\s*\)/.test(ifText);
}

function isDefaultSuccessCondition(ifText: string): boolean {
  const expression = ifText.trim().replace(/^\$\{\{\s*|\s*\}\}$/g, "");
  return !hasStatusFunction(expression) || /^success\s*\(\s*\)$/.test(expression);
}

function hasPositiveStatusFunction(ifText: string, name: "failure" | "cancelled"): boolean {
  return new RegExp(`(^|[^!A-Za-z0-9_])${name}\\(\\)`).test(ifText);
}

function isFailureOrCancellationOnlyPath(ifText: string): boolean {
  const expression = ifText.trim().replace(/^\$\{\{\s*|\s*\}\}$/g, "");
  if (
    !expression.includes("||") &&
    expression
      .split("&&")
      .some((part) => /^\s*needs\.[\w-]+\.result\s*!=\s*['"]success['"]\s*$/.test(part))
  ) {
    return true;
  }
  const hasFailurePath = hasPositiveStatusFunction(ifText, "failure");
  const hasCancelledPath = hasPositiveStatusFunction(ifText, "cancelled");
  return (
    (hasFailurePath || hasCancelledPath) &&
    !/!failure\(\)|!cancelled\(\)|\bsuccess\(\)/.test(ifText) &&
    !hasNeedsSuccessGuard(ifText)
  );
}

function isStatusAggregationJob(job: WorkflowJob): boolean {
  let checksFailure = false;
  if (job.steps.length === 0) {
    return false;
  }
  for (const step of job.steps) {
    if (step.uses || !step.run) {
      return false;
    }
    const words = staticShellWords(step.run);
    if (words?.[0] !== "exit" || words.length !== 2 || !/^[01]$/.test(words[1]!)) {
      return false;
    }
    if (words[1] === "1") {
      if (
        !/needs\.(?:\*|[\w-]+)\.result/.test(step.if ?? "") ||
        !/['"](?:failure|cancelled)['"]/.test(step.if ?? "")
      ) {
        return false;
      }
      checksFailure = true;
    }
  }
  return checksFailure;
}

function stepEnvText(step: { readonly node: unknown }): string {
  if (!step.node || typeof step.node !== "object" || !("items" in step.node)) {
    return "";
  }
  const env = getNode(step.node as YAMLMap<unknown, unknown>, "env")?.toJSON();
  return env && typeof env === "object" ? JSON.stringify(env) : "";
}

/**
 * A guard implemented as a script over the needs context: the job runs under
 * always()/!cancelled() and a step both receives toJSON(needs) (or a
 * needs.<job>.result mapping) and checks for failure/cancelled verdicts in
 * the same step. Real example: iyi's "result" job pipes toJSON(needs) into a
 * python check that exits nonzero on failure/cancelled.
 */
function isScriptedNeedsVerdictJob(job: WorkflowJob): boolean {
  const ifText = getJobIfText(job).replace(/\$\{\{|}}/g, "");
  if (!/always\s*\(\s*\)/.test(ifText) && !/!cancelled\s*\(\s*\)/.test(ifText)) {
    return false;
  }
  for (const step of job.steps) {
    const text = `${step.run ?? ""} ${stepEnvText(step)}`;
    const referencesNeedsContext = /toJSON\(\s*needs\s*\)|needs\.[\w-]+\.result/.test(text);
    if (referencesNeedsContext && /["'](?:failure|cancelled)["']/.test(text)) {
      return true;
    }
  }
  return false;
}

function hasOptionalSkipBypass(ifText: string): boolean {
  return (
    /github\.event_name\s*(?:==|!=)\s*['"][^'"]+['"]/.test(ifText) ||
    /needs\.[^.]+\.outputs\.[A-Za-z0-9_-]+/i.test(ifText) ||
    /needs\.[^.]+\.result\s*==\s*['"]skipped['"]/.test(ifText)
  );
}

const REPORTING_UPLOAD_JOB_ID =
  /\b(report|upload|notify|cleanup|aggregat|collect|analytics?|metrics?|alerts?|logging?)\b/i;

const REPORTING_ACTIONS = [
  "datadog/",
  "codecov/",
  "coveralls/",
  "aws-actions/configure-aws-credentials",
  "google-github-actions/auth",
  "google-github-actions/upload-cloud-storage",
];

function isReportingOrUploadJob(job: WorkflowJob): boolean {
  if (REPORTING_UPLOAD_JOB_ID.test(job.id)) {
    return true;
  }
  return job.steps.some((step) => {
    const uses = (step.uses ?? "").toLowerCase();
    return REPORTING_ACTIONS.some((p) => uses.startsWith(p));
  });
}

export const missingReleaseDownstreamSuccessGuardRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    const findings: Diagnostic[] = [];

    for (const job of workflow.jobs) {
      if (!workflowLooksReleaseLike(workflow, job) || !jobHasNeeds(job)) {
        continue;
      }

      const ifText = getJobIfText(job);
      if (!ifText || isDefaultSuccessCondition(ifText)) {
        continue;
      }

      if (isFailureOrCancellationOnlyPath(ifText)) {
        continue;
      }

      if (
        isReportingOrUploadJob(job) ||
        isStatusAggregationJob(job) ||
        isScriptedNeedsVerdictJob(job)
      ) {
        continue;
      }

      const hasFailureAndCancellationGuard = hasFailureCancelledGuard(ifText);
      if (
        hasOptionalSkipBypass(ifText) &&
        (hasFailureAndCancellationGuard || hasNeedsSuccessGuard(ifText))
      ) {
        continue;
      }
      if (
        hasNeedsSuccessGuard(ifText) &&
        (hasFailureAndCancellationGuard || hasNegativeStatusOverrideWithSuccessGuard(ifText))
      ) {
        continue;
      }

      findings.push(
        pipe(
          withRepositoryReleaseDownstreamGuardPrecedent(_context, workflow.relativePath, job.id),
        )(
          buildDiagnostic(workflow, meta, job.ifNode ?? job.idNode ?? job.node, {
            severity: hasFailureAndCancellationGuard ? "suggestion" : undefined,
            message: `Release-like downstream job "${job.id}" depends on upstream jobs without an explicit success guard.`,
            why: hasFailureAndCancellationGuard
              ? "This job already avoids running after upstream failure or cancellation, so the remaining issue is mostly release readability: which upstream jobs must succeed versus which may intentionally be skipped is not explicit in `needs.*.result` terms."
              : "This job already overrides default dependency behavior with a status-based `if:` condition, so release intent is easier to reason about when it also explicitly gates on upstream success and avoids partial follow-up work after failure or cancellation.",
            suggestion: hasFailureAndCancellationGuard
              ? "If this downstream release job has optional skipped upstream paths, leave the broad failure/cancellation guard alone unless you can safely document the intended `needs.*.result` success or skipped cases."
              : "If this downstream release job really needs a status-based `if:`, confirm which upstream jobs must succeed, preserve any intentional skip-allowing branches, and only then add explicit success checks together with `!failure() && !cancelled()`.",
            measurementHint:
              "Simulate an upstream failure or cancellation and confirm the downstream release job is skipped instead of partially running.",
            aiHandoff: `Review ${workflow.relativePath} job "${job.id}" and confirm which upstream jobs truly must succeed versus which may be intentionally skipped before tightening its release downstream guard.`,
            score: hasFailureAndCancellationGuard ? 9 : 73,
          }),
        ),
      );
    }

    return findings;
  },
};
