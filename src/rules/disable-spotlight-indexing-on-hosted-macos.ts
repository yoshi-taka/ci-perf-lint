import type { RuleContext } from "../rule-engine.ts";
import type { Diagnostic, RuleMeta } from "../types.ts";
import type { WorkflowDocument, WorkflowJob, WorkflowStep } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { shellNonDisplayInvocations } from "./shared/shell-invocations.ts";
import {
  jobRunsOnHostedMacos,
  jobRunsOnStandardHostedRunner,
  jobUsesContainer,
  stepIsStaticallyDisabled,
} from "./shared/workflow-jobs.ts";

const meta = {
  id: "disable-spotlight-indexing-on-hosted-macos",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/disable-spotlight-indexing-on-hosted-macos.md",
} satisfies RuleMeta;

/** Tools that locate files through the Spotlight metadata index. */
const spotlightDependentTools = new Set(["mdfind", "xcversion"]);

function usesSpotlight(words: readonly string[]): boolean {
  return spotlightDependentTools.has(words[0] ?? "");
}

function disablesSpotlight(words: readonly string[]): boolean {
  const [tool, ...args] = words;
  if (tool === "mdutil") {
    // -X erases an index; it does not turn indexing off.
    return args.includes("-i") && args.includes("off");
  }
  if (tool === "launchctl") {
    return (
      args.some((arg) => arg.includes("com.apple.metadata.mds")) &&
      args.some((arg) => ["bootout", "disable", "unload"].includes(arg))
    );
  }
  return false;
}

interface WorkEvidence {
  step: WorkflowStep;
  stepIndex: number;
}

/**
 * First executable command that is neither a Spotlight mitigation nor a
 * Spotlight-dependent tool. Returns undefined when the job already mitigates
 * indexing before that command, or when it relies on Spotlight.
 */
function firstUnmitigatedWork(job: WorkflowJob): WorkEvidence | undefined {
  let firstWork: WorkEvidence | undefined;
  let disabledBeforeWork = false;
  let needsSpotlight = false;

  for (const [stepIndex, step] of job.steps.entries()) {
    if (stepIsStaticallyDisabled(step)) {
      continue;
    }
    for (const words of shellNonDisplayInvocations(step.run ?? "", false)) {
      if (usesSpotlight(words)) {
        needsSpotlight = true;
        continue;
      }
      if (disablesSpotlight(words)) {
        if (!firstWork) {
          disabledBeforeWork = true;
        }
        continue;
      }
      firstWork ??= { step, stepIndex };
    }
  }

  if (needsSpotlight || disabledBeforeWork) {
    return undefined;
  }
  return firstWork;
}

function stepLabel(evidence: WorkEvidence): string {
  return evidence.step.name ? `"${evidence.step.name}"` : `#${evidence.stepIndex + 1}`;
}

export const disableSpotlightIndexingOnHostedMacosRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    const findings: Diagnostic[] = [];
    for (const job of workflow.jobs) {
      if (job.usesReusableWorkflow) {
        continue;
      }
      if (
        !jobRunsOnHostedMacos(job) ||
        !jobRunsOnStandardHostedRunner(job) ||
        jobUsesContainer(job)
      ) {
        continue;
      }

      const evidence = firstUnmitigatedWork(job);
      if (!evidence) {
        continue;
      }
      const label = stepLabel(evidence);

      findings.push(
        buildDiagnostic(workflow, meta, evidence.step.runNode ?? evidence.step.node, {
          message: `Job "${job.id}" runs macOS work at step ${label} without disabling Spotlight indexing.`,
          why: "macOS indexes files created or changed during the job, and mds/mdworker can consume substantial CPU and disk I/O for several minutes after startup. That work competes with builds, tests, and simulators. The runner image is reindexed when it is built, but files produced by the job are not covered by that pass.",
          suggestion:
            "At the start of the job, run `sudo mdutil -a -i off` on GitHub-hosted macOS runners (optionally followed by `sudo mdutil -X /`). Keep Spotlight enabled when the job uses `mdfind`, `xcversion`, or another Spotlight-backed Xcode discovery tool.",
          measurementHint:
            "Compare job duration, CPU usage, and disk contention with Spotlight indexing enabled and disabled. Confirm that no tool in the job relies on mdfind before keeping the change.",
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}" and add a Spotlight-disable step before step ${label}, unless the job uses mdfind, xcversion, or another Spotlight-backed tool. Preserve the existing build and test steps.`,
          score: 45,
        }),
      );
    }
    return findings;
  },
};
