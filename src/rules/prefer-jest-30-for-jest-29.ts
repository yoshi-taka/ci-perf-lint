import path from "node:path";
import type { RuleContext } from "../rule-engine.ts";
import type { Diagnostic, RuleMeta } from "../types.ts";
import type { WorkflowDocument, WorkflowJob } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { versionSpecIsBelow } from "../repository-dependency-versions.ts";
import { textRunsTool } from "./shared/tool-command-evidence.ts";
import { shellCommandSegments } from "./shared/command-patterns.ts";
import { workflowWorkingDirectory } from "./shared/workflow-command-context.ts";
import { isPackageManagerBuiltin, packageScriptMap } from "./shared/npm-script-expansion.ts";
import { shellInvocationsWithWorkingDirectory } from "./shared/shell-working-directory.ts";

// Sources:
// - https://jestjs.io/ja/docs/upgrading-to-jest30
// - https://oxc.rs/docs/guide/usage/linter/rules/jest/no-alias-methods
const meta = {
  id: "prefer-jest-30-for-jest-29",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/prefer-jest-30-for-jest-29.md",
} satisfies RuleMeta;

type PackageManager = "npm" | "pnpm" | "yarn" | "bun";

interface ParsedPackageManagerCommand {
  readonly manager: PackageManager;
  readonly script: string | undefined;
  readonly workspaceSelectors: readonly string[];
  readonly excludeSelectors: readonly string[];
  readonly workspaceRoot: boolean;
  readonly workspaceAll: boolean;
  readonly includeWorkspaceRoot: boolean;
  readonly directory: string | undefined;
}

interface MutableCommandState {
  workspaceSelectors: string[];
  excludeSelectors: string[];
  workspaceRoot: boolean;
  workspaceAll: boolean;
  includeWorkspaceRoot: boolean;
  directory: string | undefined;
}

interface OptionRule {
  readonly kind: "flag" | "value";
  readonly selector?: "workspace" | "filter" | "exclude";
  readonly directory?: boolean;
  readonly workspaceRoot?: boolean;
  readonly workspaceAll?: boolean;
  readonly includeWorkspaceRoot?: boolean;
}

const commonBooleanFlags = new Set([
  "--silent",
  "-s",
  "--quiet",
  "-q",
  "--verbose",
  "-v",
  "--if-present",
  "--no-bail",
  "--ignore-scripts",
  "--no-fund",
  "--no-audit",
  "--json",
]);

const commonValueFlags = new Set([
  "--registry",
  "--cache",
  "--cache-dir",
  "--loglevel",
  "--tag",
  "--omit",
  "--userconfig",
  "--globalconfig",
  "--config",
]);

