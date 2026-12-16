import type { Diagnostic, RuleMeta } from "../types.ts";
import type { AnyWorkflowDocument } from "../ci-types.ts";
import type { CircleCiDocument } from "../circleci-workflow.ts";
import type { WorkflowDocument, WorkflowJob } from "../workflow.ts";
import type { RepositoryDiagnosticContext } from "./collector-types.ts";
import { buildDiagnostic } from "../rules/shared/diagnostics.ts";
import {
  fixedLabelText,
  isGitHubLargerRunnerLabel,
  isStandardGitHubRunnerLabel,
} from "../rules/shared/github-runner-labels.ts";
import {
  expressionValueLiterals,
  matchRunnerProvider,
  matchActionVendor,
  matchWorkflowVendor,
} from "../rules/shared/runner-provider-registry.ts";
import type { RunnerProviderEntry } from "../rules/shared/runner-provider-registry.ts";
import { runsOnForms } from "../rules/shared/runs-on-forms.ts";

const meta = {
  id: "consider-faster-ci-provider",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/consider-faster-ci-provider.md",
} satisfies RuleMeta;

const recommendation =
  "Consider alternative CI providers for better performance and cost efficiency. Compare runner performance and pricing at https://runnersbench.com/.";

type TargetReason = "larger" | "unknown" | "circleci";

type Verdict =
  | { readonly kind: "target"; readonly reason: TargetReason }
  | { readonly kind: "exclude"; readonly reason: "provider" | "self-hosted" | "standard" }
  | { readonly kind: "hold" };

/**
 * Per `runs-on` variant. Provider identification wins over self-hosted, so a
 * vendor that registers its runners as self-hosted is still recognized.
 */
function classifyRunnerLabels(labels: readonly string[]): Verdict {
  if (labels.length === 0) {
    return { kind: "hold" };
  }
  const lowered = labels.map((label) => label.toLowerCase());
  const provider = matchRunnerProvider(lowered);
  if (provider) {
    return provider.id === "circleci"
      ? { kind: "target", reason: "circleci" }
      : { kind: "exclude", reason: "provider" };
  }
  if (lowered.some((label) => label.includes("self-hosted"))) {
    return { kind: "exclude", reason: "self-hosted" };
  }
  if (lowered.every((label) => isStandardGitHubRunnerLabel(label))) {
    return { kind: "exclude", reason: "standard" };
  }
  if (lowered.some((label) => isGitHubLargerRunnerLabel(label))) {
    return { kind: "target", reason: "larger" };
  }
  if (lowered.some((label) => label.includes("${{"))) {
    // A result-position literal or a fixed suffix such as "-xlarge" still
    // supports an estimate; otherwise the runner cannot be resolved statically.
    const literalLabels = lowered.flatMap(expressionValueLiterals);
    if (
      literalLabels.some((label) => isGitHubLargerRunnerLabel(label)) ||
      lowered.map(fixedLabelText).some((label) => isGitHubLargerRunnerLabel(label))
    ) {
      return { kind: "target", reason: "larger" };
    }
    return { kind: "hold" };
  }
  return { kind: "target", reason: "unknown" };
}

interface TargetVariant {
  readonly labels: readonly string[];
  readonly reason: TargetReason;
}

function targetVariants(job: WorkflowJob): TargetVariant[] {
  const targets: TargetVariant[] = [];
  for (const form of runsOnForms(job)) {
    const verdict = classifyRunnerLabels(form.labels);
    if (verdict.kind === "target") {
      targets.push({ labels: form.labels, reason: verdict.reason });
    }
  }
  return targets;
}

function quoteList(values: readonly string[]): string {
  return [...new Set(values)]
    .slice(0, 8)
    .map((value) => `"${value}"`)
    .join(", ");
}

const reasonText: Record<TargetReason, string> = {
  larger: "estimated as GitHub larger runners",
  unknown:
    "not identifiable as standard GitHub-hosted, external-provider, or self-hosted runners, so they may be larger runners",
  circleci: "CircleCI runner labels",
};

