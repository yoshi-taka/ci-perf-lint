import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";

// Usage: bun scripts/parity/versions.ts /absolute/ts-checkout /absolute/blood-cli
const [tsRoot, blood] = Bun.argv.slice(2);
if (!tsRoot || !blood || !isAbsolute(tsRoot) || !isAbsolute(blood)) {
  throw new Error("Expected the absolute TypeScript checkout and Blood CLI paths");
}
const { runCli } = await import(join(tsRoot, "src/main.ts"));

type Files = Record<string, string>;
type Case = { name: string; rules: string[]; files: Files; expected?: string[] };
type Finding = { ruleId: string; [key: string]: unknown };
const cases: Case[] = [];
const json = (value: unknown) => JSON.stringify(value, null, 2);
const workflowPath = ".github/workflows/ci.yml";
function workflow(...steps: string[]) {
  return `on: push
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
${steps.map((step) => `      - ${step}`).join("\n")}
`;
}
function run(command: string) {
  return `run: ${JSON.stringify(command)}`;
}
function add(name: string, rules: string | string[], files: Files, expected?: string[]) {
  cases.push({ name, rules: typeof rules === "string" ? [rules] : rules, files, expected });
}

const milestones = [
  ["prefer-prisma-4-minor-performance-milestone", "prisma", 4, 8, ""],
  ["prefer-nextjs-12-minor-performance-milestone", "next", 12, 3, "next build"],
  ["prefer-nextjs-13-minor-performance-milestone", "next", 13, 3, "next build"],
  ["prefer-storybook-6-minor-performance-milestone", "@storybook/react", 6, 5, "build-storybook"],
  ["recommend-webpack-4-latest-patch", "webpack", 4, 47, ""],
  ["recommend-webpack-5-latest-patch", "webpack", 5, 53, ""],
  ["prefer-prisma-5-minor-performance-milestone", "@prisma/client", 5, 17, ""],
  ["prefer-prisma-6-minor-performance-milestone", "prisma", 6, 16, ""],
  ["prefer-prisma-7-minor-performance-milestone", "prisma", 7, 10, ""],
  ["prefer-nextjs-14-minor-performance-milestone", "next", 14, 2, "next build"],
  ["prefer-nextjs-16-minor-performance-milestone", "next", 16, 5, "next build"],
  ["prefer-storybook-7-minor-performance-milestone", "storybook", 7, 6, "storybook build"],
] as const;

