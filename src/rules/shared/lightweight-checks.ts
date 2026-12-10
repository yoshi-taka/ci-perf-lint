import type { WorkflowDocument, WorkflowJob, WorkflowStep } from "../../workflow.ts";
import { getScalarValue } from "../../workflow.ts";
import { isMap } from "../../yaml/index.ts";
import { shellNonDisplayInvocations } from "./shell-invocations.ts";
import { hasShellInputDocument } from "./command-patterns.ts";
import { workflowHasUnmodeledShell } from "./workflow-command-context.ts";

// These are exclusions from the existing heavy heuristic, not a catalogue of
// heavy commands. Unknown actions, scripts and task runners keep the old result.
const setupActions = new Set([
  "actions/checkout",
  "actions/setup-go",
  "actions/setup-node",
  "actions/setup-python",
  "hashicorp/setup-terraform",
  "actions/cache",
  "actions/cache/restore",
  "actions/cache/save",
  "namespacelabs/nscloud-cache-action",
]);
const checkActions = new Set(["crate-ci/typos", "reviewdog/action-shfmt", "psf/black"]);

// External notification / change-event actions. A job using only these (plus
// neutral setup/display steps) sends events instead of validating changes, so
// it is not a read-only validation job. Unknown actions are never classified.
const sideEffectActions = new Set([
  "slackapi/slack-github-action",
  "8398a7/action-slack",
  "rjstone/discord-webhook-notify",
  "appleboy/telegram-action",
  "dawidd6/action-send-mail",
  "zulip/github-actions-zulip/send-message",
  "peter-evans/repository-dispatch",
  "peter-evans/create-or-update-comment",
]);
const formatCommands = new Set([
  "shfmt",
  "gofmt",
  "goimports",
  "typos",
  "codespell",
  "prettier",
  "oxfmt",
  "black",
]);

function actionKind(step: WorkflowStep): "setup" | "check" | undefined {
  const action = step.uses?.split("@")[0]?.toLowerCase();
  if (action && setupActions.has(action)) {
    // A replacement repository may add arbitrary setup/build work.
    if (action === "actions/checkout" && step.with?.repository !== undefined) {
      return undefined;
    }
    return "setup";
  }
  if (action && checkActions.has(action)) {
    return "check";
  }
  if (
    action === "luizm/action-sh-checker" &&
    Object.keys(step.with ?? {}).every((key) =>
      /^sh_checker_(?:shellcheck|shfmt)_disable$/.test(key),
    ) &&
    !["sh_checker_shellcheck_disable", "sh_checker_shfmt_disable"].every(
      (key) => step.with?.[key] === true || step.with?.[key] === "true",
    )
  ) {
    return "check";
  }
  return undefined;
}

function isCheckCommand([tool, action, ...args]: string[]): boolean {
  return (
    formatCommands.has(tool ?? "") ||
    (tool === "cargo" && action === "fmt") ||
    (tool === "ruff" && action === "format") ||
    (tool === "addlicense" && [action, ...args].includes("-check")) ||
    // `terraform fmt` without -check rewrites files; only the check form is
    // a read-only lightweight check.
    (tool === "terraform" &&
      action === "fmt" &&
      args.some((arg) => arg === "-check" || arg === "--check" || arg.startsWith("-check=")))
  );
}

const blackBootstrapFlags = new Set([
  "-q",
  "--quiet",
  "--disable-pip-version-check",
  "--no-cache-dir",
]);

/** `pip install black[==version]` alone, as the bootstrap for a black check. */
function isBlackBootstrapCommand([tool, action, ...args]: string[]): boolean {
  if (!["pip", "pip3"].includes(tool ?? "") || action !== "install") {
    return false;
  }
  const packages: string[] = [];
  for (const arg of args) {
    if (arg.startsWith("-")) {
      if (!blackBootstrapFlags.has(arg)) {
        return false;
      }
      continue;
    }
    packages.push(arg);
  }
  return packages.length === 1 && /^black(?:\[[^\]]+\])?(?:==[^\s]+)?$/.test(packages[0]!);
}

/** Only a literal, single-package CLI build with a named local output is modeled. */
function builtCli(words: string[]): string | undefined {
  if (words[0] !== "go" || words[1] !== "build") {
    return undefined;
  }
  let output: string | undefined;
  const packages: string[] = [];
  for (let index = 2; index < words.length; index++) {
    const word = words[index]!;
    if (word === "-v" || word === "-trimpath") {
      continue;
    }
    if (word === "-o" && output === undefined) {
      output = words[++index];
    } else if (!word.startsWith("-")) {
      packages.push(word);
    } else {
      return undefined;
    }
  }
  return output &&
    /^[a-zA-Z_][\w.-]*$/.test(output) &&
    packages.length === 1 &&
    packages[0] === `./cmd/${output}`
    ? output
    : undefined;
}

function isBuiltCliCheck(words: string[]): boolean {
  const args = words.slice(1);
  return (
    (args[0] === "fmt" &&
      args.includes("--check") &&
      args.slice(1).every((arg) => arg === "--all" || arg === "--check")) ||
    (args.length === 3 &&
      args[0] === "debug" &&
      args[1] === "update-license" &&
      args[2] === "--check")
  );
}