function optionRule(manager: PackageManager, name: string): OptionRule | undefined {
  if (name === "-C" || name === "--cwd" || name === "--dir") {
    return { kind: "value", directory: true };
  }
  if (manager === "npm") {
    if (name === "-w" || name === "--workspace") {
      return { kind: "value", selector: "workspace" };
    }
    if (name === "--workspaces") {
      return { kind: "flag", workspaceAll: true };
    }
    if (name === "--include-workspace-root") {
      return { kind: "flag", includeWorkspaceRoot: true };
    }
    if (name === "--prefix") {
      return { kind: "value", directory: true };
    }
    if (
      commonBooleanFlags.has(name) ||
      [
        "--global",
        "-g",
        "--force",
        "--dry-run",
        "--foreground-scripts",
        "--workspaces-update",
      ].includes(name)
    ) {
      return { kind: "flag" };
    }
    if (commonValueFlags.has(name) || ["--include", "--save-prefix", "--scope"].includes(name)) {
      return { kind: "value" };
    }
    return undefined;
  }
  if (manager === "pnpm") {
    if (name === "-w" || name === "--workspace-root") {
      return { kind: "flag", workspaceRoot: true };
    }
    if (name === "-r" || name === "--recursive") {
      return { kind: "flag", workspaceAll: true };
    }
    if (name === "--include-workspace-root") {
      return { kind: "flag", includeWorkspaceRoot: true };
    }
    if (name === "--filter" || name === "-F") {
      return { kind: "value", selector: "filter" };
    }
    if (
      commonBooleanFlags.has(name) ||
      [
        "--parallel",
        "--stream",
        "--aggregate-output",
        "--bail",
        "--offline",
        "--prefer-offline",
        "--frozen-lockfile",
        "--no-frozen-lockfile",
        "--lockfile-only",
        "--force",
        "--global",
        "-g",
        "--reporter",
      ].includes(name)
    ) {
      return name === "--reporter" ? { kind: "value" } : { kind: "flag" };
    }
    if (
      commonValueFlags.has(name) ||
      [
        "--store-dir",
        "--virtual-store-dir",
        "--modules-dir",
        "--package-manager",
        "--workspace-concurrency",
        "--config-dir",
        "--global-dir",
        "--state-dir",
        "--scope",
      ].includes(name)
    ) {
      return { kind: "value" };
    }
    return undefined;
  }
  if (manager === "yarn") {
    if (name === "--filter" || name === "-F") {
      return { kind: "value", selector: "filter" };
    }
    if (name === "-A" || name === "--all") {
      return { kind: "flag", workspaceAll: true };
    }
    if (name === "--from" || name === "--include") {
      return { kind: "value", selector: "filter" };
    }
    if (name === "--exclude") {
      return { kind: "value", selector: "exclude" };
    }
    if (
      [
        "--silent",
        "--verbose",
        "--json",
        "--immutable",
        "--inline-builds",
        "--no-immutable",
        "--check-cache",
        "--no-progress",
        "--offline",
        "--prefer-offline",
        "--immutable-cache",
        "--no-immutable-cache",
        "--recursive",
        "-R",
        "--parallel",
        "-p",
        "--topological",
        "-t",
        "--interactive",
        "-i",
      ].includes(name)
    ) {
      return { kind: "flag" };
    }
    if (
      commonBooleanFlags.has(name) ||
      commonValueFlags.has(name) ||
      ["--mode", "--jobs", "-j"].includes(name)
    ) {
      return commonBooleanFlags.has(name) ? { kind: "flag" } : { kind: "value" };
    }
    return undefined;
  }
  if (name === "--filter" || name === "-F") {
    return { kind: "value", selector: "filter" };
  }
  if (
    [
      "--silent",
      "--bail",
      "--watch",
      "--smol",
      "--hot",
      "--dry-run",
      "--no-install",
      "--frozen-lockfile",
      "--yarn",
      "--production",
    ].includes(name)
  ) {
    return { kind: "flag" };
  }
  if (commonBooleanFlags.has(name)) {
    return { kind: "flag" };
  }
  if (commonValueFlags.has(name) || ["--config"].includes(name)) {
    return { kind: "value" };
  }
  return undefined;
}

function initialState(): MutableCommandState {
  return {
    workspaceSelectors: [],
    excludeSelectors: [],
    workspaceRoot: false,
    workspaceAll: false,
    includeWorkspaceRoot: false,
    directory: undefined,
  };
}

function applyOptionValue(rule: OptionRule, value: string, state: MutableCommandState): void {
  if (rule.directory) {
    state.directory = value;
  } else if (rule.selector === "exclude") {
    state.excludeSelectors.push(value);
  } else if (rule.selector) {
    state.workspaceSelectors.push(value);
  }
}

function applyOptionFlag(rule: OptionRule, state: MutableCommandState): void {
  if (rule.workspaceRoot) {
    state.workspaceRoot = true;
  }
  if (rule.workspaceAll) {
    state.workspaceAll = true;
  }
  if (rule.includeWorkspaceRoot) {
    state.includeWorkspaceRoot = true;
  }
}