function npmLock(name: string, decl: unknown, entry: unknown, format?: unknown) {
  return json({
    lockfileVersion: format,
    packages: { "": { devDependencies: { [name]: decl } }, [`node_modules/${name}`]: entry },
  });
}
for (const [rule, name, major, minor, command] of milestones) {
  const oldMinor = `${major}.${minor - 1}`;
  const old = `${oldMinor}.9`;
  const target = `${major}.${minor}.0`;
  const below = [rule];
  const core = (spec: unknown, section = "devDependencies", step: string = command): Files => ({
    "package.json": json({ [section]: { [name]: spec } }),
    [workflowPath]: step ? workflow(run(step)) : workflow(run("npm ci"), run("npm run build")),
    ...(name === "webpack" ? { "webpack.config.js": "module.exports = {};" } : {}),
  });
  for (const [variant, spec, expected] of [
    ["exact-below", old, below],
    ["exact-boundary", target, []],
    ["exact-above", `${major}.${minor}.1`, []],
    ["previous-major", `${major - 1}.0.0`, undefined],
    ["v-prefix", `v${old}`, below],
    ["equals-prefix", `=${old}`, below],
    ["tilde", `~${old}`, below],
    ["partial-minor", oldMinor, below],
    ["caret-crosses-target", `^${old}`, []],
    ["partial-major", `${major}`, []],
    ["inclusive-upper", `>=${old} <=${target}`, []],
    ["exclusive-upper", `>=${old} <${target}`, below],
    ["tab-separated", `>=${old}\t<${target}`, below],
    ["unicode-separated", `>=${old}\u00a0<${target}`, below],
    ["partial-lower-comparator", `>=${oldMinor} <${target}`, undefined],
    ["unicode-trim", `\ufeff\u2003${old}\u2028`, below],
    ["legacy-trim", `\u0085${old}\u0085`, []],
    ["exclusive-lower", `>${old} <${target}`, below],
    ["empty-range", `>${old} <=${old}`, []],
    ["or-range", `${old} || ${target}`, []],
    ["wildcard", `${oldMinor}.x`, []],
    ["single-comparator", `<${target}`, []],
    ["hyphen-range", `${oldMinor}.0 - ${old}`, []],
    ["self-alias", `npm:${name}@${old}`, below],
    ["other-alias", `npm:other@${old}`, []],
    ["prerelease", `${old}-rc.1`, []],
    ["build-metadata", `${old}+local`, []],
    ["workspace", `workspace:${old}`, []],
    ["file", `file:../${old}`, []],
    ["git", `git+https://example.invalid/${old}`, []],
    ["numeric", major, []],
    ["oversized-patch", `${oldMinor}.18446744073709551616`, below],
    ["max-u64-patch", `${oldMinor}.18446744073709551615`, below],
  ] as const) {
    add(`${rule}/${variant}`, rule, core(spec), expected === undefined ? undefined : [...expected]);
  }
  for (const [section, expected] of [
    ["dependencies", below],
    ["optionalDependencies", below],
    ["peerDependencies", []],
  ] as const) {
    add(`${rule}/${section}`, rule, core(old, section), [...expected]);
  }
  if (command) {
    add(`${rule}/non-build`, rule, core(old, "devDependencies", "npm test"), major === 16 ? [] : below);
  }
  const spec = `^${major}.0.0`;
  const npm = (entry: unknown, format?: unknown, decl = spec) => npmLock(name, decl, entry, format);
  const pnpm = (entry: unknown) => json({ importers: { ".": { devDependencies: { [name]: entry } } } });
  const berry = (separator = ", ", resolution = `${name}@npm:${old}`) =>
    json({ [`${name}@npm:0${separator}${name}@npm:${spec}`]: { version: old, resolution } });
  const classic = `# yarn lockfile v1\n${JSON.stringify(`${name}@${spec}`)}:\n  version "${old}"\n`;
  const bun = `{"lockfileVersion":1,"workspaces":{"":{"devDependencies":{${json(name)}:${json(spec)},},},},"packages":{${json(name)}:[${json(`${name}@${old}`)},],},}`;
  for (const [variant, file, text, expected] of [
    [
      "npm-v1",
      "package-lock.json",
      json({ lockfileVersion: 1, dependencies: { [name]: { version: old } } }),
      below,
    ],
    ["npm-v2", "package-lock.json", npm({ version: old }, 2), below],
    ["npm-v3", "package-lock.json", npm({ version: old }, 3), below],
    [
      "npm-v3-duplicate-key",
      "package-lock.json",
      npm({ version: old }, 3).replace(
        '"lockfileVersion": 3,',
        '"lockfileVersion": 4, "lockfileVersion": 3,',
      ),
      below,
    ],
    ["npm-v4", "package-lock.json", npm({ version: old }, 4), []],
    ["npm-string-format", "package-lock.json", npm({ version: old }, "3"), []],
    ["npm-linked", "package-lock.json", npm({ version: old, link: true }), []],
    ["npm-other-name", "package-lock.json", npm({ version: old, name: "other" }), []],
    ["npm-other-declaration", "package-lock.json", npm({ version: old }, 3, "workspace:*"), []],
    ["npm-build-metadata", "package-lock.json", npm({ version: `${old}+build.1` }), []],
    ["pnpm-exact", "pnpm-lock.yaml", pnpm(old), below],
    ["pnpm-peer-nested", "pnpm-lock.yaml", pnpm(`${old}(react@18.0.0(foo@1.0.0))`), below],
    ["pnpm-peer-empty", "pnpm-lock.yaml", pnpm(`${old}()`), []],
    ["pnpm-peer-unbalanced", "pnpm-lock.yaml", pnpm(`${old}(react@18.0.0`), []],
    ["pnpm-peer-unicode-space", "pnpm-lock.yaml", pnpm(`${old}(react@\u00a018.0.0)`), []],
    [
      "pnpm-projects",
      "pnpm-lock.yaml",
      `---\nimporters: {}\n---\n${json({ projects: { ".": { devDependencies: { [name]: { specifier: old } } } } })}`,
      below,
    ],
    ["yarn-classic", "yarn.lock", classic, below],
    ["yarn-classic-odd-indent", "yarn.lock", `${classic}  other@1:\n   version "1.0.0"\n`, []],
    ["yarn-berry", "yarn.lock", berry(), below],
    ["yarn-berry-unicode-separator", "yarn.lock", berry(",\u00a0"), below],
    ["yarn-berry-wrong-resolution", "yarn.lock", berry(", ", `other@npm:${old}`), []],
    [
      "yarn-berry-tabs",
      "yarn.lock",
      `${json(`${name}@npm:${spec}`)}:\n\tversion: ${old}\n\tresolution: ${json(`${name}@npm:${old}`)}\n`,
      below,
    ],
    ["bun-comments-and-commas", "bun.lock", `// comment\n${bun} /* tail */`, below],
    ["bun-unterminated-comment", "bun.lock", `${bun} /* tail`, []],
  ] as const) {
    add(`${rule}/${variant}`, rule, { ...core(spec), [file]: text }, [...expected]);
  }
  add(
    `${rule}/stale-lock`,
    rule,
    {
      ...core(old),
      "package-lock.json": npm({ version: target }),
    },
    [],
  );
  add(
    `${rule}/lock-precedence`,
    rule,
    {
      ...core(spec),
      "package-lock.json": npm({ version: target }),
      "pnpm-lock.yaml": pnpm(old),
    },
    [],
  );
  add(
    `${rule}/lock-fallback`,
    rule,
    {
      ...core(spec),
      "package-lock.json": npm({ version: target }, 99),
      "pnpm-lock.yaml": pnpm(old),
    },
    below,
  );
}

