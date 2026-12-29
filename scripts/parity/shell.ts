import { mkdir, mkdtemp, realpath, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";

const [tsRoot, bloodExe] = Bun.argv.slice(2);
if (Bun.argv.length !== 4 || !tsRoot || !bloodExe || !isAbsolute(tsRoot) || !isAbsolute(bloodExe)) {
  console.error("Usage: bun scripts/parity/shell.ts /absolute/ts-root /absolute/blood-exe");
  process.exit(2);
}
delete process.env.CI_PERF_LINT_TIMING;
delete process.env.CI_PERF_LINT_DUMP_STATE;
const { runCli } = await import(join(tsRoot, "src/main.ts"));

interface Fixture {
  family: string;
  workflow: string;
}

const fixtures: Fixture[] = [];
const quoted = JSON.stringify;
const run = (command: string, fields = "") => `      - run: ${quoted(command)}\n${fields}`;
const uses = (action: string, fields = "", comment = "") =>
  `      - uses: ${quoted(action)}${comment ? ` # ${comment}` : ""}\n${fields}`;
const env = (name: string, value: string, indent = 8) => `${" ".repeat(indent)}env: {${name}: ${value}}\n`;
const defaults = (field: string, value: string, indent = 0) =>
  `${" ".repeat(indent)}defaults: {run: {${field}: ${value}}}\n`;
function add(family: string, steps: string, { runner = "ubuntu-latest", workflow = "", job = "" } = {}) {
  fixtures.push({
    family,
    workflow: `on: push\n${workflow}jobs:\n  build:\n    runs-on: ${runner}\n${job}    steps:\n${steps}`,
  });
}

for (const command of [
  "npm ci",
  "pip install requests",
  "make",
  "go test ./...",
  "cargo test",
  "pytest",
  "npx eslint .",
]) {
  for (const mutate of [
    (c: string) => c,
    (c: string) => `echo ${quoted(c)}`,
    (c: string) => `echo "$(${c})"`,
    (c: string) => `echo \`${c}\``,
    (c: string) => `echo '${c}'; ${c}`,
    (c: string) => `echo "\${{ env.SHELL_TEXT }}"; ${c}`,
    (c: string) => `# ${c}\n${c}`,
    (c: string) => `echo ok # ${c}`,
    (c: string) => `echo ok\u00a0# ${c}`,
    (c: string) => `if true; then ${c}; fi`,
    (c: string) => `echo ok && (${c})`,
    (c: string) => `cat <<'EOF'\n${c}\nEOF`,
    (c: string) => `cat <<<'${c}'`,
    (c: string) => `bash -lc '${c}'`,
    (c: string) => `sh -xe -c "${c}"`,
    (c: string) => `bash -c $'true\\n${c}'`,
    (c: string) => `bash --command '${c}'`,
    (c: string) => `env FOO='a b' ${c}`,
    (c: string) => `sudo -n FOO='a b' command ${c}`,
    (c: string) => `env -i FOO=a ${c}`,
    (c: string) => `time ${c}`,
    (c: string) => c.replace(" ", "\t"),
    (c: string) => c.replace(" ", "\u00a0"),
    (c: string) => c.replace(" ", "\u2028"),
    (c: string) => c.replace(" ", " \\\n  "),
    (c: string) => c.replace(" ", " \\\r\n  "),
    (c: string) => c.replace(/^(\S+)/, "'$1'"),
    (c: string) => c.replace(/^(\S+)/, '"$1"'),
    (c: string) => c.replace(/^(.)(\S*)/, "$1''$2"),
    (c: string) => `${c} >>"$GITHUB_STEP_SUMMARY"`,
    (c: string) => `${c} # a comment with a ' and $(printf hi)`,
  ]) {
    add("command", run(mutate(command)));
  }
}

for (const [prefix, command] of [
  ["uv run", "pytest"],
  ["uv tool run", "ruff check ."],
  ["uvx", "pytest"],
  ["python3.12 -m", "pip install requests"],
  ["python3.x -m", "pip install requests"],
  ["uv pip", "install requests"],
  ["pip3.12", "install requests"],
  ["npm exec", "eslint ."],
  ["npx", "eslint ."],
  ["pnpm exec", "eslint ."],
]) {
  for (const args of [
    "",
    "--",
    "-q",
    "--no-install",
    "--unknown",
    "--unknown=yes",
    "--with='wheel[test]'",
    "--with 'wheel[test]'",
    "-p 3.12",
    "--directory sub",
    "--module",
    "--yes",
    "--project=sub",
    "--env-file=.env",
  ]) {
    add("wrapper", run([prefix, args, command].filter(Boolean).join(" ")));
  }
}

for (const directory of [
  "sub",
  "./sub/",
  "sub/../sub",
  "'space dir'",
  "'sub '",
  ".",
  "..",
  "/sub",
  "$SUB",
  "'${{ env.SUB }}'",
  "'sub*'",
  "'sub\\child'",
]) {
  for (const command of ["npm run testsuite", "make all"]) {
    for (const script of [
      `cd ${directory} && ${command}`,
      `cd -- ${directory}; ${command}`,
      `(cd ${directory}; ${command}); ${command}`,
      `pushd ${directory}; ${command}; popd; ${command}`,
      `if true; then cd ${directory}; else ${command}; fi; ${command}`,
      `case x in x) cd ${directory} ;; esac; ${command}`,
      `for i in x; do cd ${directory}; ${command}; done; ${command}`,
      `cd ${directory}; cd -; ${command}`,
      `cd ${directory} | ${command}`,
      `cd ${directory} 2>/dev/null && ${command}`,
    ]) {
      add("directory", run(script));
    }
    add("directory", run(command, `        working-directory: ${directory}\n`));
    add("directory", run(command), { workflow: defaults("working-directory", directory) });
    add("directory", run(command), {
      workflow: defaults("working-directory", "sub"),
      job: defaults("working-directory", directory, 4),
    });
  }
}

for (const gap of [" ", "\t", "\u00a0", "\u202f", "\u3000", "\uFEFF"]) {
  for (const redirect of [`>>${gap}"$GITHUB_ENV"`, `${gap}2>>"$GITHUB_ENV"`, `>>$GITHUB_ENV${gap}extra`]) {
    add("environment", run(`echo "MAKEFLAGS=-j4" ${redirect}`) + run("make build"));
  }
}

for (const [command, name, values] of [
  ["make all", "MAKEFLAGS", ["-j4", "''", "'-j 4'", "--jobs=4", "true", "null", "'${{ env.JOBS }}'"]],
  [
    "cmake --build build",
    "CMAKE_BUILD_PARALLEL_LEVEL",
    ["4", "1", "0", "true", "null", "''", "'${{ env.JOBS }}'"],
  ],
  ["npx eslint .", "ESLINT_CONCURRENCY", ["auto", "off", "4", "''", "true", "null"]],
] as const) {
  for (const value of values) {
    add("environment", run(command), { workflow: env(name, value, 0) });
    add("environment", run(command), { workflow: env(name, value, 0), job: env(name, "''", 4) });
    add("environment", run(command, env(name, value)), { job: env(name, "''", 4) });
    for (const setter of [
      `echo "${name}=${value}" >> "$GITHUB_ENV"`,
      `printf '%s\\n' "${name}=${value}" >> "\${GITHUB_ENV}"`,
      `echo "${name}=${value}" | tee -a "$GITHUB_ENV"`,
      `{ echo '${name}<<EOF'; echo ${value}; echo EOF; } >> "$GITHUB_ENV"`,
      `export ${name}=${value}`,
    ]) {
      add("environment", run(setter) + run(command));
      add("environment", run(`${setter}; ${command}`));
    }
  }
}

for (const runner of ["ubuntu-latest", "windows-latest"]) {
  for (const shell of ["bash", "sh", "pwsh", "cmd", "bash --noprofile {0}", "null", "true", "Bash", "''"]) {
    const yamlShell = shell.includes("{") ? quoted(shell) : shell;
    const commands = "nvm install 22 && npm test";
    add("shell", run(commands, `        shell: ${yamlShell}\n`), { runner });
    add("shell", run(commands), { runner, workflow: defaults("shell", yamlShell) });
    add("shell", run(commands), {
      runner,
      workflow: defaults("shell", "pwsh"),
      job: defaults("shell", yamlShell, 4),
    });
    add("shell", run(commands, "        shell: bash\n"), { runner, job: defaults("shell", yamlShell, 4) });
  }
}

const nodeSetup = uses("actions/setup-node@v4", "        with: {node-version: 22}\n");
for (const command of [
  "npm run lint",
  " npm run lint ",
  "\u00a0npm run lint",
  "npm run lint\u202f",
  "\u00a0npm run lint -- --fix\u00a0",
  "npm run lint --",
  "npm run lint--",
  "npm run lint -- --fix",
  "npm run lint-- --fix",
  "npm run lint --bad",
  "npm run lint -- --fix\r--quiet",
  "npm run lint -- --fix\u2028--quiet",
  "npm run lint --\u2028--quiet",
  "npm run lint -- --fix \u2028",
  "npm run lint -- --fix\n--quiet",
]) {
  add("npm-run", nodeSetup + run(command));
}
for (const [operator, whitespace] of [
  ["", "\u00a0"],
  ["", "\u202f"],
  ["-- ", "\u3000"],
  ["", "\uFEFF"],
  ["", "\u0085"],
]) {
  for (const move of ["cd", "pushd"]) {
    add("directory", run(`${move} ${operator}'${whitespace}sub${whitespace}'; npm run testsuite`));
  }
}

for (const gap of [" ", "\t", "\u00a0", "\u202f", "\u3000", "\uFEFF"]) {
  for (const prefix of [
    `${gap}echo `,
    `echo${gap}`,
    `command${gap}echo `,
    `command echo${gap}`,
    `builtin${gap}printf `,
    `FOO='space dir'${gap}echo `,
    `FOO=bar${gap}echo `,
    `if${gap}echo `,
  ]) {
    add("display", run(`${prefix}"sleep 30"`), { job: "    services: {redis: {image: redis}}\n" });
  }
}

const sha = "0123456789abcdef0123456789abcdef01234567";
for (const [action, old, threshold, runner, fields, commands] of [
  ["actions/setup-java", "v5.7", "v6.0.0", "ubuntu-latest", "", ""],
  ["hendrikmuhs/ccache-action", "v1.2.19", "v1.2.20", "windows-latest", "", ""],
  [
    "awalsh128/cache-apt-pkgs-action",
    "v1.3.0",
    "v1.3.1",
    "ubuntu-latest",
    "        with: {packages: jq}\n",
    "",
  ],
  [
    "taiki-e/install-action",
    "v2.37",
    "v2.38.0",
    "ubuntu-latest",
    "        with: {tool: nextest}\n",
    run("cargo nextest run"),
  ],
  ["mozilla-actions/sccache-action", "v0.0.5", "v0.0.6", "ubuntu-latest", "", run("cargo build")],
  ["Swatinem/rust-cache", "v2.9.1", "v2.9.2", "ubuntu-latest", "", run("cargo build")],
]) {
  const refs = [
    [old, ""],
    [threshold, ""],
    [old.toUpperCase(), ""],
    [old.split(".")[0]!, ""],
    [old.split(".").slice(0, 2).join("."), ""],
    ["v0", ""],
    ["v00.00.00", ""],
    ["v0000000000000000000000000000000000000001.0.0", ""],
    ["v1.0.0-rc1", ""],
    ["v" + "0".repeat(320) + "1.0.0", ""],
    ["v1.0.0+build", ""],
    ["v1.2.", ""],
    [` ${old}`, ""],
    [`${old} `, ""],
    [`${old}\n`, ""],
    [sha.slice(1), old],
    ["main", old],
    ...[
      old,
      old.toUpperCase(),
      `${action.toUpperCase()}@${old}`,
      `ratchet:${action}@${old}`,
      `ratchet: ${old}`,
      `pin ${old}`,
      `pin\t${old}`,
      `pin\u00a0${old}`,
      `pin\u202f${old}`,
      `Pin ${old}`,
      old + "\u00a0",
      "extra " + old,
    ].map((c) => [sha, c]),
  ];
  for (const [ref, comment] of refs) {
    add("cache-ref", uses(`${action}@${ref}`, fields, comment) + commands, { runner });
    add("cache-ref", uses(`${action.toUpperCase()}@${ref}`, fields, comment) + commands, { runner });
  }
}

for (const [action, command, input] of [
  ["actions/setup-node", "npm ci", "npm"],
  ["actions/setup-python", "pip install -r requirements.txt", "pip"],
  ["actions/setup-go", "go test ./...", "true"],
  ["actions/setup-java", "mvn test", "maven"],
  ["actions/setup-dotnet", "dotnet restore", "true"],
  ["ruby/setup-ruby", "bundle install", "true"],
  ["oven-sh/setup-bun", "bun install", "true"],
]) {
  for (const ref of ["v1", "v2.9", "v2-x", "v2_0", "v21", "V2", "v2é", "v3", sha, "'${{ matrix.ref }}'"]) {
    add("setup", uses(`${action}@${ref}`) + run(command));
    add("setup", uses(`${action.toUpperCase()}@${ref}`, `        with: {cache: ${input}}\n`) + run(command));
  }
}

interface Result {
  code: number;
  stderr: string;
  report: Record<string, unknown>;
}
const bloodOnlyRules = new Set([
  "missing-blood-cache",
  "prefer-reftable-checkout-for-many-refs",
  "prefer-submodule-filter-propagation",
]);
function result(code: number, stderr: string, stdout: string): Result {
  try {
    const report = JSON.parse(stdout);
    delete report.scannedAt;
    const skipped = report.measureCompleteness?.skippedGates;
    if (Array.isArray(skipped)) {
      report.measureCompleteness.skippedGates = skipped.filter((id) => !bloodOnlyRules.has(id));
    }
    // The in-process TS collectors can finish in different orders.
    if (Array.isArray(report.analysisWarnings)) {
      report.analysisWarnings.sort((a: unknown, b: unknown) =>
        JSON.stringify(a).localeCompare(JSON.stringify(b)),
      );
    }
    return { code, stderr, report };
  } catch {
    return { code, stderr, report: { stdout } };
  }
}

const tempRoot = join(tmpdir(), "opencode");
await mkdir(tempRoot, { recursive: true });
const workDir = await realpath(await mkdtemp(join(tempRoot, "shell-parity-")));
const args = [".", "--mode", "exploratory", "--format", "json"];
const mismatches: { index: number; channels: string[]; ts: Result; blood: Result }[] = [];
let next = 0;
try {
  await Promise.all(
    Array.from({ length: 8 }, async (_, lane) => {
      const cwd = join(workDir, String(lane));
      const workflow = join(cwd, ".github/workflows/check.yml");
      const pendingWorkflow = join(cwd, "check.yml.pending");
      const packageJson = (name: string, test: string) =>
        JSON.stringify({
          name,
          scripts: { testsuite: test, lint: "eslint ." },
          workspaces: name === "root" ? ["sub", "space dir"] : undefined,
          devDependencies: { jest: "30.0.0", eslint: "^9.0.0" },
        });
      const files = {
        "package.json": packageJson("root", "node --test"),
        "sub/package.json": packageJson("sub", "jest"),
        "space dir/package.json": packageJson("space-dir", "jest"),
        Makefile: "all:\n\t$(MAKE) -j4 build\nbuild:\n\techo build\n",
        "sub/Makefile": "all:\n\techo build\n",
        "requirements.txt": "requests==2.32.4\n",
        "go.mod": "module example.com/parity\n\ngo 1.24\n",
        "Cargo.toml": '[package]\nname = "parity"\nversion = "0.1.0"\nedition = "2024"\n',
      };
      await mkdir(join(cwd, ".github/workflows"), { recursive: true });
      await Promise.all(
        Object.entries(files).map(([path, body]) => Bun.write(join(cwd, path), body, { createPath: true })),
      );
      while (next < fixtures.length) {
        const index = next++;
        const fixture = fixtures[index]!;
        await writeFile(pendingWorkflow, fixture.workflow);
        await rename(pendingWorkflow, workflow);
        const child = Bun.spawn([bloodExe, ...args], {
          cwd,
          stdout: "pipe",
          stderr: "pipe",
          timeout: 15_000,
        });
        let stdout = "";
        let stderr = "";
        const [tsCode, bloodCode, bloodOut, bloodErr] = await Promise.all([
          runCli(args, cwd, {
            log: (text: string) => {
              stdout += `${text}\n`;
            },
            error: (text: string) => {
              stderr += `${text}\n`;
            },
          }),
          child.exited,
          new Response(child.stdout).text(),
          new Response(child.stderr).text(),
        ]);
        const ts = result(tsCode, stderr, stdout);
        const blood = result(bloodCode, bloodErr, bloodOut);
        if (!isDeepStrictEqual(ts, blood)) {
          const channels = [...new Set([...Object.keys(ts.report), ...Object.keys(blood.report)])].filter(
            (key) => !isDeepStrictEqual(ts.report[key], blood.report[key]),
          );
          if (ts.code !== blood.code) channels.push("exit");
          if (ts.stderr !== blood.stderr) channels.push("stderr");
          mismatches.push({ index, channels, ts, blood });
        }
      }
    }),
  );

  for (const { index, channels, ts, blood } of mismatches.sort((a, b) => a.index - b.index)) {
    const pick = (side: Result, other: Result) => ({
      code: side.code,
      stderr: side.stderr,
      report: Object.fromEntries(
        channels
          .filter((channel) => channel in side.report)
          .map((channel) => {
            const a = side.report[channel];
            const b = other.report[channel];
            if (Array.isArray(a) && Array.isArray(b)) {
              const unmatched = a.filter((entry) => !b.some((match) => isDeepStrictEqual(entry, match)));
              if (unmatched.length > 0) return [channel, unmatched];
            }
            return [channel, a];
          }),
      ),
    });
    console.log(
      JSON.stringify({ index, ...fixtures[index], channels, ts: pick(ts, blood), blood: pick(blood, ts) }),
    );
  }
  const counts = fixtures.reduce<Record<string, number>>((totals, { family }) => {
    totals[family] = (totals[family] ?? 0) + 1;
    return totals;
  }, {});
  console.error(`${fixtures.length} workflows (${JSON.stringify(counts)}); ${mismatches.length} differences`);
  process.exitCode = Number(mismatches.length > 0);
} finally {
  await rm(workDir, { recursive: true, force: true });
}