function parseOptionToken(
  manager: PackageManager,
  words: readonly string[],
  index: number,
  state: MutableCommandState,
): number | undefined {
  const word = words[index]!;
  let name = word;
  let inline: string | undefined;
  if (word.startsWith("--")) {
    const equality = word.indexOf("=");
    if (equality >= 0) {
      name = word.slice(0, equality);
      inline = word.slice(equality + 1);
    }
  } else if (word.startsWith("-") && word.length > 2) {
    if (word[2] === "=") {
      name = word.slice(0, 2);
      inline = word.slice(3);
    } else {
      const short = optionRule(manager, word.slice(0, 2));
      if (short?.kind === "value") {
        name = word.slice(0, 2);
        inline = word.slice(2);
      } else if (short?.kind === "flag") {
        for (const char of word.slice(1)) {
          const rule = optionRule(manager, `-${char}`);
          if (rule?.kind !== "flag") {
            return undefined;
          }
          applyOptionFlag(rule, state);
        }
        return index + 1;
      }
    }
  }
  const rule = optionRule(manager, name);
  if (!rule) {
    return undefined;
  }
  if (rule.kind === "value") {
    let value = inline;
    let next = index + 1;
    if (value === undefined) {
      value = words[next];
      if (value === undefined) {
        return undefined;
      }
      next++;
    }
    applyOptionValue(rule, value, state);
    return next;
  }
  if (inline === "false" || inline === "0") {
    return index + 1;
  }
  applyOptionFlag(rule, state);
  return index + 1;
}

function isPackageManager(value: string | undefined): value is PackageManager {
  return value === "npm" || value === "pnpm" || value === "yarn" || value === "bun";
}

function scriptForAction(
  manager: PackageManager,
  action: string,
  explicitRun: boolean,
): string | undefined {
  if (action === "test" || (manager === "npm" && action === "t")) {
    return manager === "bun" && !explicitRun ? undefined : "test";
  }
  if (action === "start" || action === "stop" || action === "restart") {
    return action;
  }
  if (manager === "npm") {
    return undefined;
  }
  if (isPackageManagerBuiltin(manager, action)) {
    return undefined;
  }
  return action;
}

function parsePackageManagerCommand(
  words: readonly string[],
): ParsedPackageManagerCommand | undefined {
  const manager = words[0]?.toLowerCase();
  if (!isPackageManager(manager)) {
    return undefined;
  }
  const state = initialState();

  if (manager === "yarn" && words[1] === "workspace" && words[2]) {
    state.workspaceSelectors.push(words[2]);
    let index = 3;
    while (index < words.length && words[index]!.startsWith("-")) {
      const next = parseOptionToken(manager, words, index, state);
      if (next === undefined) {
        return undefined;
      }
      index = next;
    }
    if (index >= words.length) {
      return undefined;
    }
    const action = words[index++]!;
    let script: string | undefined;
    if (action === "run" || action === "run-script") {
      while (index < words.length && words[index]!.startsWith("-")) {
        const next = parseOptionToken(manager, words, index, state);
        if (next === undefined) {
          return undefined;
        }
        index = next;
      }
      script = words[index];
    } else {
      script = scriptForAction(manager, action, false);
    }
    return { manager, script, ...state };
  }

  if (manager === "yarn" && words[1] === "workspaces" && words[2] === "foreach") {
    state.workspaceAll = true;
    let index = 3;
    while (index < words.length && words[index]!.startsWith("-")) {
      const next = parseOptionToken(manager, words, index, state);
      if (next === undefined) {
        return undefined;
      }
      index = next;
    }
    if (index >= words.length) {
      return undefined;
    }
    const action = words[index]!;
    let script: string | undefined;
    if (action === "run" || action === "run-script") {
      script = words[index + 1];
    } else if (isPackageManager(action)) {
      const nested = parsePackageManagerCommand(words.slice(index));
      script = nested?.script;
    } else {
      script = scriptForAction(manager, action, false);
    }
    return { manager, script, ...state };
  }

  let index = 1;
  while (index < words.length) {
    const word = words[index]!;
    if (word === "--") {
      index++;
      break;
    }
    if (!word.startsWith("-") || word === "-") {
      break;
    }
    const next = parseOptionToken(manager, words, index, state);
    if (next === undefined) {
      return undefined;
    }
    index = next;
  }
  if (index >= words.length) {
    return undefined;
  }
  const action = words[index++]!;
  let script: string | undefined;
  let explicitRun = false;
  if (action === "run" || action === "run-script") {
    explicitRun = true;
    while (index < words.length && words[index]!.startsWith("-")) {
      const next = parseOptionToken(manager, words, index, state);
      if (next === undefined) {
        return undefined;
      }
      index = next;
    }
    script = words[index];
    if (script !== undefined) {
      index++;
    }
  } else {
    script = scriptForAction(manager, action, explicitRun);
  }
  while (index < words.length) {
    const word = words[index]!;
    if (word === "--") {
      break;
    }
    if (word.startsWith("-") && word !== "-") {
      const next = parseOptionToken(manager, words, index, state);
      index = next ?? index + 1;
      continue;
    }
    index++;
  }
  return { manager, script, ...state };
}

