import type { WorkflowDocument, WorkflowStep } from "../../workflow.ts";
import { getNode, getScalarValue } from "../../workflow.ts";
import {
  hasDirectHeavySignals,
  isHeavyJob,
  jobHasMatrix,
  stepIsStaticallyDisabled,
} from "./workflow-jobs.ts";
import { repositoryCommandHead, repositoryInvocations } from "./repository-command-evidence.ts";

/**
 * Exact literal-true condition only: boolean `true`, the string `"true"`,
 * or a complete `${{ true }}` wrapper. Half-wrappers such as `${{ true`
 * or `true }}` are malformed and do not qualify.
 */
export function isLiteralTrue(value: unknown): boolean {
  if (value === true) {
    return true;
  }
  if (typeof value !== "string") {
    return false;
  }
  const trimmed = value.trim();
  return trimmed === "true" || /^\$\{\{\s*true\s*\}\}$/.test(trimmed);
}

export function hasNeeds(value: unknown): boolean {
  if (value === undefined || value === null) {
    return false;
  }
  if (typeof value === "string") {
    return value.trim().length > 0;
  }
  if (Array.isArray(value)) {
    return value.length > 0;
  }
  return true;
}

// Configuration that differs between a direct push run and a called run of
// the same workflow. `github.event_name` deliberately does not match: a
// called workflow keeps the caller's push event, so it is equal on both
// routes. Secret values are never inspected here.
const identityDependentPattern =
  /\bgithub\s*\.\s*(?:workflow_ref|workflow_sha|workflow)\b|\bgithub\s*\[\s*['"](?:workflow_ref|workflow_sha|workflow)['"]\s*]|\btojson\s*\(\s*(?:github|inputs)\b|\$\{\{\s*github\s*\}\}|\binputs\s*(?:\.|\[)|\bGITHUB_WORKFLOW(?:_REF|_SHA)?\b/i;

// Executables whose mere presence in command position is build/test/lint
// work, and task words that make a package-manager script or build target
// recognizable work. Display commands, shell predicates (`test -f ...`),
// downloads (`curl <url-with-build>`), and publish/version commands never
// qualify: classification below works on parsed invocations, not substrings.
const directToolNames = new Set([
  "jest",
  "vitest",
  "mocha",
  "pytest",
  "py.test",
  "eslint",
  "biome",
  "oxlint",
  "ruff",
  "mypy",
  "tsc",
]);
const heavyTaskWords = new Set([
  "build",
  "test",
  "tests",
  "lint",
  "e2e",
  "integration",
  "bench",
  "benchmark",
  "check",
  "typecheck",
  "verify",
  "compile",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function configText(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (Array.isArray(value)) {
    return value.map(configText).join("\n");
  }
  if (isRecord(value)) {
    try {
      return JSON.stringify(value);
    } catch {
      return "";
    }
  }
  return "";
}

function hasHeavyTaskWord(value: string | undefined): boolean {
  if (!value) {
    return false;
  }
  return value
    .toLowerCase()
    .split(/[^a-z]+/)
    .some((word) => heavyTaskWords.has(word));
}

function toolBasename(tool: string | undefined): string {
  return (tool ?? "").toLowerCase().split(/[\\/]/).pop() ?? "";
}

function invocationIsHeavy(words: string[]): boolean {
  const [rawTool, action, task] = repositoryCommandHead(words);
  const tool = toolBasename(rawTool);
  if (!tool || tool.startsWith("-")) {
    return false;
  }
  const args = words.slice(1);
  // Display flags do not execute a build/test, even with positional arguments.
  // Other flag-only invocations (e.g. `jest --ci`) still do real work.
  if (args.some((word) => ["--help", "-h", "--version", "-V"].includes(word))) {
    return false;
  }
  if (directToolNames.has(tool)) {
    return true;
  }
  if (["npm", "pnpm", "yarn", "bun"].includes(tool)) {
    if (action === "run" || action === "run-script") {
      return hasHeavyTaskWord(task);
    }
    if (action === "exec" || action === "dlx" || action === "x") {
      return directToolNames.has(toolBasename(task)) || hasHeavyTaskWord(task);
    }
    // `npm test`, `pnpm build`, `yarn lint`, an install/ci setup pass.
    // `npm publish`, `npm --version`, and metadata commands do not qualify.
    return (
      action === "test" ||
      action === "ci" ||
      action === "install" ||
      action === "i" ||
      hasHeavyTaskWord(action) ||
      directToolNames.has(toolBasename(action))
    );
  }
  if (tool === "go") {
    return action === "test" || action === "build";
  }
  if (tool === "cargo") {
    return action === "test" || action === "build" || action === "check" || action === "run";
  }
  if (["make", "gmake", "just", "task", "ninja"].includes(tool)) {
    const targets = args.filter((word) => !word.startsWith("-"));
    return targets.length === 0 || targets.some(hasHeavyTaskWord);
  }
  if (["mvn", "gradle", "gradlew", "dotnet", "bazel", "buck2"].includes(tool)) {
    return hasHeavyTaskWord(action) || args.some(hasHeavyTaskWord);
  }
  if (tool === "cmake") {
    return action === "--build" || args.includes("--build");
  }
  if (tool === "docker") {
    return action === "build" || (action === "buildx" && (task === "build" || task === "bake"));
  }
  if (tool === "turbo" || tool === "nx" || tool === "lerna") {
    return hasHeavyTaskWord(task) || hasHeavyTaskWord(action) || args.some(hasHeavyTaskWord);
  }
  if (["uv", "poetry", "pdm", "pixi", "hatch"].includes(tool) && action === "run") {
    return directToolNames.has(toolBasename(task)) || hasHeavyTaskWord(task);
  }
  if (["pip", "pip3", "bundle", "bundler"].includes(tool)) {
    return action === "install" || action === "ci";
  }
  return false;
}

function stepExecutableText(step: WorkflowStep): string {
  let withText = "";
  try {
    withText = configText(step.with);
  } catch {
    withText = "";
  }
  return [
    step.run ?? "",
    step.uses ?? "",
    withText,
    configText(getNode(step.node, "env")?.toJSON()),
    configText(getNode(step.node, "with")?.toJSON()),
    configText(getNode(step.node, "shell")?.toJSON()),
    step.workingDirectory ?? "",
  ].join("\n");
}

function stepCondition(step: WorkflowStep): unknown {
  return getScalarValue(step.node, "if") ?? step.if;
}

function stepHasUnconditionalHeavyRun(step: WorkflowStep): boolean {
  if (!step.run) {
    return false;
  }
  const condition = stepCondition(step);
  if (condition !== undefined && !isLiteralTrue(condition)) {
    return false;
  }
  if (stepIsStaticallyDisabled(step)) {
    return false;
  }
  return repositoryInvocations(step.run).some(invocationIsHeavy);
}

/**
 * Callee jobs with visible, unconditional, expensive work. A conditional
 * job elsewhere in the callee does not disqualify an unconditional heavy
 * job; nested reusable-call jobs and steps that only publish/side-effect
 * (no direct heavy `run:` command) never qualify.
 */
export function qualifyingHeavyJobIds(callee: WorkflowDocument): string[] {
  // Top-level `env`/`defaults` apply to every job in the callee, so
  // identity-dependent values there abstain for the whole workflow. An
  // unrelated job's own steps are never inspected (see per-job check).
  const topLevelText = [configText(callee.parsed?.env), configText(callee.parsed?.defaults)].join(
    "\n",
  );
  if (identityDependentPattern.test(topLevelText)) {
    return [];
  }
  const ids: string[] = [];
  for (const job of callee.jobs) {
    if (job.usesReusableWorkflow) {
      continue;
    }
    if (!isHeavyJob(job) || !hasDirectHeavySignals(job)) {
      continue;
    }
    if (job.raw.if !== undefined && !isLiteralTrue(job.raw.if)) {
      continue;
    }
    if (jobHasMatrix(job) || hasNeeds(job.raw.needs)) {
      continue;
    }
    const jobSetupText = [
      configText(job.raw["runs-on"]),
      configText(job.raw.env),
      configText(job.raw.container),
      configText(job.raw.services),
      configText(job.raw.strategy),
      configText(job.raw.defaults),
    ].join("\n");
    if (identityDependentPattern.test(jobSetupText)) {
      continue;
    }
    // Whole-job executable config: a prior setup step can inject identity
    // values (e.g. via $GITHUB_ENV) that later heavy steps consume.
    if (job.steps.some((step) => identityDependentPattern.test(stepExecutableText(step)))) {
      continue;
    }
    if (job.steps.some(stepHasUnconditionalHeavyRun)) {
      ids.push(job.id);
    }
  }
  return ids;
}
