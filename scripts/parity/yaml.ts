import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";

const [typescriptRoot, bloodExe, filter] = Bun.argv.slice(2);
if (!typescriptRoot || !bloodExe || !isAbsolute(typescriptRoot) || !isAbsolute(bloodExe)) {
  console.error(
    "Usage: bun scripts/parity/yaml.ts <absolute TS root> <absolute Blood executable> [case regex]",
  );
  process.exit(2);
}

const { runCli } = await import(join(typescriptRoot, "src/main.ts"));
const job = "{runs-on: ubuntu-latest, steps: [{run: npm install}]}";
const workflow = `on: push\njobs: {ci: ${job}}\n`;
const cases = new Map<string, string>([["baseline/plain", workflow]]);
const add = (category: string, name: string, source: string) => cases.set(`${category}/${name}`, source);

for (const [index, value] of [
  "",
  "~",
  "null",
  "false",
  "TRUE",
  "off",
  "yes",
  "0",
  "+0",
  "-0",
  "012",
  "0o12",
  "0x12",
  "0b101",
  "1_000",
  "1:23",
  "8.0",
  "1e3",
  ".inf",
  ".nan",
  "2025-12-15",
  "999999999999999999999",
  "''",
  "'true'",
  '"0x12"',
  "!!str false",
  "!!int '12'",
  "!!float 12",
  "!!bool false",
].entries()) {
  for (const version of ["core", "1.1"]) {
    const header = version === "core" ? "" : "%YAML 1.1\n---\n";
    add("scalar", `key-${version}-${index}`, `${header}'on': push\njobs:\n  ? ${value}\n  : ${job}\n`);
    add(
      "scalar",
      `timeout-${version}-${index}`,
      `${header}'on': push\njobs:\n  ci:\n    timeout-minutes: ${value}\n    runs-on: ubuntu-latest\n    steps: [{run: npm install}]\n`,
    );
  }
}

for (const tag of [
  "!",
  "!custom",
  "!!str",
  "!!int",
  "!!bool",
  "!!float",
  "!!null",
  "!!timestamp",
  "!!binary",
  "!!map",
  "!!seq",
  "!<tag:yaml.org,2002:str>",
  "!<tag:example.test,2026:x>",
  "!test!thing",
]) {
  add(
    "tag",
    `${tag}-scalar`,
    `on: push\njobs:\n  ci:\n    runs-on: ubuntu-latest\n    steps: [{run: ${tag} npm install}]\n`,
  );
  add("tag", `${tag}-map`, `on: push\njobs: ${tag} {ci: ${job}}\n`);
}
add("tag", "directive-string", "%TAG !t! tag:yaml.org,2002:\n---\n" + workflow.replace("on:", "!t!str on:"));

const references = {
  scalar: `command: &cmd npm install\non: push\njobs: {ci: {runs-on: ubuntu-latest, steps: [{run: *cmd}]}}\n`,
  key: `id: &id ci\non: push\njobs:\n  ? *id\n  : ${job}\n`,
  duplicateKey: `id: &id ci\non: push\njobs:\n  ci: ${job}\n  ? *id\n  : {runs-on: ubuntu-latest, steps: [{run: echo ok}]}\n`,
  job: `job: &job ${job}\non: push\njobs: {ci: *job}\n`,
  step: `step: &step {run: npm install}\non: push\njobs: {ci: {runs-on: ubuntu-latest, steps: [*step]}}\n`,
  redefined: `one: &cmd echo ok\ntwo: &cmd npm install\non: push\njobs: {ci: {runs-on: ubuntu-latest, steps: [{run: *cmd}]}}\n`,
  forward: `before: *later\nafter: &later true\n${workflow}`,
  undefined: `extra: *missing\n${workflow}`,
  cyclic: `extra: &extra [*extra]\n${workflow}`,
  unicode: `unused: &café npm install\non: push\njobs: {ci: {runs-on: ubuntu-latest, steps: [{run: *café}]}}\n`,
};
for (const [name, source] of Object.entries(references)) add("anchor", name, source);

