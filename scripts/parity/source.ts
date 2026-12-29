// Usage: bun scripts/parity/source.ts /absolute/ts-checkout /absolute/blood-cli
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";

const [tsRoot, bloodExe] = Bun.argv.slice(2);
if (!tsRoot || !bloodExe || !isAbsolute(tsRoot) || !isAbsolute(bloodExe)) {
  throw new Error("Expected absolute paths to the TypeScript checkout and Blood executable");
}
const { runCli } = await import(join(tsRoot, "src/main.ts"));

type Files = Record<string, string>;
type Fixture = { name: string; files: Files };
const fixtures: Fixture[] = [];
function add(name: string, source: string, extension = ".ts", extra: Files = {}) {
  fixtures.push({
    name,
    files: { [`src/probe${extension}`]: source, ...extra },
  });
}

const importForms = {
  named: (request: string) => `import { value as item } from ${request};`,
  sideEffect: (request: string) => `import ${request};`,
  namespace: (request: string) => `import * as item from ${request};`,
  reexport: (request: string) => `export { value as item } from ${request};`,
  wildcard: (request: string) => `export * from ${request};`,
  dynamic: (request: string) => `import /* load */ (${request});`,
  dynamicOptions: (request: string) => `import(${request}, { with: { type: "json" } });`,
  typeOnly: (request: string) => `import type { Item } from ${request};`,
};
for (const [form, render] of Object.entries(importForms)) {
  for (const [variant, request] of Object.entries({
    "single-quote": "'./target'",
    "double-quote": '"./target"',
    escaped: String.raw`'./t\u0061rget'`,
    explicit: "'./target.ts'",
    query: "'./target?raw'",
    fragment: "'./target#reference'",
    "bare-package": "'date-fns'",
  })) {
    add(`import/${form}/${variant}`, render(request));
  }
}
add("import/no-substitution-template", "import(`./target`)");
add("import/async-iteration", "import stream from './target';\nfor await (const chunk of stream()) { consume(chunk) }");
add("import/substitution-template", "import(`./${someValue}`)");
add("import/nonliteral", "import('./target' + suffix)");
add("import/escaped-position", 'const label = "🌱"; import("./target");');
add("import/comments-crlf", "import\r\n/* trivia */ { value }\r\nfrom './target'\r\n");
add("import/hashbang", "#!/usr/bin/env bun\nimport('./target')", ".mjs");
add(
  "import/regex-and-member-decoys",
  "if (flag) /import\\('x'\\)/.test(text);\nobj.import('./decoy');\nimport('./target');",
  ".js",
);
add(
  "import/suppressions",
  `/* eslint-disable import/extensions */
import "./hidden";
/* eslint-enable import/extensions */
import "./target";
// eslint-disable-next-line import-x/extensions
import "./also-hidden";`,
);
add("import/malformed", "import('./target');\nconst broken = ;");

for (const extension of [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]) {
  const code = "import('./entry.test');";
  const target = { [`src/entry.test${extension}`]: "const value = 1;" };
  add(`extension/${extension}/single-match`, code, extension, target);
  add(`extension/${extension}/exact-asset`, code, extension, {
    ...target,
    "src/entry.test": "",
  });
}
add("extension/ambiguous", "import './entry.test';", ".ts", {
  "src/entry.test.ts": "export {}",
  "src/entry.test.js": "export {}",
});
add("extension/index", "import './folder';", ".ts", {
  "src/folder/index.ts": "export {}",
});
add("extension/path-normalization", "import '../src/./nested/../entry.test';", ".ts", {
  "src/entry.test.ts": "export {}",
});