const prismaRules = milestones.filter(([rule]) => rule.includes("prisma")).map(([rule]) => rule);
for (const [name, prisma, client, index] of [
  ["mixed-major", "4.7.0", "5.16.0", 1],
  ["mixed-major-current", "4.7.0", "5.17.0", -1],
  ["reverse-major", "6.15.0", "5.16.0", 2],
  ["same-major-second-offends", "7.10.0", "7.9.0", 3],
] as const) {
  add(
    `prisma/${name}`,
    prismaRules,
    {
      "package.json": json({ devDependencies: { prisma }, dependencies: { "@prisma/client": client } }),
      [workflowPath]: workflow(run("npm ci"), run("npx prisma generate")),
    },
    index < 0 ? [] : [prismaRules[index]!],
  );
}

const storybook = "prefer-storybook-test-flag";
for (const version of ["7.5.9", "7.6.0", "8.0.0", "^7.5.0", "file:../8.0.0"]) {
  for (const [variant, steps] of [
    ["consumer", ["storybook build", "test-storybook"]],
    ["already-tuned", ["storybook build --test", "test-storybook"]],
    ["env-tuned", ["SB_TESTBUILD=true storybook build", "test-storybook"]],
    ["without-consumer", ["storybook build"]],
  ] as const) {
    add(
      `${storybook}/${version}/${variant}`,
      storybook,
      {
        "package.json": json({ devDependencies: { storybook: version } }),
        [workflowPath]: workflow(...steps.map(run)),
      },
      variant === "consumer" && ["7.6.0", "8.0.0"].includes(version) ? [storybook] : [],
    );
  }
}