for (const [name, merge] of Object.entries({
  direct: "<<: *a",
  sequence: "<<: [*a, *b]",
  inline: "<<: {run: npm install}",
  quoted: "'<<': *a",
  stringTag: "!!str <<: *a",
  mergeTag: "!!merge merge: *a",
  firstWins: "<<: [*b, *a]",
  overrideBefore: "run: echo ok, <<: *a",
  overrideAfter: "<<: *a, run: echo ok",
  duplicate: "<<: *b, <<: *a",
  empty: "<<: []",
  invalid: "<<: npm install",
  mixed: "<<: [*a, false]",
  cycle: "<<: &cycle {<<: *cycle}",
})) {
  add(
    "merge",
    name,
    `a: &a {run: npm install}\nb: &b {run: echo ok}\non: push\njobs: {ci: {runs-on: ubuntu-latest, steps: [{${merge}}]}}\n`,
  );
}

for (const [name, command] of Object.entries({
  plain: "npm install",
  plainFolded: "npm\n        install",
  singleQuoted: "'npm\n        install'",
  doubleQuoted: '"npm\\\n         install"',
  doubleQuotedEscapes: '"npm\\x20inst\\u0061ll"',
  folded: ">\n        npm\n        install",
  foldedStrip: ">-\n        npm\n        install",
  literalKeep: "|+\n        npm install\n\n",
  literalIndent: "|2-\n        npm install",
  literalLeading: "|\n\n        npm install",
  literalNested: "|\n        # comment in shell\n        npm install",
  yamlComment: "npm install # comment in YAML",
  foldedBlank: ">\n        npm\n\n        install",
})) {
  add(
    "block",
    name,
    `on: push\njobs:\n  ci:\n    runs-on: ubuntu-latest\n    steps:\n      - run: ${command.replaceAll("\n        ", "\n          ")}\n`,
  );
}
add(
  "block",
  "indentless-sequence",
  "on: push\njobs:\n  ci:\n    runs-on: ubuntu-latest\n    steps:\n    - run: npm install\n",
);
add(
  "flow",
  "multiline",
  "on: [push,\n  pull_request]\njobs: {ci: {runs-on: ubuntu-latest,\n  steps: [{run: npm install,},],},}\n",
);
add("flow", "explicit-key", `on: push\njobs: {? ci : ${job}}\n`);
add("flow", "json-style", `{"on":"push","jobs":{"ci":${job}}}\n`);
add(
  "flow",
  "delimiters-in-expression",
  "on: push\njobs: {ci: {runs-on: ubuntu-latest, if: '${{ always() }}', steps: [{run: npm install}]}}\n",
);

const pinnedAction = "actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020";
for (const [name, comments] of Object.entries({
  none: "",
  empty: " #",
  inline: " # v4",
  noWhitespace: "# v4",
  continuation: "\n        # v4",
  peer: "\n      # v4",
  inlineAndContinuation: " # first\n        # v4",
  blankBeforeContinuation: " # first\n\n        # v4",
  heldByKey: "\n        # v4\n      - run: npm install",
})) {
  add(
    "comment",
    name,
    `on: push\njobs:\n  ci:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: ${pinnedAction}${comments}\n      - run: npm install\n`,
  );
}

for (const [name, source] of Object.entries({
  bom: "\uFEFF" + workflow,
  crlf: workflow.replaceAll("\n", "\r\n"),
  cr: workflow.replaceAll("\n", "\r"),
  noTerminalNewline: workflow.trimEnd(),
  astralKey: workflow.replace("ci:", "🦊:"),
  mixedKey: workflow.replace("ci:", "café_日本語:"),
  escapedKey: workflow.replace("ci:", '"\\U0001F98A":'),
  unicodeSeparators: workflow.replace("ci:", '"a\\Nb\\Lc\\P":'),
  unicodeEscapes: workflow.replace("ci:", '"a\\_b\\eb\\v":'),
  loneSurrogate: workflow.replace("ci:", '"\\uD800":'),
  pairedSurrogates: workflow.replace("ci:", '"\\uD83E\\uDD8A":'),
}))
  add("unicode", name, source);

