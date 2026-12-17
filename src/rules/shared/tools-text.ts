import path from "node:path";
import { parseBootstrapInvocation } from "./command-patterns.ts";
import { shellInvocations } from "./shell-invocations.ts";

const lintToolMatchers = [
  ["eslint", /(?:^|\s)(?:npx\s+)?eslint(?:\s|$)|--eslint(?:\s|$)/i],
  ["prettier", /(?:^|\s)(?:npx\s+)?prettier(?:\s|$)|--prettier(?:\s|$)/i],
  ["oxlint", /(?:^|\s)(?:npx\s+)?oxlint(?:\s|$)/i],
  ["biome", /(?:^|\s)(?:npx\s+)?(?:biome|@biomejs\/biome)(?:\s|$)/i],
  ["markdownlint", /(?:^|\s)(?:npx\s+)?(?:markdownlint|markdownlint-cli2?)(?:\s|$)/i],
  ["actionlint", /(?:^|\s)(?:npx\s+)?actionlint(?:\s|$)|--actionlint(?:\s|$)/i],
  ["shellcheck", /(?:^|\s)(?:npx\s+)?shellcheck(?:\s|$)|--shellcheck(?:\s|$)/i],
  ["yamllint", /(?:^|\s)(?:npx\s+)?yamllint(?:\s|$)|--yamllint(?:\s|$)/i],
] as const;

const buildToolMatchers = [
  ["npm-build", /\bnpm\s+run\s+build\b/i],
  ["pnpm-build", /\bpnpm\s+build\b|\bpnpm\s+run\s+build\b/i],
  ["yarn-build", /\byarn\s+build\b/i],
  ["bun-build", /\bbun\s+run\s+build\b/i],
  ["tsc", /\btsc(?:\s|$)/i],
  ["vite-build", /\bvite\s+build\b/i],
  ["next-build", /\bnext\s+build\b/i],
  ["turbo-build", /\bturbo\s+run\s+build\b/i],
  ["nx-build", /\bnx\s+(?:run-many\s+)?build\b|\bnx\s+affected\b.*\bbuild\b/i],
  ["webpack", /\bwebpack\b/i],
  ["rollup", /\brollup\b/i],
  ["esbuild", /\besbuild\b/i],
  ["maven-package", /^(?:mvn|\.\/mvnw)\b.*\b(?:package|install)\b/i],
  ["gradle-build", /^(?:gradle|\.\/gradlew)\b.*\b(?:build|assemble)\b/i],
  ["dotnet-build", /\bdotnet\s+build\b/i],
  ["go-build", /\bgo\s+build\b/i],
  ["cargo-build", /\bcargo\s+build\b/i],
] as const;

const pythonToolMatchers = [
  ["black", /(?:^|\s)(?:(?:python|python3)\s+-m\s+)?black(?:\s|$)/i],
  ["isort", /(?:^|\s)(?:(?:python|python3)\s+-m\s+)?isort(?:\s|$)/i],
  ["ruff", /(?:^|\s)(?:(?:python|python3)\s+-m\s+)?ruff(?:\s|$)/i],
] as const;

const scaffoldToolPattern = /^create-/i;

const npxEligibleTools = new Set<string>([
  ...lintToolMatchers.map(([tool]) => tool),
  "cspell",
  "stylelint",
]);

const installFamilyPriority = [
  "npm",
  "pnpm",
  "yarn",
  "bun",
  "pip",
  "pipenv",
  "poetry",
  "uv",
  "go",
  "maven",
  "gradle",
  "sbt",
  "bundler",
  "nuget",
] as const;
const installExecutables: ReadonlyMap<string, DependencyFamily> = new Map([
  ["npm", "npm"],
  ["pnpm", "pnpm"],
  ["yarn", "yarn"],
  ["bun", "bun"],
  ["pip", "pip"],
  ["pipenv", "pipenv"],
  ["poetry", "poetry"],
  ["uv", "uv"],
  ["go", "go"],
  ["mvn", "maven"],
  ["mvnw", "maven"],
  ["gradle", "gradle"],
  ["gradlew", "gradle"],
  ["sbt", "sbt"],
  ["bundle", "bundler"],
  ["dotnet", "nuget"],
  ["nuget", "nuget"],
]);
const installValueOptions = new Set([
  "--prefix",
  "--dir",
  "--cwd",
  "--directory",
  "-C",
  "--filter",
  "--workspace",
  "-w",
  "--cache",
  "--cache-dir",
  "--cache-folder",
  "--index-url",
  "--extra-index-url",
  "--trusted-host",
  "--proxy",
  "--timeout",
  "--path",
  "-r",
  "--requirement",
]);

export type DependencyFamily =
  | "npm"
  | "pnpm"
  | "yarn"
  | "bun"
  | "pip"
  | "pipenv"
  | "poetry"
  | "uv"
  | "go"
  | "maven"
  | "gradle"
  | "sbt"
  | "bundler"
  | "nuget";

export type SetupActionKind = "node" | "python" | "go" | "java" | "ruby" | "dotnet" | "bun";

export const KNOWN_INSTALLER_ACTIONS: [DependencyFamily, readonly string[]][] = [
  ["npm", ["e18e/action-dependency-diff@"]],
];

export function usesLanguageInstall(stepText: string): boolean {
  const family = detectInstallCommandFromText(stepText);
  return (
    family !== undefined &&
    ["npm", "pnpm", "yarn", "bun", "pip", "poetry", "uv", "go"].includes(family)
  );
}

export function detectInstallCommandFromText(run: string): string | undefined {
  return detectInstall(run, false);
}