const tailwind = "prefer-tailwind-v4-upgrade-tool";
add(
  `${tailwind}/manifest-only-evidence`,
  tailwind,
  {
    "package.json": json({ dependencies: { tailwindcss: "3.4.19" } }),
    [workflowPath]: workflow(
      "uses: actions/setup-node@v4\n        with:\n          node-version: 20",
      run("npm run build"),
    ),
  },
  [],
);
for (const node of ["20.5", "1e19", "1e25", ".inf"]) {
  add(
    `${tailwind}/numeric-node/${node}`,
    tailwind,
    {
      "package.json": json({ dependencies: { tailwindcss: "3.4.19" } }),
      "tailwind.config.js": "module.exports = {};",
      [workflowPath]: workflow(
        `uses: actions/setup-node@v4\n        with:\n          node-version: ${node}`,
        run("npm run build"),
      ),
    },
    [tailwind],
  );
}
for (const version of ["3.0.0", "3.4.19", "^3", "4.0.0", "latest", "workspace:*"]) {
  for (const node of ["19", "20", "v22.1.0", "lts/*", "18446744073709551616"]) {
    for (const variant of ["build", "test", "plugin", "legacy-browser", "locked"]) {
      const upgradeCandidate =
        !["plugin", "legacy-browser"].includes(variant) &&
        (variant === "locked"
          ? ["3.4.19", "^3", "latest"].includes(version)
          : version.startsWith("3.") || version === "^3");
      add(
        `${tailwind}/${version}/${node}/${variant}`,
        tailwind,
        {
          "package.json": json({
            dependencies: { tailwindcss: version },
            ...(variant === "legacy-browser" ? { browserslist: ["chrome 90"] } : {}),
          }),
          [workflowPath]: workflow(
            `uses: actions/setup-node@v4\n        with:\n          node-version: ${json(node)}`,
            run(variant === "test" ? "npm test" : "npm run build"),
          ),
          "tailwind.config.js":
            variant === "plugin"
              ? "module.exports = {plugins: [require('@tailwindcss/forms')]};"
              : "module.exports = {content: ['./src/**/*.{js,ts}']};",
          ...(variant === "locked"
            ? {
                "package-lock.json": npmLock("tailwindcss", version, { version: "3.4.19" }, 3),
              }
            : {}),
        },
        upgradeCandidate ? [tailwind] : [],
      );
    }
  }
}

const oxlint = "prefer-oxlint-type-check-over-tsc";
for (const version of ["1.50.9", "1.51.0", "1.92.0", "2.0.0", "^1.50.9", "latest"]) {
  for (const typescript of ["6.9.0", "7.0.0"]) {
    for (const backend of ["", "oxlint-tsgolint", "tsrs"]) {
      add(`${oxlint}/${version}/${typescript}/${backend || "no-backend"}`, oxlint, {
        "package.json": json({
          devDependencies: { oxlint: version, typescript, ...(backend ? { [backend]: "7.0.0" } : {}) },
        }),
        [workflowPath]: workflow(run("npx tsc --noEmit")),
        "package-lock.json": npmLock("oxlint", version, { version: "1.92.0" }, 3),
      });
    }
  }
}
for (const command of [
  "tsc",
  "tsc --noEmit=false",
  "tsc --noEmit true",
  "tsc --noEmit --help",
  "tsc --noEmit false --noEmit",
]) {
  add(`${oxlint}/${command}`, oxlint, {
    "package.json": json({ devDependencies: { oxlint: "1.51.0", typescript: "7.0.0", tsrs: "1.0.0" } }),
    [workflowPath]: workflow(run(command)),
  });
}
const preferOxlint = "prefer-oxlint-over-eslint";
for (const deps of [
  {},
  { eslint: "9.0.0" },
  { eslint: "9.0.0", oxlint: "1.92.0" },
  { eslint: "9.0.0", "eslint-plugin-react": "*" },
  { eslint: "9.0.0", "eslint-plugin-custom-private": "*" },
]) {
  add(`${preferOxlint}/${Object.keys(deps).join(",") || "no-deps"}`, preferOxlint, {
    "package.json": json({ devDependencies: deps }),
    [workflowPath]: workflow(run("npx eslint .")),
  });
}

