import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { WorkflowDocument, WorkflowStep } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { matchActionVendor, matchesRunnerProvider } from "./shared/runner-provider-registry.ts";
import { runsOnForms } from "./shared/runs-on-forms.ts";
import { shellInvocations } from "./shared/shell-invocations.ts";

const meta = {
  id: "prefer-tuist-test-over-xcodebuild",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/prefer-tuist-test-over-xcodebuild.md",
  precheck: (doc) =>
    /\bxcodebuild\b/i.test(doc.source ?? "") && /\btuist\b/i.test(doc.source ?? "") ? 1 : 0,
} satisfies RuleMeta;

const miseExecValueOptions = new Set(["-C", "--cd", "-j", "--jobs", "--tool"]);

/** `mise exec` / `mise x` prefix, so the wrapped tool is the invocation head. */
function unwrapRunner(words: string[]): string[] {
  if (words[0] !== "mise" || !["exec", "x"].includes(words[1] ?? "")) {
    return words;
  }
  let index = 2;
  while (words[index]?.startsWith("-")) {
    const option = words[index]!;
    index++;
    if (option === "--") {
      break;
    }
    const [name, inlineValue] = option.split("=", 2);
    if (miseExecValueOptions.has(name!) && inlineValue === undefined) {
      index++;
    }
  }
  return words.slice(index);
}

function invocationsOf(step: WorkflowStep): string[][] {
  return shellInvocations(step.run ?? "", true).map(unwrapRunner);
}

function isTuistCommand(words: readonly string[]): boolean {
  if (words[0] !== "tuist") {
    return false;
  }
  const action = words[1];
  return Boolean(action) && !["version", "--version", "help", "--help"].includes(action!);
}

function runsTuistTest(words: readonly string[]): boolean {
  if (words[0] !== "tuist") {
    return false;
  }
  if (words[1] === "test") {
    return true;
  }
  return words[1] === "xcodebuild" && words.slice(2).includes("test");
}

function runsRawXcodebuildTest(words: readonly string[]): boolean {
  if (words[0] !== "xcodebuild") {
    return false;
  }
  return words.slice(1).includes("test");
}

function workflowHasTuistEvidence(workflow: WorkflowDocument): boolean {
  return workflow.jobs.some((job) => {
    if (job.steps.some((step) => matchActionVendor(step.uses)?.id === "tuist")) {
      return true;
    }
    if (
      runsOnForms(job).some((form) =>
        form.labels.some((label) => matchesRunnerProvider(label, "tuist")),
      )
    ) {
      return true;
    }
    return job.steps.some((step) => invocationsOf(step).some(isTuistCommand));
  });
}

function stepLabel(step: WorkflowStep, index: number): string {
  return step.name ? `"${step.name}"` : `#${index + 1}`;
}

interface RawTestStep {
  readonly step: WorkflowStep;
  readonly index: number;
}

export const preferTuistTestOverXcodebuildRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext): Diagnostic[] {
    if (!workflowHasTuistEvidence(workflow)) {
      return [];
    }

    const findings: Diagnostic[] = [];
    for (const job of workflow.jobs) {
      if (job.usesReusableWorkflow) {
        continue;
      }

      const invocations = job.steps.flatMap((step, index) =>
        invocationsOf(step).map((words) => ({ step, index, words })),
      );
      const runsTuistTestInJob = invocations.some(({ words }) => runsTuistTest(words));
      const rawTestIndices = [
        ...new Set(
          invocations.filter(({ words }) => runsRawXcodebuildTest(words)).map(({ index }) => index),
        ),
      ].sort((left, right) => left - right);
      const rawTestSteps: RawTestStep[] = rawTestIndices.map((index) => ({
        step: job.steps[index]!,
        index,
      }));

      if (runsTuistTestInJob || rawTestSteps.length === 0) {
        continue;
      }

      const labels = rawTestSteps.map(({ step, index }) => stepLabel(step, index)).join(", ");
      const first = rawTestSteps[0]!;
      findings.push(
        buildDiagnostic(workflow, meta, first.step.runNode ?? first.step.node, {
          message: `Job "${job.id}" runs xcodebuild test at steps ${labels} even though this workflow uses Tuist.`,
          why: "Tuist's test command adds selective testing and test insights: it can skip tests whose targets a change cannot affect, while a raw xcodebuild test runs the full test plan every time. Regenerating the project also costs time, so compare the generation cost with the tests selective testing skips.",
          suggestion:
            "Replace xcodebuild test with tuist test, passing xcodebuild-specific flags after --. Keep the same scheme, destination, configuration, test selection, and result bundle paths.",
          measurementHint:
            "Compare test wall-clock time and the number of executed tests on the same commit before and after, including project generation time and cache hits.",
          aiHandoff: `In ${workflow.relativePath} job "${job.id}", replace xcodebuild test in steps ${labels} with tuist test. Preserve the scheme, destination, configuration, test filters, and result bundle paths by passing them after --. Do not change sharding, simulator setup, or unrelated build steps.`,
          score: 50,
        }),
      );
    }

    return findings;
  },
};