function normalizeRelativeDirectory(value: string | undefined): string {
  const normalized = path.posix.normalize((value ?? ".").replace(/\\/g, "/"));
  return normalized === "." || normalized === "./"
    ? ""
    : normalized.replace(/^\.\//, "").replace(/\/$/, "");
}

function manifestDirectory(manifestPath: string): string {
  const directory = path.posix.dirname(manifestPath.replace(/\\/g, "/"));
  return directory === "." ? "" : directory;
}

interface ManifestEntry {
  readonly manifestPath: string;
  readonly directory: string;
  readonly packageJson: Record<string, unknown> | undefined;
}

function normalizeWorkspaceSelector(raw: string): string {
  let text = raw.trim();
  if (text.startsWith("{") && text.endsWith("}")) {
    text = text.slice(1, -1);
  }
  text = text.replace(/^\^?\.\.\./, "").replace(/\^?\.\.\.$/, "");
  text = text.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
  return text;
}

function globToRegExp(pattern: string): RegExp {
  let source = "^";
  for (let index = 0; index < pattern.length; index++) {
    const char = pattern[index]!;
    if (char === "*") {
      if (pattern[index + 1] === "*") {
        source += ".*";
        index++;
      } else {
        source += "[^/]*";
      }
    } else if (char === "?") {
      source += "[^/]";
    } else {
      source += /[\\^$.*+?()[\]{}|]/.test(char) ? `\\${char}` : char;
    }
  }
  return new RegExp(`${source}$`);
}

function matchesSelectorPattern(value: string, pattern: string): boolean {
  if (!value) {
    return false;
  }
  if (/[*?]/.test(pattern)) {
    return globToRegExp(pattern).test(value);
  }
  return value === pattern;
}

function selectorMatchesEntry(entry: ManifestEntry, raw: string): boolean {
  const pattern = normalizeWorkspaceSelector(raw);
  if (!pattern) {
    return false;
  }
  const name = typeof entry.packageJson?.name === "string" ? entry.packageJson.name : undefined;
  if (name && matchesSelectorPattern(name, pattern)) {
    return true;
  }
  if (
    entry.directory &&
    (entry.directory === pattern ||
      entry.directory.endsWith(`/${pattern}`) ||
      matchesSelectorPattern(entry.directory, pattern))
  ) {
    return true;
  }
  return false;
}

function combineWorkingDirectory(base: string, relative: string | undefined): string | undefined {
  if (relative === undefined) {
    return undefined;
  }
  const normalizedBase = normalizeRelativeDirectory(base);
  const joined = path.posix.normalize(path.posix.join(normalizedBase || ".", relative || "."));
  if (relative && (joined === ".." || joined.startsWith("../") || joined.startsWith("/"))) {
    return undefined;
  }
  return normalizeRelativeDirectory(joined);
}

async function loadManifestEntries(context: RuleContext): Promise<ManifestEntry[]> {
  const scanContext = context.scanContext;
  const paths = scanContext
    ? [...new Set(["package.json", ...(await scanContext.workspacePackageJsonPaths())])]
    : ["package.json"];
  return Promise.all(
    paths.map(async (manifestPath) => ({
      manifestPath,
      directory: manifestDirectory(manifestPath),
      packageJson: scanContext
        ? (await scanContext.loadPackageJson(manifestPath)).value
        : undefined,
    })),
  );
}

function selectManifests(
  entries: readonly ManifestEntry[],
  command: ParsedPackageManagerCommand,
  workingDirectory: string,
): readonly ManifestEntry[] {
  const root = entries.find((entry) => entry.manifestPath === "package.json");
  if (command.workspaceRoot) {
    return root ? [root] : [];
  }
  const workspaces = entries.filter((entry) => entry.directory !== "");
  let base = command.workspaceAll ? (workspaces.length > 0 ? workspaces : entries) : entries;
  if (command.workspaceAll && command.includeWorkspaceRoot) {
    base = entries;
  }
  const positives: string[] = [];
  const negatives: string[] = [...command.excludeSelectors];
  for (const selector of command.workspaceSelectors) {
    if (selector.startsWith("!")) {
      negatives.push(selector.slice(1));
    } else {
      positives.push(selector);
    }
  }
  if (positives.length > 0 || negatives.length > 0) {
    return base.filter(
      (entry) =>
        (positives.length === 0 ||
          positives.some((selector) => selectorMatchesEntry(entry, selector))) &&
        !negatives.some((selector) => selectorMatchesEntry(entry, selector)),
    );
  }
  if (command.workspaceAll) {
    return base;
  }
  const directory = normalizeRelativeDirectory(command.directory ?? workingDirectory);
  let selected: ManifestEntry | undefined;
  for (const entry of entries) {
    const inScope =
      directory === entry.directory ||
      directory.startsWith(entry.directory === "" ? "" : `${entry.directory}/`);
    if (inScope && (!selected || entry.directory.length > selected.directory.length)) {
      selected = entry;
    }
  }
  return selected ? [selected] : root ? [root] : [];
}

function scriptChainRunsJest(
  scripts: ReadonlyMap<string, string>,
  scriptName: string | undefined,
  stack: Set<string> = new Set(),
  depth = 0,
): boolean {
  if (!scriptName || depth > 16 || stack.has(scriptName)) {
    return false;
  }
  const command = scripts.get(scriptName);
  if (!command) {
    return false;
  }
  stack.add(scriptName);
  try {
    for (const segment of shellCommandSegments(command)) {
      if (textRunsTool(segment, "jest")) {
        return true;
      }
      for (const { words } of shellInvocationsWithWorkingDirectory(segment)) {
        const parsed = parsePackageManagerCommand(words);
        if (parsed?.script && scriptChainRunsJest(scripts, parsed.script, stack, depth + 1)) {
          return true;
        }
      }
    }
    return false;
  } finally {
    stack.delete(scriptName);
  }
}

async function jobRunsJest(
  workflow: WorkflowDocument,
  job: WorkflowJob,
  context: RuleContext,
): Promise<boolean> {
  for (const step of job.steps) {
    const run = step.run ?? "";
    if (textRunsTool(run, "jest")) {
      return true;
    }
    const baseDirectory = workflowWorkingDirectory(workflow, job, step);
    for (const { words, workingDirectory } of shellInvocationsWithWorkingDirectory(run)) {
      const command = parsePackageManagerCommand(words);
      if (!command?.script) {
        continue;
      }
      const directory = combineWorkingDirectory(baseDirectory, workingDirectory);
      if (directory === undefined) {
        continue;
      }
      const entries = await loadManifestEntries(context);
      for (const entry of selectManifests(entries, command, directory)) {
        if (!entry.packageJson) {
          continue;
        }
        if (scriptChainRunsJest(packageScriptMap(entry.packageJson), command.script)) {
          return true;
        }
      }
    }
  }
  return false;
}

function typescriptMeetsJest30Minimum(context: RuleContext): boolean {
  const { major, minor } = context.repository.typescript;
  return major !== undefined && (major > 5 || (major === 5 && minor !== undefined && minor >= 4));
}

function jsdomMeetsJest30Compatibility(context: RuleContext): boolean {
  const { jsdomMajor, jsdomEnvironmentMajor } = context.repository.jest;
  return (
    (jsdomMajor !== undefined && jsdomMajor >= 26) ||
    (jsdomEnvironmentMajor !== undefined && jsdomEnvironmentMajor >= 30)
  );
}

export const preferJest30ForJest29Rule = {
  meta,
  async check(workflow: WorkflowDocument, context: RuleContext) {
    const { versionSpec, major, minor } = context.repository.jest;
    const { versionSpec: typescriptVersionSpec } = context.repository.typescript;
    const { jsdomVersionSpec, jsdomEnvironmentVersionSpec } = context.repository.jest;
    if (!versionSpec) {
      return [];
    }

    const fromJest29 =
      major === 29 &&
      typescriptMeetsJest30Minimum(context) &&
      jsdomMeetsJest30Compatibility(context);
    const fromJest30x =
      major === 30 &&
      minor !== undefined &&
      minor < 5 &&
      versionSpecIsBelow(versionSpec, [30, 5, 0]) === true;
    if (!fromJest29 && !fromJest30x) {
      return [];
    }

    const findings: Diagnostic[] = [];
    for (const job of workflow.jobs) {
      if (!(await jobRunsJest(workflow, job, context))) {
        continue;
      }
      findings.push(
        buildDiagnostic(workflow, meta, job.idNode ?? job.node, {
          message: fromJest29
            ? `Job "${job.id}" runs Jest while the repository is on Jest ${versionSpec}; TypeScript ${typescriptVersionSpec} and JSDOM compatibility evidence are already sufficient for a Jest 30.5 migration review.`
            : `Job "${job.id}" runs Jest on Jest ${versionSpec}, below the Jest 30.5 performance release.`,
          why: "Jest 30 is a high-value major for test performance because Jest's packages are bundled into fewer files, reducing module loading overhead, and Jest 30.5 is the notable 30.x performance release: warm module resolution cost drops to roughly a third, per-require overhead in jest-runtime is cut, jest-snapshot lazy-loads babel, semver and synckit so every test process loads about 200 fewer modules, and jest-haste-map stops spawning watchman on warm runs. For a Jest 29 upgrade, the official guide also sets the TypeScript floor at 5.4 and moves the jsdom environment to JSDOM 26.",
          suggestion:
            "Upgrade straight to at least 30.5.1. Run Oxlint `jest/no-alias-methods` first to rewrite removed matcher aliases, follow the Jest 30 upgrade guide for CLI, config, snapshot, and mock API changes, and avoid stopping at 30.5.0 (it had an ESM `#imports` subpath regression fixed in 30.5.1).",
          measurementHint:
            "Compare Jest wall-clock time, startup time, worker memory, and module-load-heavy test jobs before and after upgrading to Jest 30.5.1 or later.",
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}" and upgrade Jest from ${versionSpec} to at least 30.5.1 (not just 30.0). TypeScript is ${typescriptVersionSpec}; JSDOM evidence is ${jsdomVersionSpec ?? jsdomEnvironmentVersionSpec}. Before the upgrade, run or enable Oxlint \`jest/no-alias-methods\` to replace removed matcher aliases, then use https://jestjs.io/ja/docs/upgrading-to-jest30 for the migration checklist, and confirm the run is on 30.5.1 or later.`,
          score: fromJest29 ? 71 : 60,
        }),
      );
    }
    return findings;
  },
};