const typescript5 = "prefer-typescript-5-performance-milestone";
for (const range of [
  "<=5.1",
  "<5.2.0",
  "<=5.2.0",
  ">4 <=5.1",
  ">=5.0\u00a0<5.2",
  "5.0 || ^6",
  "5.0 || *",
  "5.0 || ",
  "5.0 - 5.2",
  ">=5.2 <5.0",
  "5.x",
]) {
  add(`${typescript5}/peer/${range}`, typescript5, {
    "package.json": json({ devDependencies: { typescript: "5.0.4", plugin: "^1.0.0" } }),
    [workflowPath]: workflow(run("npx tsc --noEmit")),
    "package-lock.json": json({
      lockfileVersion: 3,
      packages: {
        "": { devDependencies: { typescript: "5.0.4", plugin: "^1.0.0" } },
        "node_modules/typescript": { version: "5.0.4" },
        "node_modules/plugin": { version: "1.0.0", peerDependencies: { typescript: range } },
      },
    }),
  });
}

const packageDir = "packages/app";
const workspace = { name: "app", devDependencies: { typescript: "^5.0.0" } };
const exactTypeScript = { version: "5.1.6" };
const currentTypeScript = { version: "5.9.3" };
for (const [name, lock, expected] of [
  [
    "npm-hoisted",
    {
      "package-lock.json": json({
        lockfileVersion: 3,
        packages: { [packageDir]: workspace, "node_modules/typescript": exactTypeScript },
      }),
    },
    true,
  ],
  [
    "npm-nearest",
    {
      "package-lock.json": json({
        lockfileVersion: 3,
        packages: {
          [packageDir]: workspace,
          "node_modules/typescript": currentTypeScript,
          [`${packageDir}/node_modules/typescript`]: exactTypeScript,
        },
      }),
    },
    true,
  ],
  [
    "npm-no-importer",
    {
      "package-lock.json": json({
        lockfileVersion: 3,
        packages: { "": workspace, "node_modules/typescript": exactTypeScript },
      }),
    },
    false,
  ],
  [
    "pnpm-correct-project",
    {
      "pnpm-lock.yaml": json({
        projects: { [packageDir]: { devDependencies: { typescript: exactTypeScript } } },
        importers: { [packageDir]: { devDependencies: { typescript: currentTypeScript } } },
      }),
    },
    true,
  ],
  [
    "pnpm-sibling-project",
    {
      "pnpm-lock.yaml": json({
        projects: { "packages/sibling": { devDependencies: { typescript: exactTypeScript } } },
      }),
    },
    false,
  ],
  [
    "bun-unambiguous",
    {
      "bun.lock": json({
        workspaces: { [packageDir]: workspace },
        packages: { "app/typescript": ["typescript@5.1.6"], typescript: ["typescript@5.1.6"] },
      }),
    },
    true,
  ],
  [
    "bun-ambiguous",
    {
      "bun.lock": json({
        workspaces: { [packageDir]: workspace },
        packages: { "app/typescript": ["typescript@5.1.6"], typescript: ["typescript@5.9.3"] },
      }),
    },
    false,
  ],
] as const) {
  add(
    `${typescript5}/workspace/${name}`,
    typescript5,
    {
      "package.json": json({ workspaces: ["packages/*"] }),
      [`${packageDir}/package.json`]: json(workspace),
      [workflowPath]: workflow(run("npm ci"), run("npx tsc --noEmit")),
      ...lock,
    },
    expected ? [typescript5] : [],
  );
}