/** Like detectInstallCommandFromText, but ignores global tool installs. */
export function detectProjectInstallCommandFromText(run: string): string | undefined {
  return detectInstall(run, true);
}

function detectInstall(run: string, ignoreGlobal: boolean): string | undefined {
  const commands = shellInvocations(run, false);
  const families = new Set<DependencyFamily>();
  for (const tokens of commands) {
    const family = installFamilyForCommand(tokens, ignoreGlobal);
    if (family) {
      families.add(family);
    }
  }
  return installFamilyPriority.find((family) => families.has(family));
}

function installFamilyForCommand(
  tokens: string[],
  ignoreGlobal: boolean,
): DependencyFamily | undefined {
  let index = tokens[0] === "env" ? 1 : 0;
  while (/^[A-Za-z_]\w*=/.test(tokens[index] ?? "")) {
    index++;
  }
  if (tokens[index] === "sudo" || tokens[index] === "corepack") {
    index++;
  }
  let executable = path.posix.basename(tokens[index++] ?? "").toLowerCase();
  if (/^python(?:[23](?:\.\d+)*)?$/.test(executable)) {
    while (/^-(?:I|u|s|S|E|B)$/.test(tokens[index] ?? "")) {
      index++;
    }
    if (tokens[index] !== "-m" || tokens[index + 1] !== "pip") {
      return undefined;
    }
    executable = "pip";
    index += 2;
  }
  const family = /^pip[23](?:\.\d+)*$/.test(executable)
    ? "pip"
    : installExecutables.get(executable);
  if (!family) {
    return undefined;
  }
  const args = tokens.slice(index);
  const flags: string[] = [];
  for (let i = 0; i < args.length && args[i] !== "--"; i++) {
    if (installValueOptions.has(args[i]!)) {
      i++;
    } else if (args[i]?.startsWith("-")) {
      flags.push(args[i]!);
    }
  }
  if (flags.some((flag) => ["--help", "-h", "--version"].includes(flag))) {
    return undefined;
  }
  if (["maven", "gradle", "sbt"].includes(family)) {
    return family;
  }
  let actionIndex = 0;
  while (args[actionIndex]?.startsWith("-") && args[actionIndex] !== "--") {
    actionIndex += installValueOptions.has(args[actionIndex]!) ? 2 : 1;
  }
  if (args[actionIndex] === "--") {
    actionIndex++;
  }
  const action = args[actionIndex];
  if (family === "go") {
    return action === "mod" && args[actionIndex + 1] === "download" ? family : undefined;
  }
  if (family === "nuget") {
    const restores = new Set(["restore", "build", "test", "publish", "run", "pack"]);
    if (!restores.has(action ?? "")) {
      return undefined;
    }
    if (flags.some((flag) => flag === "--no-restore" || flag.startsWith("--no-restore="))) {
      return undefined;
    }
    return family;
  }
  if (family === "uv") {
    return action === "sync" || (action === "pip" && args[actionIndex + 1] === "install")
      ? family
      : undefined;
  }
  if (action !== "install" && !(family === "npm" && action === "ci")) {
    return undefined;
  }
  const lockOnlyFlag =
    family === "npm" ? "--package-lock-only" : family === "bun" ? "--lockfile-only" : undefined;
  if (lockOnlyFlag) {
    let lockOnly = false;
    for (const flag of flags) {
      if (flag === lockOnlyFlag || flag === `${lockOnlyFlag}=true`) {
        lockOnly = true;
      } else if (flag === `${lockOnlyFlag}=false` || flag === `--no-${lockOnlyFlag.slice(2)}`) {
        lockOnly = false;
      }
    }
    if (lockOnly) {
      return undefined;
    }
  }
  if (ignoreGlobal && ["npm", "pnpm", "yarn", "bun"].includes(family) && installsGlobally(flags)) {
    // A global tool install does not populate the project's dependency cache.
    return undefined;
  }
  return family;
}

/** Mirrors npm's last-flag-wins handling of `-g` / `--global` / `--no-global`. */
function installsGlobally(flags: readonly string[]): boolean {
  let global = false;
  for (const flag of flags) {
    if (flag === "-g" || flag === "--global" || flag === "--global=true") {
      global = true;
    } else if (flag === "--global=false" || flag === "--no-global") {
      global = false;
    }
  }
  return global;
}

export function detectLintToolFromText(_stepName: string, run: string): string | undefined {
  const commands = shellInvocations(run);

  for (const [tool, matcher] of lintToolMatchers) {
    if (commands.some(([command]) => matcher.exec(command ?? "")?.index === 0)) {
      return tool;
    }
  }

  return undefined;
}

export function detectBuildToolFromText(_stepName: string, run: string): string | undefined {
  const commands = [...shellInvocations(run, false), ...shellInvocations(run)];

  for (const [tool, matcher] of buildToolMatchers) {
    if (commands.some((words) => matcher.exec(words.join(" "))?.index === 0)) {
      return tool;
    }
  }

  return undefined;
}

export function detectPythonToolFromText(_stepName: string, run: string): string | undefined {
  const commands = shellInvocations(run);

  for (const [tool, matcher] of pythonToolMatchers) {
    if (commands.some(([command]) => matcher.exec(command ?? "")?.index === 0)) {
      return tool;
    }
  }

  return undefined;
}

export function detectRedundantBootstrapToolFromText(run: string): string | undefined {
  const tool = parseBootstrapInvocation(run)?.tool;
  if (!tool || scaffoldToolPattern.test(tool)) {
    return undefined;
  }
  return npxEligibleTools.has(tool) ? tool : undefined;
}
