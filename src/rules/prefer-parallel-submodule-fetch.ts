import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { RepositoryScanContext } from "../repository-scan-context.ts";
import {
  getNode,
  type WorkflowDocument,
  type WorkflowJob,
  type WorkflowStep,
} from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { countGitSubmoduleEntries } from "./shared/gitmodules.ts";
import { shouldRecommendParallelSubmoduleFetch } from "./shared/parallel-submodule-fetch-decision.ts";
import { isStandardHostedLabelList } from "./shared/runs-on-facts.ts";
import { runsOnForms } from "./shared/runs-on-forms.ts";
import { githubEnvironmentValues } from "./shared/shell-environment-evidence.ts";
import { shellInvocations } from "./shared/shell-invocations.ts";
import {
  jobIsStaticallyDisabled,
  jobUsesContainer,
  stepIsStaticallyDisabled,
} from "./shared/workflow-jobs.ts";

const meta = {
  id: "prefer-parallel-submodule-fetch",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/prefer-parallel-submodule-fetch.md",
  maxFindings: 3,
} satisfies RuleMeta;

const READ_ONLY_GIT_CONFIG_FLAGS = new Set([
  "--get",
  "--get-all",
  "--get-regexp",
  "--get-urlmatch",
  "--get-color",
  "--get-colorbool",
  "--list",
  "-l",
]);

const GIT_CONFIG_VALUE_OPTIONS = new Set([
  "--file",
  "-f",
  "--blob",
  "--type",
  "--default",
  "--comment",
  "--value",
]);

type ParallelState = "default" | "enabled" | "disabled" | "unknown";

function isCheckoutStep(step: WorkflowStep): boolean {
  return step.uses?.toLowerCase().startsWith("actions/checkout@") === true;
}

function checkoutFetchesSubmodules(step: WorkflowStep): boolean {
  const entries = Object.entries(step.with ?? {});
  const entry = entries.find(([key]) => key.toLowerCase() === "submodules");
  if (!entry) {
    return false;
  }
  const value = entry[1];
  if (value === true) {
    return true;
  }
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    return normalized === "true" || normalized === "recursive";
  }
  return false;
}

function jobsValueState(rawValue: string): ParallelState {
  const value = rawValue.trim();
  if (value.length === 0 || !/^\d+$/.test(value)) {
    return "unknown";
  }
  return jobsNumberState(Number(value));
}

function jobsNumberState(jobs: number): ParallelState {
  if (!Number.isInteger(jobs) || jobs < 0) {
    return "unknown";
  }
  return jobs === 0 || jobs >= 2 ? "enabled" : "disabled";
}

function envConfigValueState(value: unknown): ParallelState {
  if (typeof value === "string") {
    return jobsValueState(value);
  }
  if (typeof value === "number") {
    return jobsNumberState(value);
  }
  return value === undefined ? "default" : "unknown";
}

function gitConfigEnvState(env: Record<string, unknown>): ParallelState {
  const rawCount = env.GIT_CONFIG_COUNT;
  let count: number | "default" | "unknown";
  if (rawCount === undefined) {
    count = "default";
  } else if (typeof rawCount === "number") {
    count = Number.isInteger(rawCount) && rawCount >= 0 ? rawCount : "unknown";
  } else if (typeof rawCount === "string" && /^\d+$/.test(rawCount.trim())) {
    count = Number(rawCount.trim());
  } else {
    count = "unknown";
  }

  const indexedKeys = Object.entries(env)
    .flatMap(([name, key]) => {
      const match = /^GIT_CONFIG_KEY_(\d+)$/.exec(name);
      return match ? [{ index: Number(match[1]), key }] : [];
    })
    .filter(
      ({ index, key }) =>
        (count !== "default" ? count === "unknown" || index < count : false) &&
        typeof key === "string" &&
        key.toLowerCase() === "submodule.fetchjobs",
    )
    .sort((left, right) => left.index - right.index);

  if (count === "default" || count === 0 || indexedKeys.length === 0) {
    return "default";
  }
  if (count === "unknown") {
    return "unknown";
  }

  let state: ParallelState = "default";
  for (const { index } of indexedKeys) {
    state = nextState(state, envConfigValueState(env[`GIT_CONFIG_VALUE_${index}`]));
  }
  return state;
}

function nextState(current: ParallelState, next: ParallelState): ParallelState {
  return next === "default" ? current : next;
}

