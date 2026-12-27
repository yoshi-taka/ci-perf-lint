import { shellCommands, shellCommandSegments } from "./command-patterns.ts";
import { shellExecutionTexts } from "./shell-execution-text.ts";
import { shellFileRedirectionTargets } from "./repository-command-evidence.ts";

function isGithubEnvironmentTarget(target: string): boolean {
  let value = target.trim();
  if (value.startsWith('"') && value.endsWith('"')) {
    value = value.slice(1, -1);
  }
  return (
    value === "$GITHUB_ENV" ||
    value === "${GITHUB_ENV}" ||
    /^\$env:GITHUB_ENV$/i.test(value) ||
    /^%GITHUB_ENV%$/i.test(value)
  );
}

function writesGithubEnvironment(text: string): boolean {
  let quote = "";
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if (char === "\\" && quote !== "'") {
      index++;
      continue;
    }
    if (quote) {
      if (char === quote) {
        quote = "";
      }
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (char !== ">") {
      continue;
    }
    let start = index;
    while (start > 0 && /\d/.test(text[start - 1]!)) {
      start--;
    }
    const descriptor = text.slice(start, index);
    if (descriptor && (start === 0 || /\s/.test(text[start - 1]!)) && descriptor !== "1") {
      while (text[index + 1] === ">") {
        index++;
      }
      continue;
    }
    while (text[index + 1] === ">") {
      index++;
    }
    const target = text.slice(index + 1).trimStart();
    const targetMatch = /^(?:"([^"]*)"|([^\s;&|<>()]+))/.exec(target);
    const targetValue = targetMatch?.[1] ?? targetMatch?.[2];
    if (targetValue !== undefined && isGithubEnvironmentTarget(targetValue)) {
      return true;
    }
  }
  return false;
}

function githubEnvironmentRedirect(words: string[]): number {
  const redirect = words.findIndex((word) => word === ">");
  if (redirect < 0) {
    return -1;
  }
  let targetIndex = redirect + 1;
  if (words[targetIndex] === ">") {
    targetIndex++;
  }
  return ["$GITHUB_ENV", "${GITHUB_ENV}"].includes(words[targetIndex] ?? "") ? redirect : -1;
}

function echoLines(words: string[]): string[] {
  let index = 0;
  let interpretEscapes = false;
  while (words[index] && /^-[neE]+$/.test(words[index]!)) {
    interpretEscapes = words[index]!.includes("e");
    index++;
  }
  return words
    .slice(index)
    .flatMap((word) => (interpretEscapes ? word.replace(/\\n/g, "\n") : word).split(/\r?\n/));
}

