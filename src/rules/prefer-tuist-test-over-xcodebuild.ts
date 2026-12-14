import path from "node:path";
import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { WorkflowDocument, WorkflowJob, WorkflowStep } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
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
const tuistPathOptions = new Set(["--path"]);
const xcodebuildTargetOptions = new Set(["-workspace", "-project"]);
const xcodebuildValueOptions = new Set([
  "-scheme",
  "-destination",
  "-workspace",
  "-project",
  "-configuration",
  "-sdk",
  "-arch",
  "-derivedDataPath",
  "-resultBundlePath",
  "-testPlan",
  "-only-testing",
  "-skip-testing",
  "-only-test-target",
  "-skip-test-target",
  "-xcconfig",
  "-toolchain",
  "-destination-timeout",
  "-parallel-testing-worker-count",
  "-maximum-concurrent-test-device-destinations",
]);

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

function isTuistGenerate(words: readonly string[]): boolean {
  return words[0] === "tuist" && words[1] === "generate";
}

function xcodebuildActions(words: readonly string[]): string[] {
  const actions: string[] = [];
  for (let index = 0; index < words.length; index++) {
    const word = words[index]!;
    if (word.startsWith("-")) {
      const [name, inlineValue] = word.split("=", 2);
      if (xcodebuildValueOptions.has(name!) && inlineValue === undefined) {
        index++;
      }
      continue;
    }
    actions.push(word);
  }
  return actions;
}

function isXcodebuildTest(words: readonly string[]): boolean {
  if (words[0] !== "xcodebuild") {
    return false;
  }
  return xcodebuildActions(words.slice(1)).includes("test");
}

function runsTuistTest(words: readonly string[]): boolean {
  if (words[0] !== "tuist") {
    return false;
  }
  if (words[1] === "test") {
    return true;
  }
  return words[1] === "xcodebuild" && isXcodebuildTest(words.slice(1));
}

function runsRawXcodebuildTest(words: readonly string[]): boolean {
  return isXcodebuildTest(words);
}

function optionValue(words: readonly string[], names: ReadonlySet<string>): string | undefined {
  for (let index = 0; index < words.length; index++) {
    const word = words[index]!;
    const separator = word.indexOf("=");
    const name = separator === -1 ? word : word.slice(0, separator);
    if (!names.has(name)) {
      continue;
    }
    if (separator !== -1) {
      return word.slice(separator + 1);
    }
    const value = words[index + 1];
    if (value && !value.startsWith("-")) {
      return value;
    }
  }
  return undefined;
}

function normalizeDirectory(value: string): string {
  const normalized = path.posix.normalize(value.replaceAll("\\", "/"));
  return normalized.replace(/\/+$/, "") || ".";
}

function resolveFrom(base: string, value: string): string {
  return normalizeDirectory(value.startsWith("/") ? value : path.posix.join(base, value));
}

/** Directory whose workspace `tuist generate` writes. */
function generateDirectory(step: WorkflowStep, words: readonly string[]): string {
  const base = step.workingDirectory ?? ".";
  const target = optionValue(words, tuistPathOptions);
  return target ? resolveFrom(base, target) : normalizeDirectory(base);
}

/** Directory of the project or workspace that `xcodebuild test` targets. */
function testDirectory(step: WorkflowStep, words: readonly string[]): string {
  const base = step.workingDirectory ?? ".";
  const target = optionValue(words, xcodebuildTargetOptions);
  if (!target) {
    return normalizeDirectory(base);
  }
  const normalizedTarget = target.replaceAll("\\", "/");
  const directory = /\.(?:xcworkspace|xcodeproj)\/?$/.test(normalizedTarget)
    ? path.posix.dirname(normalizedTarget)
    : normalizedTarget;
  return resolveFrom(base, directory);
}

function directoryContains(parent: string, child: string): boolean {
  if (parent === child) {
    return true;
  }
  if (parent === ".") {
    return !child.startsWith("..");
  }
  return child.startsWith(`${parent}/`);
}

interface JobInvocation {
  readonly step: WorkflowStep;
  readonly index: number;
  readonly words: string[];
  readonly order: number;
}

function jobInvocations(job: WorkflowJob): JobInvocation[] {
  const invocations: JobInvocation[] = [];
  job.steps.forEach((step, index) => {
    for (const words of invocationsOf(step)) {
      invocations.push({ step, index, words, order: invocations.length });
    }
  });
  return invocations;
}

function stepLabel(step: WorkflowStep, index: number): string {
  return step.name ? `"${step.name}"` : `#${index + 1}`;
}

export const preferTuistTestOverXcodebuildRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext): Diagnostic[] {
    const findings: Diagnostic[] = [];
    for (const job of workflow.jobs) {
      if (job.usesReusableWorkflow) {
        continue;
      }

      const invocations = jobInvocations(job);
      if (invocations.some(({ words }) => runsTuistTest(words))) {
        continue;
      }

      const generations = invocations.filter(({ words }) => isTuistGenerate(words));
      const testedGeneratedProject = invocations.filter(
        ({ step, words, order }) =>
          runsRawXcodebuildTest(words) &&
          generations.some(
            (generation) =>
              generation.order < order &&
              directoryContains(
                generateDirectory(generation.step, generation.words),
                testDirectory(step, words),
              ),
          ),
      );
      const rawTestIndices = [...new Set(testedGeneratedProject.map(({ index }) => index))].sort(
        (left, right) => left - right,
      );

      if (rawTestIndices.length === 0) {
        continue;
      }

      const labels = rawTestIndices.map((index) => stepLabel(job.steps[index]!, index)).join(", ");
      const firstIndex = rawTestIndices[0]!;
      const firstStep = job.steps[firstIndex]!;
      findings.push(
        buildDiagnostic(workflow, meta, firstStep.runNode ?? firstStep.node, {
          message: `Job "${job.id}" generates a Tuist workspace and then runs xcodebuild test at steps ${labels}.`,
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