function describeTargets(targets: readonly TargetVariant[]): string {
  const labels = quoteList(targets.flatMap((target) => target.labels));
  const reasons = [...new Set(targets.map((target) => target.reason))]
    .map((reason) => reasonText[reason])
    .join("; ");
  return `runner labels ${labels} (${reasons})`;
}

function jobActionVendor(job: WorkflowJob): RunnerProviderEntry | undefined {
  for (const step of job.steps) {
    const vendor = matchActionVendor(step.uses);
    if (vendor) {
      return vendor;
    }
  }
  return undefined;
}

function githubFindings(workflow: WorkflowDocument): Diagnostic[] {
  const workflowVendor = matchWorkflowVendor(workflow.relativePath);
  return workflow.jobs.flatMap((job) => {
    if (job.usesReusableWorkflow) {
      return [];
    }
    // Vendor evidence from the workflow path or action namespace comes before
    // `runs-on`; CircleCI is the only vendor kept as a comparison target.
    const vendor = workflowVendor ?? jobActionVendor(job);
    if (vendor && vendor.id !== "circleci") {
      return [];
    }
    const targets = targetVariants(job);
    if (vendor?.id === "circleci" && !targets.some((target) => target.reason === "circleci")) {
      targets.push({ labels: ["CircleCI"], reason: "circleci" });
    }
    if (targets.length === 0) {
      return [];
    }
    return [
      buildDiagnostic(workflow, meta, job.idNode ?? job.node, {
        message: `Job "${job.id}" uses ${describeTargets(targets)}. ${recommendation}`,
        why: "Runner choice affects both queue time and price per minute. Standard GitHub-hosted runners are excluded because public repositories can use them for free, while external provider runners and explicit self-hosted runners are already deliberate infrastructure choices. Larger and unclassified runners are the cases worth comparing across providers.",
        suggestion:
          "Compare the current runner labels, queue time, and cost against another CI provider before changing anything. Keep external provider runners and self-hosted runners unchanged.",
        measurementHint:
          "Compare median queue time, job wall-clock time, and cost per run for the same workload on both providers. Verify cache, artifact, secret, networking, and hardware requirements before migrating.",
        aiHandoff: `Review ${workflow.relativePath} job "${job.id}" and its runner labels. Confirm whether the labels are larger or genuinely unclassified before recommending a provider migration. Do not change required checks or runner-specific steps blindly; compare queue time, wall-clock time, and cost.`,
        score: 30,
      }),
    ];
  });
}

function circleCiFindings(document: CircleCiDocument): Diagnostic[] {
  return document.jobs.map((job) => {
    const detail = job.resourceClass
      ? `resource class "${job.resourceClass}"`
      : job.executorName
        ? `executor "${job.executorName}"`
        : "the configured executor";
    return buildDiagnostic(document, meta, job.nameNode ?? job.node, {
      message: `CircleCI job "${job.name}" uses ${detail}. ${recommendation}`,
      why: "CircleCI is a general-purpose CI provider. Its queueing and resource classes can be compared with faster or cheaper providers.",
      suggestion:
        "Compare queue time, wall-clock time, and cost for the same job on another CI provider before migrating. Preserve orbs, caching, artifacts, contexts, and approval steps.",
      measurementHint:
        "Compare median queue time, job wall-clock time, and cost per run for the same workload on both providers. Verify cache, artifact, secret, and networking behavior.",
      aiHandoff: `Review ${document.relativePath} job "${job.name}". Compare queue time, wall-clock time, and cost with another provider before migrating. Preserve workflows, orbs, caching, artifacts, contexts, and approval steps.`,
      score: 30,
    });
  });
}

function documentFindings(document: AnyWorkflowDocument): Diagnostic[] {
  switch (document.kind) {
    case "github-actions":
      return githubFindings(document);
    case "circleci":
      return circleCiFindings(document);
    default:
      // Buildkite and GitLab CI are already external CI providers.
      return [];
  }
}

export function collectConsiderFasterCiProviderDiagnostics(
  context: RepositoryDiagnosticContext,
): Diagnostic[] {
  return (context.documents ?? []).flatMap(documentFindings);
}