for (const [name, extra] of Object.entries({
  duplicate: "on: pull_request",
  quotedDuplicate: "'on': pull_request",
  mixedDuplicates: "extra: {0x10: first, 16: second}",
  missingColon: "extra broken",
  unterminatedFlow: "extra: [x, y",
  unexpectedClose: "extra: [x, y}",
  extraComma: "extra: [x,, y]",
  absentFlowComma: "extra: {x: one y: two}",
  unclosedDouble: 'extra: "oops',
  unclosedSingle: "extra: 'oops",
  invalidEscape: 'extra: "\\q"',
  invalidUnicode: 'extra: "\\uZZZZ"',
  outOfRange: 'extra: "\\U00110000"',
  invalidBlockHeader: "extra: |0\n  text",
  invalidBlockIndent: "extra: |2\n x",
  tabIndent: "extra:\n\tbad: true",
  tabAfterSpace: "extra:\n \tbad: true",
  controlCharacter: "extra: a\u0001b",
  reservedStart: "extra: @foo",
  strayDocumentEnd: "...\nextra: value",
  secondDocument: "---\nextra: value",
  invalidDirective: "%YAML nope\n---\nextra: value",
}))
  add("syntax", name, `${workflow}${extra}\n`);

// Compare the public report except wall-clock fields and the skipped rule catalog,
// which includes Blood-only rules. The workflow-only notice can appear before or
// after parser warnings; preserve the order of the parser warnings and findings.
function normalize(output: string, root: string): unknown {
  const text = output.replaceAll(root, "<root>").trimEnd();
  try {
    const report = JSON.parse(text);
    delete report.scannedAt;
    delete report.timings;
    if (report.measureCompleteness) delete report.measureCompleteness.skippedGates;
    report.analysisWarnings?.sort(
      (a: { kind: string }, b: { kind: string }) =>
        Number(a.kind === "workflow-only") - Number(b.kind === "workflow-only"),
    );
    return report;
  } catch {
    return text;
  }
}

const selector = filter ? new RegExp(filter) : null;
const directory = await mkdtemp(join(tmpdir(), "opencode", "yaml-parity-")).catch(
  (error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return mkdtemp(join(tmpdir(), "yaml-parity-"));
  },
);
const root = await realpath(directory);
const file = join(root, ".github/workflows/ci.yml");
const args = [
  root,
  "--format",
  "json",
  "--mode",
  "exploratory",
  "--workflow-only",
  "--fail-on",
  "suggestion",
];
const counts = new Map<string, { total: number; differences: number }>();
let differences = 0;
try {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(join(root, "package-lock.json"), "{}\n");
  for (const [name, source] of cases) {
    if (selector && !selector.test(name)) continue;
    await writeFile(file, source);
    const stdout: string[] = [];
    const stderr: string[] = [];
    const blood = Bun.spawn([bloodExe, ...args], {
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 15_000,
    });
    const [tsCode, bloodCode, bloodOut, bloodErr] = await Promise.all([
      runCli(args, root, {
        log: (...values: unknown[]) => stdout.push(values.join(" ")),
        error: (...values: unknown[]) => stderr.push(values.join(" ")),
      }),
      blood.exited,
      new Response(blood.stdout).text(),
      new Response(blood.stderr).text(),
    ]);
    const tsResult = {
      code: tsCode,
      stdout: normalize(stdout.join("\n"), root),
      stderr: normalize(stderr.join("\n"), root),
    };
    const bloodResult = {
      code: bloodCode,
      stdout: normalize(bloodOut, root),
      stderr: normalize(bloodErr, root),
    };
    const category = name.split("/")[0];
    const count = counts.get(category) ?? { total: 0, differences: 0 };
    counts.set(category, count);
    count.total++;
    if (!isDeepStrictEqual(tsResult, bloodResult)) {
      differences++;
      count.differences++;
      const fields = ["code", "stdout", "stderr"] as const;
      const delta = fields.filter((field) => !isDeepStrictEqual(tsResult[field], bloodResult[field]));
      console.log(
        JSON.stringify({
          name,
          source,
          typescript: Object.fromEntries(delta.map((field) => [field, tsResult[field]])),
          blood: Object.fromEntries(delta.map((field) => [field, bloodResult[field]])),
        }),
      );
    }
  }
} finally {
  await rm(root, { recursive: true, force: true });
}

const total = [...counts.values()].reduce((sum, count) => sum + count.total, 0);
console.error(JSON.stringify({ total, differences, categories: Object.fromEntries(counts) }));
process.exitCode = total === 0 ? 2 : Number(differences !== 0);
