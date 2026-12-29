import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";

const [tsRoot, binary, ossRoot] = process.argv.slice(2);
if (!tsRoot || !binary || [tsRoot, binary, ...(ossRoot ? [ossRoot] : [])].some((p) => !isAbsolute(p))) {
  throw new Error(
    "Usage: bun scripts/parity/cross-ci.ts ABS_TS_ROOT ABS_BLOOD_EXE [ABS_BUILDKITE_AGENT_ROOT]",
  );
}

const { runCli } = await import(join(tsRoot, "src/main.ts"));
const paths = {
  buildkite: ".buildkite/pipeline.yml",
  circleci: ".circleci/config.yml",
  gitlab: ".gitlab-ci.yml",
};
type Platform = keyof typeof paths;
type Scenario = { platform: Platform; name: string; files: Record<string, string> };
const scenarios: Scenario[] = [];
function add(platform: Platform, name: string, yaml: string, files: Record<string, string> = {}) {
  scenarios.push({ platform, name, files: { [paths[platform]]: yaml, ...files } });
}

function buildkite(name: string, step: string, files?: Record<string, string>) {
  add("buildkite", name, `steps:\n  - ${step}\n`, files);
}
function circleci(
  name: string,
  step: string,
  definitions = "",
  invocation = "unit",
  files?: Record<string, string>,
) {
  add(
    "circleci",
    name,
    `version: 2.1\n${definitions}jobs:\n  unit:\n    docker: [{image: cimg/node:22.1}]\n    steps:\n      - ${step}\nworkflows:\n  checks:\n    jobs: [${invocation}]\n`,
    files,
  );
}
function gitlab(name: string, job: string, files?: Record<string, string>) {
  add("gitlab", name, `unit:\n${job}\n`, files);
}

// Exercise rarely activated mock-service recommendations through each supported
// command/evidence source before the wider configuration mutations.
for (const image of [
  "softwaremill/elasticmq:1.3.4",
  "softwaremill/elasticmq-native:1.3.4",
  "mockserver/mockserver:5.15.0",
  "wiremock/wiremock:3.10.0",
  "amazon/dynamodb-local:3.0.0",
]) {
  for (const command of [
    `docker run --rm ${image}`,
    `docker run ${image} -sharedDb`,
    `docker pull ${image}`,
  ]) {
    buildkite(command, `command: ${JSON.stringify(command)}`);
    circleci(command, `run: ${JSON.stringify(command)}`);
    gitlab(command, `  script: [${JSON.stringify(command)}]`);
  }
  add(
    "circleci",
    `${image} service`,
    `version: 2.1\njobs:\n  unit:\n    docker: [{image: cimg/base:stable}, {image: ${image}}]\n    steps: [{run: npm test}]\nworkflows: {test: {jobs: [unit]}}\n`,
  );
  gitlab(`${image} service`, `  services: [${image}]\n  script: [npm test]`);
}
for (const [name, files] of Object.entries({
  prisma: {
    "package.json": '{"dependencies":{"@prisma/client":"4.0.0"},"devDependencies":{"prisma":"4.0.0"}}',
  },
  webpack: { "package.json": '{"devDependencies":{"webpack":"5.1.0","babel-loader":"8.0.0"}}' },
  "npm-workspaces": {
    "package.json":
      '{"private":true,"workspaces":["packages/*"],"scripts":{"test":"npm run test --workspaces"}}',
  },
})) {
  const command = name === "prisma" ? "npx prisma generate" : "npm test";
  buildkite(`single-hit candidate: ${name}`, `command: ${JSON.stringify(command)}`, files);
  circleci(`single-hit candidate: ${name}`, `run: ${JSON.stringify(command)}`, "", "unit", files);
  gitlab(`single-hit candidate: ${name}`, `  script: [${JSON.stringify(command)}]`, files);
}