function directoryKey(job: WorkflowJob, step: WorkflowStep): string {
  const defaults = job.raw.defaults as { run?: { "working-directory"?: unknown } } | undefined;
  // Keep inherited and explicit directories distinct when workflow defaults
  // aren't available here. This deliberately prefers missed exclusions.
  return JSON.stringify(step.workingDirectory ?? defaults?.run?.["working-directory"] ?? null);
}

export function jobIsKnownLightweightCheckOnly(
  job: WorkflowJob,
  workflow?: WorkflowDocument,
): boolean {
  if (
    job.usesReusableWorkflow ||
    job.raw.container ||
    job.raw.services ||
    (job.raw.strategy as { matrix?: unknown } | undefined)?.matrix
  ) {
    return false;
  }
  let hasCheck = false;
  let bootstrappedBlack = false;
  let hasBlackCheck = false;
  const builds = new Map<string, boolean>();
  for (const step of job.steps) {
    const condition = isMap(step.node) ? getScalarValue(step.node, "if") : step.if;
    if (condition === false || condition === "false") {
      continue;
    }
    if (step.uses) {
      // A later checkout/cache restore could replace the tracked local binary.
      if (builds.size > 0) {
        return false;
      }
      const kind = actionKind(step);
      if (!kind) {
        return false;
      }
      hasCheck ||= kind === "check";
    }
    if (step.run === undefined) {
      continue;
    }
    const run = step.run;
    if (
      workflowHasUnmodeledShell(workflow, job, step) ||
      hasShellInputDocument(run) ||
      /\$\{\{|\$\(|`|[<>]|\b(?:if|for|while|until|case|function|trap)\b/.test(run)
    ) {
      return false;
    }
    // Keep package/task runners opaque. Unwrapping `pnpm run fmt` would mistake
    // the repository's script name for a known standalone executable.
    const commands = shellNonDisplayInvocations(run, false);
    if (
      commands.length === 0 &&
      run.split("\n").some((line) => line.trim() && !/^\s*(?:#|echo\b|printf\b)/.test(line))
    ) {
      return false;
    }
    for (const words of commands) {
      if (["true", "false", ":", "set"].includes(words[0] ?? "")) {
        continue;
      }
      if (isCheckCommand(words)) {
        hasCheck = true;
        if (words[0] === "black") {
          hasBlackCheck = true;
        }
        continue;
      }
      if (isBlackBootstrapCommand(words)) {
        bootstrappedBlack = true;
        continue;
      }
      const key = `${directoryKey(job, step)}:${words[0]?.replace(/^\.\//, "")}`;
      if (words[0]?.startsWith("./") && builds.has(key) && isBuiltCliCheck(words)) {
        builds.set(key, true);
        hasCheck = true;
        continue;
      }
      const output = builtCli(words);
      if (output && condition === undefined && !/[&|]/.test(run)) {
        const buildKey = `${directoryKey(job, step)}:${output}`;
        if (builds.has(buildKey)) {
          return false;
        }
        builds.set(buildKey, false);
        continue;
      }
      return false;
    }
  }
  return (
    hasCheck &&
    [...builds.values()].every(Boolean) &&
    // A black bootstrap only counts when this job actually runs black.
    (!bootstrappedBlack || hasBlackCheck)
  );
}

function stepConditionIsFalse(step: WorkflowStep): boolean {
  const condition = isMap(step.node) ? getScalarValue(step.node, "if") : step.if;
  return condition === false || condition === "false";
}

/**
 * True when every active step is a known side-effect action, a neutral setup
 * action, or display-only output, and at least one side-effect action runs.
 * Jobs that only send external notifications/change events are neither
 * read-only validation nor heavy build work.
 */
export function jobIsKnownSideEffectOnly(job: WorkflowJob): boolean {
  if (
    job.usesReusableWorkflow ||
    job.raw.container ||
    job.raw.services ||
    (job.raw.strategy as { matrix?: unknown } | undefined)?.matrix
  ) {
    return false;
  }
  let hasSideEffect = false;
  for (const step of job.steps) {
    if (stepConditionIsFalse(step)) {
      continue;
    }
    if (step.uses) {
      const action = step.uses.split("@")[0]?.toLowerCase();
      if (action && sideEffectActions.has(action)) {
        hasSideEffect = true;
        continue;
      }
      if (actionKind(step) === "setup") {
        continue;
      }
      return false;
    }
    if (step.run === undefined) {
      continue;
    }
    // Display-only run steps are neutral; any modeled execution is not.
    const commands = shellNonDisplayInvocations(step.run, false);
    if (
      commands.length > 0 ||
      hasShellInputDocument(step.run) ||
      /\$\{\{|\$\(|`|[<>]|\b(?:if|for|while|until|case|function|trap)\b/.test(step.run) ||
      step.run.split("\n").some((line) => line.trim() && !/^\s*(?:#|echo\b|printf\b)/.test(line))
    ) {
      return false;
    }
  }
  return hasSideEffect;
}