for (const extension of [".ts", ".tsx", ".mts", ".cts"]) {
  const type = "typeof import('./type-dependency')";
  for (const [form, source] of Object.entries({
    genericCall: `loader<\n  ${type}\n>('module');`,
    nestedGenericCall: `loader<Map<string, ${type}>>('module');`,
    optionalGenericCall: `loader?.<keyof ${type}>('module');`,
    instantiation: `const loaderInstance = loader<${type}>;`,
    functionType: `declare const load: () => Promise<${type}>;`,
    returnAnnotation: `function shape(): { value: ${type} } { return value; }`,
    nestedReturnAnnotation: `function shape(): () => { value: ${type} } { return make; }`,
    typedFunction: `async function load(): Promise<unknown> {
  const [value] = await Promise.all([
    import('./module'),
  ]);
  return value;
}`,
    typedArrow: "const load = async (): Promise<unknown> => import('./module');",
    comparison: `async function compare() {
  const x = left < import('./runtime-call').then(f) > (right);
  const y = left < await import('./runtime-await') > (right);
  const z = left < import('./runtime-add') + 1 > (right);
}`,
  })) {
    add(`typescript/${extension}/${form}`, source, extension);
  }
}
add(
  "typescript/ambient-generic",
  `declare module 'virtual:example' {
  export const entries: Record<string, import('./type-dependency').Entry>;
}`,
  ".d.ts",
);
add("javascript/relational-expressions", "const result = left < typeof import('./module') > (right);", ".js");
for (const extension of [".jsx", ".tsx"]) {
  add(
    `jsx/${extension}/imports-and-decoys`,
    `const view = (
    <Panel label="import('./decoy')" load={import('./attribute')}>
      import('./text')
      {import('./child')}
    </Panel>
  );`,
    extension,
  );
}
add(
  "jsx/generic-attribute",
  "const view = <Panel load={loader<typeof import('./type-dependency')>('module')} />;",
  ".tsx",
);
add("jsx/template-substitution", "const value = `text ${<Panel load={import('./actual')} />}`;", ".tsx");
add("jsx/invalid-in-ts", "const view = <Panel load={import('./actual')} />;");
add("jsx/mismatched-tags", "const view = <Outer>{import('./actual')}</Inner>;", ".tsx");
add("aggregate/imports", Array.from({ length: 201 }, (_, i) => `import './dep-${i}';`).join("\n"));

const extensionRule = "prefer-explicit-import-extensions";
const sourceRules = new Set([extensionRule, "prefer-direct-date-fns-imports", "detected-large-barrel-file"]);
type Location = { path: string; line?: number; column?: number };
type Finding = { ruleId: string; location: Location; message: string };
type Warning = { source: string; message: string };
function readSourceReport(output: string) {
  const report: { findings: Finding[]; analysisWarnings: Warning[] } = JSON.parse(output);
  return {
    findings: report.findings
      .filter(({ ruleId }) => sourceRules.has(ruleId))
      .map(({ ruleId, location: { path, line, column }, message }) =>
        JSON.stringify({ ruleId, path, line, column, message }),
      )
      .sort(),
    warnings: report.analysisWarnings
      .filter(({ source }) => source === "source-audit")
      .map(({ message }) => message)
      .sort(),
  };
}

const common: Files = {
  "package.json": JSON.stringify({
    private: true,
    scripts: { build: "vite build" },
    devDependencies: { vite: "^7.0.0" },
  }),
  "pnpm-workspace.yaml": "packages:\n  - 'packages/*'\n",
  ".github/workflows/ci.yml": `on: push
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
      - run: npm ci
      - run: npm run build
`,
  // This positive control ensures the extension rule ran even when the probe
  // only contains negative cases, such as type imports or invalid syntax.
  "src/control.ts": "import './control-target';",
};
const args = [".", "--format", "json", "--mode", "exploratory"];
const root = await mkdtemp(join(tmpdir(), "source-parity-"));
let mismatched = 0;
try {
  for (const [index, { name, files }] of fixtures.entries()) {
    const cwd = join(root, String(index));
    for (const [path, content] of Object.entries({ ...common, ...files })) {
      const file = join(cwd, path);
      await mkdir(dirname(file), { recursive: true });
      await Bun.write(file, content);
    }
    let tsOutput = "";
    let tsStderr = "";
    const blood = Bun.spawnSync([bloodExe, ...args], { cwd, timeout: 15000 });
    try {
      const tsExit = await runCli(args, cwd, {
        log: (text: string) => {
          tsOutput += text;
        },
        error: (text: string) => {
          tsStderr += text + "\n";
        },
      });
      const ts = readSourceReport(tsOutput);
      const actual = readSourceReport(blood.stdout.toString());
      if (
        name !== "aggregate/imports" &&
        !ts.findings.some((finding) => finding.includes('"path":"src/control.ts"'))
      ) {
        throw new Error("TypeScript did not emit the extension rule's positive control");
      }
      if (tsExit === blood.exitCode && tsStderr === blood.stderr.toString() && isDeepStrictEqual(ts, actual))
        continue;
      console.error(
        `${name}\nTS    ${tsExit} ${tsStderr} ${JSON.stringify(ts)}\nBlood ${blood.exitCode} ${blood.stderr.toString()} ${JSON.stringify(actual)}`,
      );
    } catch (error) {
      console.error(`${name}: ${error}\nTS stderr: ${tsStderr}\nBlood stderr: ${blood.stderr.toString()}`);
    }
    mismatched++;
  }
} finally {
  await rm(root, { recursive: true, force: true });
}
console.log(`Source audit parity: ${fixtures.length - mismatched}/${fixtures.length} cases matched`);
process.exitCode = mismatched > 0 ? 1 : 0;
