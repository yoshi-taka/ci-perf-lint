import type { RuleContext } from "../../rule-engine.ts";
import type { WorkflowDocument, WorkflowStep } from "../../workflow.ts";
import { getNode, getScalarValue } from "../../workflow.ts";
import { hasShellInputDocument, shellCommandSegments } from "./command-patterns.ts";
import { packageScriptMap } from "./npm-script-expansion.ts";
import { isLiteralTrue } from "./reusable-workflow-workload.ts";
import { repositoryCommandHead } from "./repository-command-evidence.ts";
import { shellNonDisplayInvocations } from "./shell-invocations.ts";
import { stepConditionIsStaticallyDisabled } from "./step-disabled-decision.ts";
import {
  jobIsStaticallyDisabled,
  jobRunsOnStandardHostedRunner,
  stepIsStaticallyDisabled,
} from "./workflow-jobs.ts";
/**
 * Narrow v1 direct-job evidence for one reusable-workflow callee.
 * Nested call jobs are skipped for the caller. `safe` describes the
 * direct portion only; `heavy` needs unconditional job/step work.
 */
export async function assessReusableWorkflowValidation(
  workflow: WorkflowDocument,
  context: RuleContext,
): Promise<{ heavy: boolean; safe: boolean; reason?: string }> {
  const state: ScanState = { context, scripts: new Map(), calls: 0 };
  const heavyIds: string[] = [];
  const nestedIds: string[] = [];
  let badDetail: string | undefined;
  const rootConfig = textOf(workflow.parsed?.env) + textOf(workflow.parsed?.defaults);
  for (const job of workflow.jobs) {
    const jobCond = typeof job.raw.if === "string" ? job.raw.if : undefined;
    const jobDisabled =
      jobIsStaticallyDisabled(job) ||
      stepConditionIsStaticallyDisabled({
        scalarIfFalse: job.raw.if === false,
        condition: jobCond,
      });
    if (jobDisabled) {
      continue;
    }
    if (job.usesReusableWorkflow) {
      nestedIds.push(job.id);
      continue;
    }
    let verdict: Verdict = SAFE;
    let stepHeavy = false;
    if (
      !jobRunsOnStandardHostedRunner(job) ||
      job.raw.container !== undefined ||
      job.raw.services !== undefined ||
      job.raw.environment !== undefined
    ) {
      verdict = worst(verdict, unknown("runner/container/service/environment context not modeled"));
    }
    if (
      hasEnvironment(workflow.parsed?.env) ||
      hasEnvironment(job.raw.env) ||
      identityPattern.test(rootConfig + textOf(job.raw.env) + textOf(job.raw.defaults))
    ) {
      verdict = worst(verdict, unknown("job config unresolved"));
    }
    for (const step of job.steps) {
      if (stepIsStaticallyDisabled(step)) {
        continue;
      }
      const directory =
        step.workingDirectory ??
        runDefault(job.raw.defaults, "working-directory") ??
        runDefault(workflow.parsed?.defaults, "working-directory");
      const shell =
        getScalarValue(step.node, "shell") ??
        runDefault(job.raw.defaults, "shell") ??
        runDefault(workflow.parsed?.defaults, "shell");
      const stepVerdict =
        shell !== undefined && shell !== "bash" && shell !== "sh"
          ? unknown("custom shell not modeled")
          : await classifyStep(step, state, directory);
      verdict = worst(verdict, stepVerdict);
      if (stepVerdict.heavy && stepIsUnconditional(step)) {
        stepHeavy = true;
      }
    }
    if (isUnconditional(job.raw.if) && stepHeavy && !job.concurrencyNode) {
      heavyIds.push(job.id);
    }
    if (verdict.safety !== "safe" && !badDetail) {
      badDetail = `job "${job.id}": ${verdict.detail ?? verdict.safety}`;
    }
  }
  const parts = [
    heavyIds.length ? `heavy direct job(s) ${quoteIds(heavyIds)} lack job concurrency` : "",
    badDetail ? `not safe: ${badDetail}` : "direct jobs modeled read-only/local",
    nestedIds.length ? `nested call job(s) ${quoteIds(nestedIds)} excluded` : "",
  ].filter(Boolean);
  return { heavy: heavyIds.length > 0, safe: !badDetail, reason: parts.join("; ") };
}
type Safety = "safe" | "unsafe" | "unknown";
type Verdict = { safety: Safety; heavy: boolean; detail?: string };
type ScriptMap = ReadonlyMap<string, string> | undefined;
type ScanState = {
  context: RuleContext;
  scripts: Map<string, Promise<ScriptMap>>;
  calls: number;
};
type Ctx = { dir: string | null; depth: number; state: ScanState };
const SAFE: Verdict = { safety: "safe", heavy: false };
const safe = (heavy = false): Verdict => (heavy ? { safety: "safe", heavy } : SAFE);
const unsafe = (detail: string, heavy = false): Verdict => ({ safety: "unsafe", heavy, detail });
const unknown = (detail: string, heavy = false): Verdict => ({ safety: "unknown", heavy, detail });
const wordSet = (words: string) => new Set(words.split(" "));
function worst(a: Verdict, b: Verdict): Verdict {
  const rank = (v: Verdict) => (v.safety === "unsafe" ? 2 : v.safety === "unknown" ? 1 : 0);
  const winner = rank(b) > rank(a) ? b : a;
  return { ...winner, heavy: a.heavy || b.heavy };
}
const quoteIds = (ids: string[]) => ids.map((id) => `"${id}"`).join(", ");
const textOf = (value: unknown): string =>
  typeof value === "string" ? value : String(JSON.stringify(value));
