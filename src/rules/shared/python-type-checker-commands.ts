import path from "node:path";
import { shellInvocations } from "./shell-invocations.ts";
import { invocationOptions } from "./tool-command-evidence.ts";

export const alternativePythonTypeCheckers = [
  "ty",
  "pyright",
  "pyrefly",
  "zuban",
  "basedpyright",
] as const;

const runnerFlags = new Set(["--frozen", "--locked", "--no-sync", "--offline"]);
const mypyValueOptions = [
  "--config-file",
  "--python-executable",
  "--python-version",
  "--platform",
  "--cache-dir",
  "--exclude",
  "--module",
  "-m",
  "--package",
  "-p",
  "--follow-imports",
  "--custom-typeshed-dir",
  "--junit-xml",
  "--html-report",
  "--txt-report",
  "--num-workers",
  "-n",
];

/** Bounded runner support; unknown runner options do not establish execution. */
export function pythonTypeCheckerInvocations(text: string): string[][] {
  return shellInvocations(text, false).flatMap((raw) => {
    let words = raw;
    if (["uv", "poetry", "pipenv"].includes(words[0] ?? "") && words[1] === "run") {
      const runner = words[0];
      words = words.slice(2);
      while (runner === "uv" && runnerFlags.has(words[0] ?? "")) {
        words = words.slice(1);
      }
      if (words[0] === "--") {
        words = words.slice(1);
      }
    }
    if (/^(?:.*\/)?python(?:3(?:\.\d+)?)?$/.test(words[0] ?? "") && words[1] === "-m") {
      words = words.slice(2);
    }
    const tool = words[0] ?? "";
    if (/[$`]/.test(tool) || tool.includes("__shell_substitution__")) {
      return [];
    }
    const name = path.posix.basename(tool);
    if (name !== "mypy" && !alternativePythonTypeCheckers.some((checker) => checker === name)) {
      return [];
    }
    return [[name, ...words.slice(1)]];
  });
}

export function mypyCheckConfig(words: string[]): { config?: string } | undefined {
  const options = invocationOptions(words, mypyValueOptions);
  if (options.some(({ name }) => ["--help", "-h", "--version", "-V"].includes(name))) {
    return undefined;
  }
  const configs = options.filter(({ name }) => name === "--config-file");
  const config = configs.at(-1);
  if (config && (!config.value || /[$`]|__shell_substitution__/.test(config.value))) {
    return undefined;
  }
  return config ? { config: config.value } : {};
}
