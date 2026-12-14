import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { WorkflowDocument, WorkflowJob, WorkflowStep } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { serviceSleepSeverity } from "./shared/service-sleep-decision.ts";
import { shellExecutionTexts, stripDisplayCommandLines } from "./shared/shell-execution-text.ts";
import { jobIsStaticallyDisabled, stepIsStaticallyDisabled } from "./shared/workflow-jobs.ts";

const meta = {
  id: "fixed-sleep-with-service-containers",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/fixed-sleep-with-service-containers.md",
} satisfies RuleMeta;

const MIN_SLEEP_SECONDS = 5;
const LONG_SLEEP_SECONDS = 30;
const sleepPattern = /\bsleep\s+(\d+(?:\.\d+)?)\b/g;
const loopOpenPattern = /\b(?:while|until|for)\b/g;
const loopClosePattern = /\bdone\b/g;

function countMatches(text: string, pattern: RegExp): number {
  return [...text.matchAll(pattern)].length;
}

function serviceNames(job: WorkflowJob): string[] {
  const services = job.raw.services;
  if (!services || typeof services !== "object" || Array.isArray(services)) {
    return [];
  }
  return Object.keys(services);
}

/** Longest fixed sleep in the step, ignoring sleeps inside retry loops. */
function fixedSleepSeconds(step: WorkflowStep): number | undefined {
  if (typeof step.run !== "string") {
    return undefined;
  }

  let longest: number | undefined;
  for (const raw of shellExecutionTexts(step.run)) {
    const text = stripDisplayCommandLines(raw);
    // Track loop nesting per line so an unrelated `for` does not hide a real
    // fixed sleep later, and sleeps inside a retry loop stay exempt.
    let loopDepth = 0;
    for (const line of text.split("\n")) {
      const opens = countMatches(line, loopOpenPattern);
      const closes = countMatches(line, loopClosePattern);
      const insideLoop = loopDepth > 0 || opens > 0;
      for (const match of line.matchAll(sleepPattern)) {
        if (insideLoop) {
          continue;
        }
        const seconds = Number(match[1]);
        if (Number.isFinite(seconds)) {
          longest = Math.max(longest ?? 0, seconds);
        }
      }
      loopDepth = Math.max(0, loopDepth + opens - closes);
    }
  }
  return longest;
}

export const fixedSleepWithServiceContainersRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    const findings: Diagnostic[] = [];

    for (const job of workflow.jobs) {
      if (jobIsStaticallyDisabled(job)) {
        continue;
      }
      const services = serviceNames(job);
      if (services.length === 0) {
        continue;
      }

      const sleeps: { step: WorkflowStep; seconds: number }[] = [];
      for (const step of job.steps) {
        if (stepIsStaticallyDisabled(step)) {
          continue;
        }
        const seconds = fixedSleepSeconds(step);
        if (seconds !== undefined && seconds >= MIN_SLEEP_SECONDS) {
          sleeps.push({ step, seconds });
        }
      }

      const first = sleeps[0];
      if (!first) {
        continue;
      }

      const longest = Math.max(...sleeps.map((sleep) => sleep.seconds));
      const severity = serviceSleepSeverity({
        hasServices: true,
        hasFixedSleep: true,
        longSleep: longest >= LONG_SLEEP_SECONDS,
      });
      if (severity === "none") {
        continue;
      }

      const details = [...new Set(sleeps.map((sleep) => `${sleep.seconds}s`))].join(", ");
      findings.push(
        buildDiagnostic(workflow, meta, first.step.runNode ?? first.step.node, {
          severity,
          message: `Job "${job.id}" runs fixed sleep ${details} with service containers (${services.join(", ")}).`,
          why: "GitHub Actions starts service containers before the steps and waits for them to be ready, including image health checks. A fixed sleep adds unconditional wall time and still does not prove that the application inside the container accepts connections.",
          suggestion:
            "Remove the fixed sleep and wait on the service instead: add `options: --health-cmd ...` so the runner gates on readiness, or poll the port or client with bounded retries.",
          measurementHint:
            "Compare job duration and failure rate before and after; verify the readiness check covers the port the tests actually use.",
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}". Replace the fixed sleep with a bounded readiness poll or a service health check, and keep the rest of the job unchanged. Do not remove retries that already bound the wait.`,
          score: severity === "warning" ? 55 : 40,
        }),
      );
    }

    return findings;
  },
};
