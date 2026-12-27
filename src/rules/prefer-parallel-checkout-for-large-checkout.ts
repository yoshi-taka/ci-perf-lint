import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { WorkflowDocument, WorkflowJob, WorkflowStep } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { shouldRecommendParallelCheckout } from "./shared/parallel-checkout-decision.ts";
import { getRunsOnSpec } from "./shared/runs-on-facts.ts";
import { shellInvocations } from "./shared/shell-invocations.ts";
import {
  jobIsStaticallyDisabled,
  jobRunsOnStandardHostedRunner,
  jobUsesContainer,
  stepIsStaticallyDisabled,
} from "./shared/workflow-jobs.ts";

const meta = {
  id: "prefer-parallel-checkout-for-large-checkout",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/prefer-parallel-checkout-for-large-checkout.md",
  maxFindings: 3,
} satisfies RuleMeta;

/** Only recommend the workaround for repositories whose working tree is large enough to matter. */
const LARGE_CHECKOUT_FILE_THRESHOLD = 1000;

function isCheckoutStep(step: WorkflowStep): boolean {
  return step.uses?.toLowerCase().startsWith("actions/checkout@") === true;
}

function hasSparseCheckout(step: WorkflowStep): boolean {
  const value = step.with?.["sparse-checkout"];
  if (typeof value === "string") {
    return value.trim().length > 0;
  }
  return Array.isArray(value) && value.length > 0;
}

function hasExplicitCheckoutWorkersInput(step: WorkflowStep): boolean {
  const value = step.with?.["checkout-workers"];
  if (typeof value === "string") {
    return value.trim().length > 0;
  }
  return typeof value === "number" || typeof value === "boolean";
}

function checkoutWorkersValue(args: readonly string[]): "enabled" | "disabled" | undefined {
  const keyIndex = args.findIndex(
    (word) => word === "checkout.workers" || word.startsWith("checkout.workers="),
  );
  if (keyIndex < 0) {
    return undefined;
  }
  if (
    args.some((word) =>
      [
        "--get",
        "--get-all",
        "--get-regexp",
        "--list",
        "-l",
        "--unset",
        "--unset-all",
        "--remove-section",
      ].includes(word),
    )
  ) {
    return undefined;
  }
  const key = args[keyIndex]!;
  const rawValue = key.includes("=") ? key.slice(key.indexOf("=") + 1) : args[keyIndex + 1];
  if (!rawValue || !/^\d+$/.test(rawValue)) {
    return undefined;
  }
  const workers = Number(rawValue);
  return workers === 0 || workers >= 2 ? "enabled" : "disabled";
}

function updateParallelCheckoutState(run: string, current: boolean): boolean {
  let state = current;
  for (const words of shellInvocations(run)) {
    if (words[0] !== "git" || words[1] !== "config") {
      continue;
    }
    const args = words.slice(2);
    const globalScope = args.some((word) => word === "--global" || word === "--system");
    if (!globalScope) {
      continue;
    }
    const value = checkoutWorkersValue(args);
    if (value === "enabled") {
      state = true;
    } else if (value === "disabled") {
      state = false;
    }
  }
  return state;
}

function parallelCheckoutEnabledAtCheckout(
  steps: readonly WorkflowStep[],
  checkout: WorkflowStep,
): boolean {
  let enabled = false;
  for (const step of steps) {
    if (step === checkout) {
      return enabled || hasExplicitCheckoutWorkersInput(checkout);
    }
    if (stepIsStaticallyDisabled(step) || !step.run) {
      continue;
    }
    enabled = updateParallelCheckoutState(step.run, enabled);
  }
  return false;
}

function jobUsesCheckoutWithParallelEnabled(job: WorkflowJob): {
  readonly hasCheckout: boolean;
  readonly parallelEnabled: boolean;
  readonly sparseCheckout: boolean;
  readonly anchor?: WorkflowStep;
} {
  let hasCheckout = false;
  let parallelEnabled = true;
  let sparseCheckout = false;
  let anchor: WorkflowStep | undefined;
  const enabledSteps = job.steps.filter((step) => !stepIsStaticallyDisabled(step));
  for (const step of enabledSteps) {
    if (!isCheckoutStep(step)) {
      continue;
    }
    hasCheckout = true;
    anchor ??= step;
    if (hasSparseCheckout(step)) {
      sparseCheckout = true;
      continue;
    }
    if (!parallelCheckoutEnabledAtCheckout(enabledSteps, step)) {
      parallelEnabled = false;
    }
  }
  return { hasCheckout, parallelEnabled, sparseCheckout, anchor };
}

export const preferParallelCheckoutForLargeCheckoutRule = {
  meta,
  async check(workflow: WorkflowDocument, context: RuleContext): Promise<Diagnostic[]> {
    const fileCount = await context.scanContext?.estimatedFileCount();
    if (fileCount === null || fileCount === undefined) {
      return [];
    }
    const largeCheckout = fileCount >= LARGE_CHECKOUT_FILE_THRESHOLD;
    if (!largeCheckout) {
      return [];
    }

    const findings: Diagnostic[] = [];
    for (const job of workflow.jobs) {
      if (
        job.usesReusableWorkflow ||
        jobIsStaticallyDisabled(job) ||
        jobUsesContainer(job) ||
        !jobRunsOnStandardHostedRunner(job)
      ) {
        continue;
      }
      const spec = getRunsOnSpec(job);
      const hostedLinuxOrMacos = jobRunsOnStandardHostedRunner(job) && !spec.isWindows;
      if (!hostedLinuxOrMacos) {
        continue;
      }
      const analysis = jobUsesCheckoutWithParallelEnabled(job);
      if (
        !shouldRecommendParallelCheckout({
          largeCheckout,
          hostedLinuxOrMacos,
          hasCheckout: analysis.hasCheckout,
          parallelCheckoutConfigured: analysis.parallelEnabled,
          sparseCheckoutConfigured: analysis.sparseCheckout,
        })
      ) {
        continue;
      }
      const anchor = analysis.anchor ?? job.steps[0]!;
      findings.push(
        buildDiagnostic(workflow, meta, anchor.usesNode ?? anchor.node, {
          message: `Job "${job.id}" checks out a large repository (~${fileCount} files) without enabling Git parallel checkout.`,
          why: "Git 2.32+ supports parallel checkout via checkout.workers, but actions/checkout does not enable it by default yet (actions/checkout#2635). For large working trees, enabling it can reduce checkout time on SSD-backed runners. The benefit depends on file count, runner disk, and platform.",
          suggestion:
            "Before actions/checkout, add a step that enables parallel checkout for the runner, for example `git config --global checkout.workers 0` (auto workers) or a fixed worker count. Keep `sparse-checkout` when it already narrows the checkout; skip this on Git versions below 2.32 or platforms where parallel checkout is known to be problematic.",
          measurementHint:
            "Compare checkout step duration and total job time with and without the config on the same runner and repository. Confirm no checkout errors or file integrity differences.",
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}" and the actions/checkout steps. If the repository checkout is large and parallel checkout is not already configured via checkout.workers or a future checkout-workers input, add a pre-checkout git config step (for example git config --global checkout.workers 0) and verify checkout duration and integrity. Preserve sparse-checkout and other checkout inputs.`,
          score: 48,
        }),
      );
    }
    return findings;
  },
};
