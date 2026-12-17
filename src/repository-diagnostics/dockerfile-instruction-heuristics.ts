import { shellInvocations } from "../rules/shared/shell-invocations.ts";
import { cargoCommandWords } from "../rules/shared/cargo-command.ts";

const commentStripPattern = /\s+#.*$/;
const heredocHeaderPattern = /<<-?\s*['"]?[A-Za-z_][\w-]*/;
const displayCommands = new Set([
  "echo",
  "printf",
  "/bin/echo",
  "/usr/bin/echo",
  "/bin/printf",
  "/usr/bin/printf",
]);
const globalFlagPattern = /^(?:-g|--global)$/;
const frozenLockfilePattern = /^--frozen-lockfile$/;
const immutableOrFrozenPattern = /^--(?:immutable|frozen-lockfile)$/;
const frozenOrLockedPattern = /^--(?:frozen|locked)$/;
const noInstallPattern = /^--no-install-(?:project|workspace|package)$/;
const onlyDevGroupPattern = /^--only-(?:dev|group)$/;
const lockedPattern = /^--locked$/;
const pathFlagPattern = /^--path(?:=|\s|$)/;

function stripDockerfileComment(text: string): string {
  return text.replace(commentStripPattern, "").trim();
}

/** Shell invocations from the RUN header; heredoc bodies and echo are ignored. */
function runInvocations(instruction: string): string[][] {
  const normalized = stripDockerfileComment(instruction);
  const heredoc = heredocHeaderPattern.exec(normalized);
  const header = heredoc ? normalized.slice(0, heredoc.index) : normalized;
  const run = /^run\b\s*/i.exec(header);
  if (!run) {
    return [];
  }
  return shellInvocations(header.slice(run[0].length), false).filter(
    ([tool]) => !displayCommands.has(tool ?? ""),
  );
}

/** Cache mounts apply to the whole RUN, not just the command carrying the flag. */
function runHasCacheMount(instruction: string): boolean {
  const normalized = stripDockerfileComment(instruction);
  const heredoc = heredocHeaderPattern.exec(normalized);
  const header = heredoc ? normalized.slice(0, heredoc.index) : normalized;
  return /(?:^|\s)--mount[= ][^\s]*type=cache\b/.test(header);
}

function hasFlag(words: readonly string[], pattern: RegExp): boolean {
  return words.some((word) => pattern.test(word) || pattern.test(word.split("=")[0] ?? ""));
}

function isGlobal(words: readonly string[]): boolean {
  return words.some((word) => globalFlagPattern.test(word));
}

function toolMatches(tool: string | undefined, pattern: RegExp): boolean {
  return pattern.test(tool ?? "");
}

export function instructionLooksNpmInstallInsteadOfCi(instruction: string): boolean {
  return runInvocations(instruction).some(
    (words) =>
      words[0] === "npm" &&
      ["install", "i", "add", "-i"].includes(words[1] ?? "") &&
      !isGlobal(words),
  );
}

export function instructionLooksPnpmInstallWithoutFrozenLockfile(instruction: string): boolean {
  return runInvocations(instruction).some(
    (words) =>
      words[0] === "pnpm" &&
      ["install", "i"].includes(words[1] ?? "") &&
      !words.some((word) => frozenLockfilePattern.test(word)),
  );
}

export function instructionLooksYarnInstallWithoutImmutableLockfile(instruction: string): boolean {
  return runInvocations(instruction).some((words) => {
    if (words.length === 1 && words[0] === "yarn") {
      return true;
    }
    if (words[0] !== "yarn" || !["install", "add"].includes(words[1] ?? "")) {
      return false;
    }
    if (words.some((word) => immutableOrFrozenPattern.test(word))) {
      return false;
    }
    return !["global", "-g", "--global"].some((flag) => words.includes(flag));
  });
}

export function instructionLooksBunInstallWithoutFrozenLockfile(instruction: string): boolean {
  return runInvocations(instruction).some(
    (words) =>
      words[0] === "bun" &&
      ["install", "i", "add"].includes(words[1] ?? "") &&
      !isGlobal(words) &&
      !words.some((word) => frozenLockfilePattern.test(word)),
  );
}

export function instructionLooksUvProjectSyncWithoutFrozenLockfile(instruction: string): boolean {
  return runInvocations(instruction).some(
    (words) =>
      words[0] === "uv" &&
      words[1] === "sync" &&
      !hasFlag(words, frozenOrLockedPattern) &&
      !hasFlag(words, noInstallPattern) &&
      !hasFlag(words, onlyDevGroupPattern),
  );
}

export function instructionLooksCargoInstallWithoutLocked(instruction: string): boolean {
  return runInvocations(instruction).some((words) => {
    const command = cargoCommandWords(words);
    if (command?.[0] !== "install") {
      return false;
    }
    // `cargo install --list` and help only inspect the local toolchain.
    if (command.some((word) => ["--list", "--help", "-h"].includes(word))) {
      return false;
    }
    return !hasFlag(words, lockedPattern) && !words.some((word) => pathFlagPattern.test(word));
  });
}

export function instructionLooksCargoBuildReleaseWithoutCacheMount(instruction: string): boolean {
  return (
    !runHasCacheMount(instruction) &&
    runInvocations(instruction).some(
      (words) => words[0] === "cargo" && words[1] === "build" && words.includes("--release"),
    )
  );
}

export function instructionLooksGoModDownloadWithoutCacheMount(instruction: string): boolean {
  return (
    !runHasCacheMount(instruction) &&
    runInvocations(instruction).some(
      (words) => words[0] === "go" && words[1] === "mod" && words[2] === "download",
    )
  );
}

export function instructionLooksGoBuildWithoutCacheMount(instruction: string): boolean {
  return (
    !runHasCacheMount(instruction) &&
    runInvocations(instruction).some((words) => words[0] === "go" && words[1] === "build")
  );
}

export function instructionLooksMavenGoOfflineWithoutCacheMount(instruction: string): boolean {
  return (
    !runHasCacheMount(instruction) &&
    runInvocations(instruction).some(
      (words) =>
        toolMatches(words[0], /^(?:mvn|mvnw|[.][/\\]mvnw)$/i) &&
        words.some((word) => word === "dependency:go-offline"),
    )
  );
}

export function instructionLooksMavenBuildWithoutCacheMount(instruction: string): boolean {
  return (
    !runHasCacheMount(instruction) &&
    runInvocations(instruction).some(
      (words) =>
        toolMatches(words[0], /^(?:mvn|mvnw|[.][/\\]mvnw)$/i) &&
        words.some((word) => ["package", "install", "verify"].includes(word)),
    )
  );
}

export function instructionLooksGradleDependenciesWithoutCacheMount(instruction: string): boolean {
  return (
    !runHasCacheMount(instruction) &&
    runInvocations(instruction).some(
      (words) =>
        toolMatches(words[0], /^(?:gradle|gradlew|[.][/\\]gradlew)$/i) &&
        words.includes("dependencies"),
    )
  );
}

export function instructionLooksGradleBuildWithoutCacheMount(instruction: string): boolean {
  return (
    !runHasCacheMount(instruction) &&
    runInvocations(instruction).some(
      (words) =>
        toolMatches(words[0], /^(?:gradle|gradlew|[.][/\\]gradlew)$/i) &&
        words.some((word) => ["build", "assemble", "bootJar", "shadowJar"].includes(word)),
    )
  );
}

export function instructionLooksBundleInstallWithoutCacheMount(instruction: string): boolean {
  return (
    !runHasCacheMount(instruction) &&
    runInvocations(instruction).some((words) => words[0] === "bundle" && words[1] === "install")
  );
}