function parseGitConfigAssignment(
  words: readonly string[],
): { readonly key: string; readonly value?: string; readonly unset: boolean } | undefined {
  const args = words.slice(2);
  let key: string | undefined;
  let value: string | undefined;
  let unset = false;

  for (let index = 0; index < args.length; index++) {
    const word = args[index]!;
    if (word === "--") {
      continue;
    }
    if (word.startsWith("-")) {
      if (READ_ONLY_GIT_CONFIG_FLAGS.has(word)) {
        return undefined;
      }
      if (word === "--unset" || word === "--unset-all") {
        unset = true;
        continue;
      }
      if (GIT_CONFIG_VALUE_OPTIONS.has(word)) {
        index += 1;
      }
      continue;
    }
    if (key === undefined) {
      const separator = word.indexOf("=");
      if (separator > 0) {
        key = word.slice(0, separator);
        value = word.slice(separator + 1);
      } else {
        key = word;
      }
      continue;
    }
    value ??= word;
    break;
  }

  if (!key) {
    return undefined;
  }
  return { key, value, unset };
}

function submoduleFetchJobsFromGitConfig(words: readonly string[]): ParallelState {
  if (words[0] !== "git" || words[1] !== "config") {
    return "default";
  }
  const args = words.slice(2);
  const globalScope = args.some((word) => word === "--global" || word === "--system");
  if (!globalScope) {
    return "default";
  }
  const assignment = parseGitConfigAssignment(words);
  if (assignment?.key.toLowerCase() !== "submodule.fetchjobs") {
    return "default";
  }
  if (assignment.unset) {
    return "disabled";
  }
  if (assignment.value === undefined) {
    return "default";
  }
  return jobsValueState(assignment.value);
}

function submoduleUpdateJobsState(words: readonly string[]): ParallelState {
  if (words[0] !== "git") {
    return "default";
  }
  const submoduleIndex = words.indexOf("submodule", 1);
  if (submoduleIndex < 0 || words[submoduleIndex + 1] !== "update") {
    return "default";
  }
  const args = words.slice(submoduleIndex + 2);
  for (let index = 0; index < args.length; index++) {
    const word = args[index]!;
    if (word === "-j" || word === "--jobs") {
      const rawValue = args[index + 1];
      return rawValue === undefined ? "default" : jobsValueState(rawValue);
    }
    if (word.startsWith("--jobs=")) {
      return jobsValueState(word.slice("--jobs=".length));
    }
    if (word.startsWith("-j") && word.length > 2) {
      return jobsValueState(word.slice(2));
    }
  }
  return "default";
}

function updateParallelFetchState(run: string, current: ParallelState): ParallelState {
  let state = current;
  for (const words of shellInvocations(run)) {
    if (words[0] === "git" && words[1] === "config") {
      state = nextState(state, submoduleFetchJobsFromGitConfig(words));
      continue;
    }
    if (words[0] === "git" && words.includes("submodule")) {
      state = nextState(state, submoduleUpdateJobsState(words));
    }
  }
  return state;
}

function envRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function checkoutEnvironment(
  workflow: WorkflowDocument,
  job: WorkflowJob,
  steps: readonly WorkflowStep[],
  checkout: WorkflowStep,
): Record<string, unknown> {
  const env: Record<string, unknown> = {
    ...envRecord(workflow.parsed?.env),
    ...envRecord(job.raw.env),
  };
  for (const step of steps) {
    if (step === checkout) {
      break;
    }
    if (stepIsStaticallyDisabled(step) || !step.run) {
      continue;
    }
    Object.assign(env, githubEnvironmentValues(step.run));
  }
  Object.assign(env, envRecord(getNode(checkout.node, "env")?.toJSON()));
  return env;
}

function parallelFetchStateAtCheckout(
  workflow: WorkflowDocument,
  job: WorkflowJob,
  steps: readonly WorkflowStep[],
  checkout: WorkflowStep,
): ParallelState {
  let shellState: ParallelState = "default";
  for (const step of steps) {
    if (step === checkout) {
      const envState = gitConfigEnvState(checkoutEnvironment(workflow, job, steps, checkout));
      return envState !== "default" ? envState : shellState;
    }
    if (stepIsStaticallyDisabled(step) || !step.run) {
      continue;
    }
    shellState = updateParallelFetchState(step.run, shellState);
  }
  return shellState;
}