const husky = "outdated-husky-version";
for (const [name, spec, locked, hook, expected] of [
  ["v8", "8.0.3", "", true, true],
  ["last-affected", "9.1.1", "", true, true],
  ["first-fixed", "9.1.2", "", true, false],
  ["compatible-with-fix", "~9.1.1", "", true, false],
  ["locked-affected", "^9.0.0", "9.1.1", true, true],
  ["locked-fixed", "^9.0.0", "9.1.2", true, false],
  ["stale-version", "9.1.2", "9.1.1", true, false],
  ["without-hook", "9.1.1", "", false, false],
] as const) {
  add(
    `${husky}/${name}`,
    husky,
    {
      "package.json": json({ devDependencies: { husky: spec } }),
      [workflowPath]: workflow(run("npm ci"), run("npm test")),
      ...(hook ? { ".husky/pre-commit": "npm run lint\n" } : {}),
      ...(locked ? { "package-lock.json": npmLock("husky", spec, { version: locked }, 3) } : {}),
    },
    expected ? [husky] : [],
  );
}

function findings(output: string, rules: string[]): Finding[] {
  const parsed = JSON.parse(output) as { findings: Finding[] };
  return parsed.findings.filter(({ ruleId }) => rules.includes(ruleId));
}

const parent = join(tmpdir(), "opencode");
await mkdir(parent, { recursive: true });
const root = await mkdtemp(join(parent, "version-parity-"));
const hits = new Map<string, { positive: number; negative: number }>();
let differences = 0;
let oracleFailures = 0;
let index = 0;
try {
  // Sequential TS CLI calls avoid sharing any mutable logger/CLI state.
  for (const { name, rules, files, expected } of cases) {
    const cwd = join(root, String(index++));
    for (const [file, text] of Object.entries(files)) {
      const path = join(cwd, file);
      await mkdir(dirname(path), { recursive: true });
      await Bun.write(path, text);
    }
    const args = [".", "--format", "json", "--mode", "exploratory"];
    let output = "";
    const proc = Bun.spawn([blood, ...args], { cwd, stdout: "pipe", stderr: "pipe", timeout: 15000 });
    const bloodResult = Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    let tsErr = "";
    const tsExit = await runCli(args, cwd, {
      log: (line: string) => {
        output += line;
      },
      error: (line: string) => {
        tsErr += line + "\n";
      },
    });
    const [bloodOut, bloodErr, bloodExit] = await bloodResult;
    const ts = findings(output, rules);
    const observed = [...new Set(ts.map(({ ruleId }) => ruleId))];
    if (expected !== undefined && !isDeepStrictEqual(observed, expected)) {
      oracleFailures++;
      console.log(JSON.stringify({ name, expected, oracle: observed }));
    }
    for (const rule of rules) {
      const count = hits.get(rule) ?? { positive: 0, negative: 0 };
      count[ts.some(({ ruleId }) => ruleId === rule) ? "positive" : "negative"]++;
      hits.set(rule, count);
    }
    let actual: Finding[];
    try {
      actual = findings(bloodOut, rules);
    } catch {
      differences++;
      console.log(JSON.stringify({ name, tsExit, bloodExit, ts, bloodErr, bloodOut }));
      continue;
    }
    if (tsExit !== bloodExit || tsErr !== bloodErr || !isDeepStrictEqual(ts, actual)) {
      differences++;
      console.log(JSON.stringify({ name, tsExit, bloodExit, tsErr, bloodErr, ts, blood: actual }));
    }
  }
} finally {
  await rm(root, { recursive: true, force: true });
}
console.log(
  JSON.stringify({ cases: cases.length, differences, oracleFailures, rules: Object.fromEntries(hits) }),
);
process.exitCode = differences || oracleFailures ? 1 : 0;