const scripts = {
  "package.json": JSON.stringify({
    scripts: { shard: "pytest --shard=2/3", test: "pytest", lint: "eslint ." },
  }),
  Makefile: "unit: shard\n\tpytest\nshard:\n\tpytest --split\n",
  ".buildkite/steps/tests.sh": "#!/bin/bash\npytest --shard=$BUILDKITE_PARALLEL_JOB\n",
};
for (const command of [
  "pytest",
  "pytest --split",
  "pytest --splits",
  "pytest --splitter",
  "pytest --shard=",
  "pytest --shard\\t2/3",
  "bktec",
  "echo xbktec",
  "circleci tests split",
  "make unit",
  "npm run shard",
  "npm test",
  ".buildkite/steps/tests.sh",
  "bash -eu .buildkite/steps/tests.sh",
  'bash ".buildkite\\\\steps\\\\tests.sh"',
  "./missing.sh",
]) {
  for (const parallelism of ["2", "'2'", "2.5", "2workers"]) {
    buildkite(
      `parallelism ${parallelism}: ${command}`,
      `label: Test\n    parallelism: ${parallelism}\n    command: ${JSON.stringify(command)}`,
      scripts,
    );
  }
}
for (const [name, command] of Object.entries({
  alias: "*run",
  array: "[npm ci, pytest]",
  nested: "[[npm ci], pytest]",
  empty: "[]",
  scalar: "echo ready",
  block: "|\n      npm ci\n      pytest",
  folded: ">\n      docker build\n      --no-cache .",
})) {
  add(
    "buildkite",
    `command ${name}`,
    `x: &run "npm ci"\nsteps:\n  - command: ${command}\n    commands: [docker build --no-cache .]\n    parallelism: 2\n`,
  );
}
for (const matrix of [
  "[linux, mac]",
  "{setup: [linux, mac]}",
  "{setup: {os: [linux, mac], arch: [amd64, arm64]}}",
  "{setup: {os: [linux, mac]}, adjustments: [{with: {os: mac}, skip: true}]}",
  "{setup: {os: [linux, mac]}, adjustments: [{with: {os: windows}, skip: false}]}",
  "{setup: {os: []}, adjustments: [{with: {}}, {with: []}]}",
]) {
  for (const conditional of ["skip: false", "skip: 'true'", "if: false", "if_changed: ['*.go']"]) {
    buildkite(
      `matrix ${matrix}; ${conditional}`,
      `label: Test\n    matrix: ${matrix}\n    ${conditional}\n    parallelism: 2\n    command: pytest\n    plugins: [{docker-compose#v5: {run: app}}]\n  - label: Other\n    command: pytest\n    plugins: [{docker-compose#v5: {run: app}}]`,
      { "docker-compose.yml": "services: {app: {build: .}}\n" },
    );
  }
}

for (const value of [
  "true",
  "false",
  "'false'",
  "''",
  "0",
  "null",
  "<< pipeline.parameters.use_docker >>",
  "{and: [true, {not: false}]}",
  "{or: [false, null]}",
  "{equal: [1, '1']}",
  "{equal: [[1], [1]]}",
  "{matches: {pattern: '^(foo|bar)$', value: foo}}",
  "{matches: {pattern: '^(?:foo|bar){2}$', value: foobar}}",
  "{matches: {pattern: '^foo{2,3}$', value: foo}}",
  "{matches: {pattern: '^foo(?=bar)bar$', value: foobar}}",
  "{matches: {pattern: '^foo(?!bar)bar$', value: foobar}}",
  "{matches: {pattern: '^foo(?!bar)baz$', value: foobaz}}",
  "{matches: {pattern: '^a.b$', value: aéb}}",
]) {
  for (const wrapper of ["when", "unless"]) {
    circleci(
      `${wrapper} ${value}`,
      `${wrapper}: {condition: ${value}, steps: [{run: 'docker build --no-cache .'}]}`,
      "parameters: {use_docker: {type: boolean, default: false}}\n",
    );
  }
}
const definitions = `commands:
  wrapper:
    steps: [leaf]
  leaf:
    parameters:
      dangerous: {type: boolean, default: true}
    steps:
      - when:
          condition: << parameters.dangerous >>
          steps:
            - run: docker build --no-cache .
  recursive:
    steps: [recursive, leaf]
`;
for (const step of [
  "wrapper",
  "{leaf: {dangerous: false}}",
  "recursive",
  "*leaf",
  "{run: {name: '', command: docker build --no-cache .}}",
]) {
  for (const invocation of [
    "unit",
    "{unit: {matrix: {parameters: {arch: [amd64, arm64]}}}}",
    "{job: unit, pre-steps: [{run: npm ci}], post-steps: [{run: npm audit}]}",
  ]) {
    circleci(`${step} / ${invocation}`, step, `${definitions}leaf_alias: &leaf leaf\n`, invocation);
  }
}
for (const parallelism of ["2", "'2'", "2.5", "'2 workers'"]) {
  for (const invocation of ["test", "{test: {matrix: {parameters: {os: [linux, windows]}}}}", "group"]) {
    add(
      "circleci",
      `parallelism ${parallelism} / ${invocation}`,
      `version: 2.1\njobs:\n  test: {parallelism: ${parallelism}, steps: [{run: npm test}]}\njob-groups: {group: {jobs: [test]}}\nworkflows: {ci: {jobs: [${invocation}]}}\n`,
    );
  }
}