function jobCheckoutSubmoduleEvidence(
  workflow: WorkflowDocument,
  job: WorkflowJob,
): {
  readonly hasCheckoutSubmodules: boolean;
  readonly parallelConfigured: boolean;
  readonly anchor?: WorkflowStep;
  readonly checkoutCount: number;
} {
  let hasCheckoutSubmodules = false;
  let parallelConfigured = true;
  let anchor: WorkflowStep | undefined;
  let checkoutCount = 0;
  const enabledSteps = job.steps.filter((step) => !stepIsStaticallyDisabled(step));
  for (const step of enabledSteps) {
    if (!isCheckoutStep(step) || !checkoutFetchesSubmodules(step)) {
      continue;
    }
    hasCheckoutSubmodules = true;
    checkoutCount += 1;
    anchor ??= step;
    const state = parallelFetchStateAtCheckout(workflow, job, enabledSteps, step);
    if (state !== "enabled" && state !== "unknown") {
      parallelConfigured = false;
    }
  }
  return { hasCheckoutSubmodules, parallelConfigured, anchor, checkoutCount };
}

function jobRunsOnSupportedHostedRunner(job: WorkflowJob): boolean {
  if (jobUsesContainer(job)) {
    return false;
  }
  return runsOnForms(job).some((form) => {
    const labels = form.labels.map((label) => label.toLowerCase());
    return (
      isStandardHostedLabelList(labels) && labels.every((label) => !label.startsWith("windows-"))
    );
  });
}

async function loadSubmoduleCount(scanContext: RepositoryScanContext | undefined): Promise<number> {
  if (!scanContext) {
    return 0;
  }
  const gitmodulesPath = scanContext.resolve(".gitmodules");
  if (!(await scanContext.pathExists(gitmodulesPath))) {
    return 0;
  }
  const text = await scanContext.readTextFileOrWarn(gitmodulesPath);
  return text === undefined ? 0 : countGitSubmoduleEntries(text);
}

export const preferParallelSubmoduleFetchRule = {
  meta,
  async check(workflow: WorkflowDocument, context: RuleContext): Promise<Diagnostic[]> {
    const submoduleCount = await loadSubmoduleCount(context.scanContext);
    const multipleSubmodules = submoduleCount >= 2;
    if (!multipleSubmodules) {
      return [];
    }

    const findings: Diagnostic[] = [];
    for (const job of workflow.jobs) {
      if (job.usesReusableWorkflow) {
        continue;
      }
      const supportedHostedRunner = jobRunsOnSupportedHostedRunner(job);
      const analysis = jobCheckoutSubmoduleEvidence(workflow, job);
      if (
        !shouldRecommendParallelSubmoduleFetch({
          multipleSubmodules,
          jobEnabled: !jobIsStaticallyDisabled(job),
          supportedHostedRunner,
          checkoutFetchesSubmodules: analysis.hasCheckoutSubmodules,
          parallelFetchConfigured: analysis.parallelConfigured,
        })
      ) {
        continue;
      }
      const anchor = analysis.anchor ?? job.steps[0]!;
      const checkoutDetail =
        analysis.checkoutCount > 1
          ? `${analysis.checkoutCount} checkouts with submodules`
          : "submodules";
      findings.push(
        buildDiagnostic(workflow, meta, anchor.usesNode ?? anchor.node, {
          message: `Job "${job.id}" checks out ${submoduleCount} submodules via actions/checkout (${checkoutDetail}) without parallel submodule fetching.`,
          why: "actions/checkout runs `git submodule update` without `--jobs` or `submodule.fetchJobs`, so Git uses its default of one submodule fetch at a time (submodule.fetchJobs=1). With multiple submodules, fetching them serially can lengthen checkout time, especially on large or slow networks. The gain depends on submodule count, network and Git version.",
          suggestion:
            "Before actions/checkout, add a step that enables parallel submodule fetches for the runner, for example `git config --global submodule.fetchJobs 0` (auto workers) or a fixed worker count >= 2. Alternatively fetch submodules yourself with `git submodule update --init --recursive --jobs N` instead of actions/checkout's `submodules` input. Keep existing checkout inputs unchanged.",
          measurementHint:
            "Compare the checkout step duration and total job time with and without the config on the same runner and repository. Confirm all submodules are present at the expected commits and no fetch errors occur.",
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}" and its actions/checkout steps. If the checkout fetches submodules and no earlier step configures submodule.fetchJobs, add a pre-checkout step such as git config --global submodule.fetchJobs 0 (or a fixed value >= 2), or switch to a manual git submodule update with --jobs N. Preserve submodules, fetch-depth, LFS and other checkout inputs, and verify checkout duration and submodule integrity.`,
          score: 46,
        }),
      );
    }
    return findings;
  },
};