const identityPattern =
  /\bgithub\s*\.\s*(?:workflow_ref|workflow_sha|workflow)\b|\btojson\s*\(\s*(?:github|inputs)\b|\$\{\{\s*github\s*\}\}|\binputs\s*(?:\.|\[)|\bsecrets\s*(?:\.|\[)|\bGITHUB_WORKFLOW(?:_REF|_SHA)?\b/i;
const heavyTaskPattern =
  /(?:^|[^a-z])(?:build|test|lint|e2e|check|typecheck|verify|compile)(?:[^a-z]|$)/;
const hasTaskWord = (value: string | undefined) =>
  heavyTaskPattern.test(value?.toLowerCase() ?? "");
const basename = (tool: string | undefined) =>
  (tool ?? "").toLowerCase().split(/[\\/]/).pop() ?? "";
const isUnconditional = (condition: unknown) => condition === undefined || isLiteralTrue(condition);
const stepIsUnconditional = (step: WorkflowStep) =>
  isUnconditional(getScalarValue(step.node, "if") ?? step.if);
const helpWords = wordSet("--help -h --version -V");
function hasEnvironment(value: unknown): boolean {
  return (
    value !== undefined &&
    value !== null &&
    (typeof value !== "object" || Array.isArray(value) || Object.keys(value).length > 0)
  );
}
function runDefault(value: unknown, key: "working-directory" | "shell"): unknown {
  if (value === undefined) {
    return undefined;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return "${{ unknown }}";
  }
  const run = (value as Record<string, unknown>).run;
  if (run === null || typeof run !== "object" || Array.isArray(run)) {
    return "${{ unknown }}";
  }
  return (run as Record<string, unknown>)[key];
}
async function classifyStep(
  step: WorkflowStep,
  state: ScanState,
  directory: unknown,
): Promise<Verdict> {
  let verdict: Verdict = SAFE;
  const stepText = `${step.run ?? ""} ${step.workingDirectory ?? ""} ${textOf(step.with)} ${textOf(getNode(step.node, "env")?.toJSON())}`;
  if (hasEnvironment(getNode(step.node, "env")?.toJSON()) || identityPattern.test(stepText)) {
    verdict = worst(verdict, unknown("step config unresolved"));
  }
  if (step.uses) {
    verdict = worst(verdict, classifyUses(step));
  } else if (step.run !== undefined) {
    const ctx: Ctx = { dir: normalizeDir(directory, ""), depth: 0, state };
    verdict = worst(verdict, await classifyShellText(step.run, ctx));
  }
  return verdict;
}
function normalizeDir(value: unknown, base: string): string | null {
  const isText = typeof value === "string";
  const trimmed = isText ? value.trim().replace(/\\/g, "/") : "";
  if (!trimmed) {
    return isText || value == null ? base : null;
  }
  const segments = trimmed.split("/").filter((s) => s && s !== ".");
  if (
    segments.includes("..") ||
    /[$~]/.test(trimmed) ||
    trimmed.startsWith("/") ||
    /^[A-Za-z]:/.test(trimmed)
  ) {
    return null;
  }
  return [...(base ? base.split("/") : []), ...segments].join("/");
}
function scriptsFor(state: ScanState, dir: string | null): Promise<ScriptMap> {
  const scan = state.context.scanContext;
  if (dir === null || !scan) {
    return Promise.resolve(undefined);
  }
  const key = dir || ".";
  const load = scan.loadPackageJson(dir ? `${dir}/package.json` : "package.json");
  const pending =
    state.scripts.get(key) ??
    load.then((entry) => (entry.value ? packageScriptMap(entry.value) : undefined));
  state.scripts.set(key, pending);
  return pending;
}
async function classifyScript(name: string, ctx: Ctx, pass: string): Promise<Verdict> {
  const scripts = await scriptsFor(ctx.state, ctx.dir);
  if (!scripts?.has(name)) {
    return unknown(`script "${name}" not resolved`, hasTaskWord(name));
  }
  let verdict: Verdict = SAFE;
  for (const candidate of [`pre${name}`, name, `post${name}`]) {
    const body = scripts.get(candidate);
    if (body !== undefined) {
      const text = candidate === name ? body + pass : body;
      verdict = worst(verdict, await classifyShellText(text, { ...ctx, depth: ctx.depth + 1 }));
    }
  }
  return verdict;
}
const pmCommands = wordSet(
  "ci install i add publish exec dlx x run run-script test t start stop view list ls audit init create pack prune rebuild version",
);
async function classifyShellText(text: string, ctx: Ctx): Promise<Verdict> {
  if (ctx.depth > 4 || ++ctx.state.calls > 300) {
    return unknown("script nesting too deep");
  }
  if (/\$\(|`/.test(text)) {
    return unknown("shell substitution not modeled");
  }
  if (hasShellInputDocument(text)) {
    return unknown("heredoc not modeled");
  }
  let verdict: Verdict = SAFE;
  for (const segment of shellCommandSegments(text)) {
    const trimmed = segment.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }
    if (/[<>]/.test(segment)) {
      verdict = worst(verdict, unknown("redirection not modeled"));
      continue;
    }
    if (/^(?:(?:export|env|sudo)\b|[A-Za-z_]\w*=)/.test(trimmed)) {
      verdict = worst(verdict, unknown("environment or execution context override"));
      continue;
    }
    if (/^printf\s+-v|^printf\b.*%n/.test(trimmed)) {
      verdict = worst(verdict, unknown("printf variable assignment not modeled"));
      continue;
    }
    const skip =
      /^(?:if|then|elif|else|fi|do|done|esac|\{|\}|!|\(|\))$/.test(trimmed) ||
      /^(?:echo|printf)\b/.test(trimmed.replace(/^(?:if|then|elif|else|do|!|\{)\s+/, ""));
    if (skip) {
      continue;
    }
    const invocations = shellNonDisplayInvocations(segment, false);
    if (!invocations.length) {
      verdict = worst(verdict, unknown("unmodeled shell segment"));
      continue;
    }
    for (const words of invocations) {
      if (basename(words[0]) === "cd") {
        ctx.dir = ctx.dir === null ? null : normalizeDir(words[1] ?? "", ctx.dir);
        continue;
      }
      const packet = await classifyPm(words, ctx);
      verdict = worst(verdict, packet ?? classifyInvocation(words));
    }
  }
  return verdict;
}
async function classifyPm(words: string[], ctx: Ctx): Promise<Verdict | undefined> {
  const tool = basename(words[0]);
  if (!["npm", "pnpm", "yarn", "bun"].includes(tool)) {
    return undefined;
  }
  if (
    words.some((word) =>
      /^(?:--(?:prefix|workspace[s]?|cwd|dir|directory|filter|global)|-[wCg])(?:=|$)/.test(word),
    )
  ) {
    return unknown("package context override");
  }
  const [, action, task] = repositoryCommandHead(words);
  if (!action) {
    return undefined;
  }
  const index = words.indexOf(action, 1);
  const pass = (from: number) => (words.length > from ? ` ${words.slice(from).join(" ")}` : "");
  if (action === "run" || action === "run-script") {
    return task ? classifyScript(task, ctx, pass(index + 2)) : unknown("script without a name");
  }
  if (tool === "npm" && ["test", "t", "start"].includes(action)) {
    return classifyScript(action === "t" ? "test" : action, ctx, pass(index + 1));
  }
  if (["ci", "install", "i", "add"].includes(action)) {
    if (tool !== "npm") {
      return unknown(`${tool} install not modeled`);
    }
    let verdict = classifyInvocation(words);
    const scripts = await scriptsFor(ctx.state, ctx.dir);
    if (!scripts) {
      verdict = worst(verdict, unknown("install package.json not resolved"));
    } else {
      for (const hook of "preinstall install postinstall prepublish preprepare prepare postprepare".split(
        " ",
      )) {
        const body = scripts.get(hook);
        if (body !== undefined) {
          verdict = worst(verdict, await classifyShellText(body, { ...ctx, depth: ctx.depth + 1 }));
        }
      }
    }
    return verdict;
  }
  const shorthand = (tool === "pnpm" || tool === "yarn") && !pmCommands.has(action);
  const bunShorthand =
    tool === "bun" && !pmCommands.has(action) && action !== "build" && action !== "test";
  return shorthand || bunShorthand ? classifyScript(action, ctx, pass(index + 1)) : undefined;
}
const heavyTools = wordSet("jest vitest mocha eslint biome oxlint ruff mypy tsc tsup pytest");

function classifyInvocation(words: string[]): Verdict {
  const tool = basename(words[0]);
  const args = words.slice(1);
  if (!tool || tool.startsWith("-") || tool.startsWith("$")) {
    return unknown(`unmodeled command "${words[0] ?? ""}"`);
  }
  if (/[\\/]/.test(words[0] ?? "")) {
    return unknown("local or absolute executable is opaque");
  }
  if (args.some((w) => helpWords.has(w))) {
    return safe();
  }
  const action = args[0] ?? "";
  if (["npm", "pnpm", "yarn", "bun"].includes(tool)) {
    if (action === "publish") {
      return unsafe("package publish");
    }
    if (["ci", "install", "i", "add"].includes(action)) {
      return safe(action !== "add");
    }
    return tool === "bun" && ["test", "build"].includes(action)
      ? safe(true)
      : unknown(`"${tool} ${action}" not modeled`);
  }
  if (tool === "rm") {
    for (const target of args.filter((w) => !w.startsWith("-"))) {
      if (/^[/~]|[A-Za-z]:|\.\.|[$`]/.test(target)) {
        return unsafe(`rm target "${target}" not scoped`);
      }
    }
    return safe();
  }
  if (tool === "prettier") {
    return args.includes("--check") ? safe() : unknown("prettier without --check");
  }
  return heavyTools.has(tool) ? safe(true) : unknown(`command "${tool}" not modeled`);
}

const safeSetupActions = wordSet(
  "actions/checkout actions/setup-node oven-sh/setup-bun astral-sh/setup-uv",
);
function classifyUses(step: WorkflowStep): Verdict {
  const action = (step.uses ?? "").split("@")[0]!.toLowerCase();
  const override = ["repository", "ref", "path"].some((key) => step.with?.[key] !== undefined);
  if (action === "actions/checkout" && override) {
    return unknown("checkout repository/ref/path override");
  }
  return safeSetupActions.has(action) ? safe() : unknown(`unknown action "${action}"`);
}