for (const include of [
  "ci/extra.yml",
  "'/ci/extra.yml'",
  "{local: ci/extra.yml}",
  "*part",
  "{local: *part}",
  "{local: ci/extra.yml, rules: [{if: '$CI_COMMIT_BRANCH'}]}",
  "{local: ci/extra.yml, rules: null}",
  "{local: ci/extra.yml, inputs: null}",
  "{local: ci/extra.yml, inputs: {}}",
  "{local: !custom ci/extra.yml}",
  "{local: true}",
  "[ci/*.yml, ci/absent.yml]",
  "[null, 99, [ci/extra.yml], {template: Tests.yml}]",
  "[]",
  "['.git/config', '../other.yml', '/']",
  "['a:ci/extra.yml', 'ci/$FILE.yml']",
]) {
  for (const extra of [
    "extra: {script: [npm ci]}\n",
    "unit: {script: [npm ci]}\ninclude: .gitlab-ci.yml\n",
  ]) {
    add(
      "gitlab",
      `include ${include} / ${extra.trim()}`,
      `x-path: &part ci/extra.yml\ninclude: ${include}\nunit: {script: [npm ci], extends: .base}\n`,
      { "ci/extra.yml": extra },
    );
  }
}
for (const script of [
  "npm ci",
  "[[npm ci], [npm audit]]",
  "[!reference [.base, script], npm ci]",
  "!custom npm ci",
  "[!custom npm ci, !!str npm audit]",
  "*script",
]) {
  for (const job of [
    "parallel: 2",
    "parallel: {matrix: [{NODE: [18, 20]}]}",
    "extends: .base",
    "rules: [{when: never}]",
  ]) {
    add(
      "gitlab",
      `${job} / ${script}`,
      `.base: {script: &script [npm ci, npm audit]}\nunit:\n  ${job}\n  script: ${script}\n`,
    );
  }
}

function normalize(report: Record<string, unknown>) {
  delete report.scannedAt;
  return report;
}

function difference(left: unknown[] = [], right: unknown[] = []) {
  const remaining = [...right];
  return left.filter((item) => {
    const match = remaining.findIndex((other) => isDeepStrictEqual(item, other));
    if (match < 0) return true;
    remaining.splice(match, 1);
    return false;
  });
}

async function compare(root: string, label: string, mode: string) {
  const args = [".", "--format", "json", "--mode", mode];
  let tsOut = "";
  let tsErr = "";
  const child = Bun.spawn([binary, ...args], { cwd: root, stdout: "pipe", stderr: "pipe", timeout: 60_000 });
  const [tsExit, bloodExit, bloodOut, bloodErr] = await Promise.all([
    runCli(args, root, {
      log: (line: string) => {
        tsOut += `${line}\n`;
      },
      error: (line: string) => {
        tsErr += `${line}\n`;
      },
    }),
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  const left = normalize(JSON.parse(tsOut));
  const right = normalize(JSON.parse(bloodOut));
  const keys = [...new Set([...Object.keys(left), ...Object.keys(right)])].filter(
    (key) => !isDeepStrictEqual(left[key], right[key]),
  );
  if (!keys.length && tsExit === bloodExit && tsErr === bloodErr) return true;
  console.log(
    JSON.stringify({
      label,
      mode,
      keys,
      tsExit,
      bloodExit,
      ...(tsErr === bloodErr ? {} : { tsErr, bloodErr }),
      tsFindings: difference(left.findings as unknown[], right.findings as unknown[]),
      bloodFindings: difference(right.findings as unknown[], left.findings as unknown[]),
      tsWarnings: difference(left.analysisWarnings as unknown[], right.analysisWarnings as unknown[]),
      bloodWarnings: difference(right.analysisWarnings as unknown[], left.analysisWarnings as unknown[]),
    }),
  );
  return false;
}

const temporary = await mkdtemp(join(await realpath(tmpdir()), "cross-ci-parity-"));
const counts = new Map<string, { matched: number; mismatched: number; errors: number }>();
async function run(root: string, label: string, platform: string) {
  const count = counts.get(platform) ?? { matched: 0, mismatched: 0, errors: 0 };
  counts.set(platform, count);
  for (const mode of ["exploratory", "strict"]) {
    try {
      if (await compare(root, label, mode)) count.matched++;
      else count.mismatched++;
    } catch (error) {
      count.errors++;
      console.error(`${label} (${mode}):`, error);
    }
  }
}

try {
  for (const [index, { platform, name, files }] of scenarios.entries()) {
    const root = join(temporary, `${platform}-${index}`);
    for (const [file, text] of Object.entries(files)) await Bun.write(join(root, file), text);
    await run(root, `${platform}/${name}`, platform);
  }
  if (ossRoot) await run(await realpath(ossRoot), "buildkite-agent/OSS", "buildkite-agent");
} finally {
  await rm(temporary, { recursive: true, force: true });
}
console.log(JSON.stringify(Object.fromEntries(counts)));
process.exitCode = [...counts.values()].some(({ mismatched, errors }) => mismatched + errors > 0) ? 1 : 0;