function printfLines(words: string[]): string[] {
  const format = words[0];
  if (format === undefined) {
    return [];
  }
  let argument = 0;
  const expanded = format.replace(
    /%(%|[-+ #0']*(?:\d+|\*)?(?:\.(?:\d+|\*))?[hlLjzt]*[diouxXfFeEgGaAcspn])/g,
    (_match, spec: string) => {
      if (spec === "%") {
        return "%";
      }
      const value = words[1 + argument++];
      return value ?? "N";
    },
  );
  return expanded.replace(/\\n/g, "\n").replace(/\\r/g, "\r").replace(/\\t/g, "\t").split(/\r?\n/);
}

function rawGithubEnvironmentAssignments(segment: string): Record<string, string> {
  if (!writesGithubEnvironment(segment)) {
    return {};
  }
  const words = shellCommands(segment)[0] ?? [];
  let index = 0;
  while (["then", "do", "else", "elif", "!", "{"].includes(words[index] ?? "")) {
    index++;
  }
  const tool = words[index++];
  if (tool !== "echo" && tool !== "printf") {
    return {};
  }
  const redirect = githubEnvironmentRedirect(words.slice(index));
  if (redirect < 0) {
    return {};
  }
  const content = words.slice(index, index + redirect);
  const lines = tool === "echo" ? echoLines(content) : printfLines(content);
  const values: Record<string, string> = {};
  for (const line of lines) {
    const match = /^([A-Za-z_]\w*)=(.*)$/.exec(line);
    if (match) {
      values[match[1]!] = match[2]!;
    }
  }
  return values;
}

/**
 * Direct echo/printf writes to GITHUB_ENV, retaining unexpanded shell text.
 * Arithmetic, command substitution and variable references stay visible as
 * dynamic values; commented or quoted examples and other commands do not write.
 */
export function githubEnvironmentRawValues(text: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const segment of shellCommandSegments(text)) {
    if (!writesGithubEnvironment(segment)) {
      continue;
    }
    Object.assign(values, rawGithubEnvironmentAssignments(segment));
  }
  return values;
}

/** Assignments and actual GITHUB_ENV writes, not version names printed in a log. */
export function declaredShellEnvironmentNames(text: string): Set<string> {
  const names = new Set<string>();
  for (const source of shellExecutionTexts(text)) {
    for (const segment of shellCommandSegments(source)) {
      const words = shellCommands(segment)[0] ?? [];
      let index = ["export", "env", "readonly"].includes(words[0] ?? "") ? 1 : 0;
      for (; index < words.length; index++) {
        const match = /^([A-Za-z_]\w*)=/.exec(words[index]!);
        if (!match) {
          break;
        }
        names.add(match[1]!);
      }
      if (!["echo", "printf"].includes(words[0] ?? "")) {
        continue;
      }
      if (!writesGithubEnvironment(segment)) {
        continue;
      }
      const redirect = words.findIndex((word) => word === ">");
      if (redirect < 0) {
        continue;
      }
      let targetIndex = redirect + 1;
      if (words[targetIndex] === ">") {
        targetIndex++;
      }
      if (!["$GITHUB_ENV", "${GITHUB_ENV}"].includes(words[targetIndex] ?? "")) {
        continue;
      }
      for (const word of words.slice(1, redirect)) {
        for (const line of word.split(/\r?\n/)) {
          const match = /^([A-Za-z_]\w*)=/.exec(line);
          if (match) {
            names.add(match[1]!);
          }
        }
      }
    }
  }
  return names;
}

/** Literal assignment values only; printf substitutions and expansions remain unresolved. */
export function declaredShellEnvironmentValues(text: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const source of shellExecutionTexts(text)) {
    for (const segment of shellCommandSegments(source)) {
      const names = declaredShellEnvironmentNames(segment);
      const words = shellCommands(segment)[0] ?? [];
      let index = ["export", "env", "readonly"].includes(words[0] ?? "") ? 1 : 0;
      const assignments: string[] = [];
      while (/^[A-Za-z_]\w*=/.test(words[index] ?? "")) {
        assignments.push(words[index++]!);
      }
      if (["echo", "printf"].includes(words[0] ?? "") && writesGithubEnvironment(segment)) {
        const redirect = words.findIndex((word) => word === ">");
        if (redirect >= 0) {
          assignments.push(...words.slice(1, redirect).flatMap((word) => word.split(/\r?\n/)));
        }
      }
      for (const word of assignments) {
        const match = /^([A-Za-z_]\w*)=(.*)$/.exec(word);
        if (match && names.has(match[1]!) && !/[$`%]|__shell_substitution__/.test(match[2]!)) {
          values[match[1]!] = match[2]!;
        }
      }
    }
  }
  return values;
}

export function githubEnvironmentValues(text: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const segment of shellExecutionTexts(text).flatMap(shellCommandSegments)) {
    if (
      shellFileRedirectionTargets(segment).some((target) =>
        ["$GITHUB_ENV", "${GITHUB_ENV}", '"$GITHUB_ENV"', '"${GITHUB_ENV}"'].includes(target),
      )
    ) {
      Object.assign(values, declaredShellEnvironmentValues(segment));
    }
  }
  return values;
}

/** Join PowerShell/backslash line continuations outside single quotes. */
function joinShellLineContinuations(text: string): string {
  let output = "";
  let quote = "";
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if (char === "\\" && quote !== "'" && text[index + 1] === "\n") {
      output += " ";
      index++;
      continue;
    }
    if (char === "\\" && quote !== "'" && text[index + 1] === "\r" && text[index + 2] === "\n") {
      output += " ";
      index += 2;
      continue;
    }
    if (char === "`" && quote !== "'") {
      if (text[index + 1] === "\n") {
        output += " ";
        index++;
        continue;
      }
      if (text[index + 1] === "\r" && text[index + 2] === "\n") {
        output += " ";
        index += 2;
        continue;
      }
    }
    output += char;
    if (quote) {
      if (char === quote && text[index - 1] !== "\\") {
        quote = "";
      }
    } else if (char === "'" || char === '"') {
      quote = char;
    }
  }
  return output;
}

function shellPipelineStatements(text: string): string[][] {
  const pipelines: string[][] = [];
  let segment = "";
  let pipeline: string[] = [];
  let quote = "";
  const flushSegment = () => {
    pipeline.push(segment);
    segment = "";
  };
  const flushPipeline = () => {
    flushSegment();
    const kept = pipeline.filter((part) => part.trim().length > 0);
    if (kept.length > 0) {
      pipelines.push(kept);
    }
    pipeline = [];
  };
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if (char === "\\" && quote !== "'") {
      segment += char + (text[index + 1] ?? "");
      index++;
      continue;
    }
    if (quote) {
      segment += char;
      if (char === quote) {
        quote = "";
      }
      continue;
    }
    if (char === "'" || char === '"' || char === "`") {
      quote = char;
      segment += char;
      continue;
    }
    if (char === "#" && (segment === "" || /\s$/.test(segment))) {
      while (index + 1 < text.length && text[index + 1] !== "\n") {
        index++;
      }
      continue;
    }
    if (char === "|") {
      if (text[index + 1] === "|") {
        flushPipeline();
        index++;
      } else {
        flushSegment();
      }
      continue;
    }
    if (char === "&") {
      flushPipeline();
      if (text[index + 1] === "&") {
        index++;
      }
      continue;
    }
    if (char === "\n" || char === ";") {
      flushPipeline();
      continue;
    }
    segment += char;
  }
  flushPipeline();
  return pipelines;
}

const githubEnvironmentWriters = new Set([
  "echo",
  "printf",
  "/bin/echo",
  "/usr/bin/echo",
  "/bin/printf",
  "/usr/bin/printf",
  "write-output",
]);

function collectAssignmentWords(words: string[], declarations: Map<string, string>): void {
  for (const word of words) {
    for (const line of word.split(/\r?\n/)) {
      const match = /^([A-Za-z_]\w*)=(.*)$/.exec(line);
      if (match) {
        declarations.set(match[1]!, match[2]!);
      }
    }
  }
}

function collectWriterDeclarations(words: string[], declarations: Map<string, string>): boolean {
  if (words.length === 0) {
    return false;
  }
  if (githubEnvironmentWriters.has(words[0]!.toLowerCase())) {
    collectAssignmentWords(words.slice(1), declarations);
    return true;
  }
  // PowerShell emits a bare string expression to the redirection target.
  if (words.every((word) => /^[A-Za-z_]\w*=/.test(word))) {
    collectAssignmentWords(words, declarations);
    return true;
  }
  return false;
}

const powerShellFileWriters = new Set(["out-file", "add-content", "set-content", "tee-object"]);

function collectPowerShellFileWriterDeclarations(
  words: string[],
  previousWords: string[],
  declarations: Map<string, string>,
): boolean {
  if (!powerShellFileWriters.has(words[0]?.toLowerCase() ?? "")) {
    return false;
  }
  let targetsGithubEnvironment = false;
  const values: string[] = [];
  for (let index = 1; index < words.length; index++) {
    const word = words[index]!;
    const lower = word.toLowerCase();
    if (["-filepath", "-path", "-literalpath"].includes(lower)) {
      const value = words[++index];
      if (value !== undefined && isGithubEnvironmentTarget(value)) {
        targetsGithubEnvironment = true;
      }
    } else if (["-value", "-inputobject"].includes(lower)) {
      index++;
      while (index < words.length && !words[index]!.startsWith("-")) {
        values.push(words[index]!);
        index++;
      }
      index--;
    }
  }
  if (!targetsGithubEnvironment) {
    return false;
  }
  if (values.length > 0) {
    collectWriterDeclarations(["echo", ...values], declarations);
  } else {
    collectWriterDeclarations(previousWords, declarations);
  }
  return true;
}

/** Actual persisted GITHUB_ENV writes (bash, cmd, PowerShell, or PowerShell file cmdlets). */
export function githubEnvironmentDeclarations(text: string): Map<string, string> {
  const declarations = new Map<string, string>();
  for (const source of shellExecutionTexts(joinShellLineContinuations(text))) {
    for (const pipeline of shellPipelineStatements(source)) {
      const segmentWords = pipeline.map((segment) => shellCommands(segment)[0] ?? []);
      for (let index = 0; index < pipeline.length; index++) {
        const segment = pipeline[index]!;
        const words = segmentWords[index]!;
        if (words.length === 0) {
          continue;
        }
        if (writesGithubEnvironment(segment)) {
          const redirect = words.findIndex((word) => word === ">" || word.startsWith(">"));
          let before = redirect < 0 ? [] : words.slice(0, redirect);
          if (/^\d$/.test(before.at(-1) ?? "")) {
            before = before.slice(0, -1);
          }
          collectWriterDeclarations(before, declarations);
          continue;
        }
        collectPowerShellFileWriterDeclarations(words, segmentWords[index - 1] ?? [], declarations);
      }
    }
  }
  return declarations;
}
