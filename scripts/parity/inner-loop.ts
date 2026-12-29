import { deepStrictEqual, equal, ok } from "node:assert/strict";
import {
  appendFileSync,
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";

const rule = "prefer-inner-loop-checks";
const repository = "fixture/private-repo";
const server = "https://github.com";
const api = "https://api.github.com";
const token = "fixture-token";
const workflow = ".github/workflows/ci.yml";
const skill = ".agents/skills/validate/SKILL.md";
const policy = "Before opening a PR, run `bun run lint`.";
const steps = `      - uses: actions/checkout@v4
      - run: bun install --frozen-lockfile
      - run: bun run lint`;
const dayMs = 86_400_000;

type Reply = { body: unknown; status?: number; rawBody?: string };
type Fixtures = Record<string, Reply>;

function respond(url: string, authorization: string | null, accept: string | null): Reply {
  const parsed = new URL(url);
  appendFileSync(process.env.INNER_LOOP_LOG!, `${url}\n`);
  equal(parsed.origin, process.env.GITHUB_API_URL!.replace(/\/api\/v3$/, ""));
  equal(authorization, `Bearer ${token}`);
  equal(accept, "application/vnd.github+json");
  const fixtures: Fixtures = JSON.parse(readFileSync(process.env.INNER_LOOP_FIXTURES!, "utf8"));
  const reply = fixtures[`${parsed.pathname}${parsed.search}`];
  ok(reply, `Unexpected API request: ${url}`);
  return reply;
}

function body(reply: Reply): string {
  return reply.rawBody ?? JSON.stringify(reply.body);
}

function mockFetch() {
  globalThis.fetch = (async (input: Request | string | URL, init?: RequestInit) => {
    equal(init?.redirect, "error");
    equal(init?.method ?? "GET", "GET");
    const headers = new Headers(init?.headers);
    const reply = respond(String(input), headers.get("authorization"), headers.get("accept"));
    return new Response(body(reply), { status: reply.status ?? 200 });
  }) as typeof fetch;
}

function mockCurl(args: string[]) {
  equal(args[0], "--disable", "curl must ignore ambient config files");
  const headers = new Headers();
  let writeOut = "";
  for (let i = 0; i < args.length - 1; i++) {
    if (args[i] === "--header") {
      const [key, value] = args[++i].split(/:\s+/, 2);
      headers.append(key, value);
    } else if (args[i] === "--write-out") {
      writeOut = args[++i];
    }
    ok(!["--location", "-L"].includes(args[i]), "curl must not follow redirects");
  }
  const reply = respond(args.at(-1)!, headers.get("authorization"), headers.get("accept"));
  const status = reply.status ?? 200;
  if (status >= 400 && args.includes("--fail")) {
    process.exitCode = 22;
  } else {
    process.stdout.write(body(reply));
  }
  process.stdout.write(writeOut.replaceAll("\\n", "\n").replaceAll("%{http_code}", String(status)));
}

function localDay(date: number, timeZone: string): string {
  const fields = new Intl.DateTimeFormat("en", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type: string) => fields.find((field) => field.type === type)!.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function completedDays(today: string): string[] {
  const days: string[] = [];
  for (let time = Date.parse(today) - dayMs; days.length < 5; time -= dayMs) {
    const date = new Date(time);
    if (date.getUTCDay() !== 0 && date.getUTCDay() !== 6) {
      days.unshift(date.toISOString().slice(0, 10));
    }
  }
  return days;
}

type Run = {
  id: number;
  path: string;
  status: string;
  event: string;
  created_at: string;
};
type Scenario = {
  name: string;
  args?: string[];
  env?: Record<string, string>;
  workspaceLink?: boolean;
  policy?: string;
  skill?: string;
  settings?: unknown;
  steps?: string;
  jobEntries?: string;
  scripts?: Record<string, unknown>;
  runCount?: number;
  activeDays?: number;
  editRuns?: (runs: Run[]) => void;
  sinceTimeZone?: string;
  earlyUtc?: boolean;
  totalRuns?: number;
  pageTwo?: number;
  setupMs?: number;
  jobs?: "duplicate-step" | "duplicate-job" | "incomplete-list" | "fractional-total";
  repo?: unknown;
  error?: {
    at: "repo" | "runs" | "jobs";
    status?: number;
    rawBody?: string;
  };
  requests: string[];
  expected?: string;
};

const scenarios: Scenario[] = [
  {
    name: "exact thresholds (100 runs, 3 days, 60s)",
    requests: ["repo", "runs", "jobs"],
    expected: "20.0 repository workflow runs/day across 3 active days; recognized setup 60s",
  },
  {
    name: "bounded history",
    totalRuns: 201,
    requests: ["repo", "runs", "jobs"],
    expected: "at least 20.0 repository workflow runs/day across at least 3 active days",
  },
  {
    name: "two pages within request budget",
    runCount: 99,
    pageTwo: 1,
    totalRuns: 100,
    requests: ["repo", "runs", "page2", "jobs"],
    expected: "20.0 repository workflow runs/day",
  },
  {
    name: "executable Claude command hook",
    skill: "",
    settings: {
      hooks: {
        Stop: [{ hooks: [{ type: "command", command: "bun run lint" }] }],
      },
    },
    requests: ["repo", "runs", "jobs"],
    expected: ".claude/settings.json",
  },
  {
    name: "workspace realpath alias",
    workspaceLink: true,
    requests: ["repo", "runs", "jobs"],
    expected: "recognized setup 60s",
  },
  {
    name: "enterprise API origin",
    env: {
      GITHUB_SERVER_URL: "https://github.fixture.invalid:8443",
      GITHUB_API_URL: "https://github.fixture.invalid:8443/api/v3",
    },
    requests: ["repo", "runs", "jobs"],
    expected: "recognized setup 60s",
  },
  {
    name: "runs assigned to their local dates",
    env: { TZ: "Pacific/Honolulu" },
    sinceTimeZone: "Pacific/Honolulu",
    earlyUtc: true,
    requests: ["repo", "runs", "jobs"],
    expected: "(Pacific/Honolulu): 20.0 repository workflow runs/day across 3 active days",
  },
  {
    name: "below frequency threshold",
    runCount: 99,
    requests: ["repo", "runs"],
  },
  {
    name: "below active days threshold",
    activeDays: 2,
    requests: ["repo", "runs"],
  },
  {
    name: "below setup threshold before rounding",
    setupMs: 59_750,
    requests: ["repo", "runs", "jobs"],
  },
  {
    name: "schedule/manual runs excluded",
    editRuns: (runs) => {
      runs[0].event = "schedule";
      runs[1].event = "workflow_dispatch";
    },
    requests: ["repo", "runs"],
  },
  {
    name: "duplicate run IDs excluded",
    editRuns: (runs) => {
      runs[0].id = runs[1].id;
    },
    requests: ["repo", "runs"],
  },
  {
    name: "unsafe run ID rejected",
    editRuns: (runs) => {
      runs[0].id = Number.MAX_SAFE_INTEGER + 1;
    },
    requests: ["repo", "runs"],
  },
  {
    name: "fractional run count rejected",
    totalRuns: 100.5,
    requests: ["repo", "runs"],
  },
  {
    name: "queued candidate runs are not representative",
    editRuns: (runs) => {
      for (const run of runs) run.status = "queued";
    },
    requests: ["repo", "runs"],
  },
  {
    name: "today and weekend excluded",
    editRuns: (runs) => {
      const today = localDay(Date.now(), "UTC");
      const date = new Date(`${today}T12:00:00Z`);
      runs[0].created_at = date.toISOString();
      date.setUTCDate(date.getUTCDate() - date.getUTCDay());
      runs[1].created_at = date.toISOString();
    },
    requests: ["repo", "runs"],
  },
  {
    name: "explicit public excludes telemetry",
    args: ["--assume-visibility", "public"],
    requests: [],
  },
  {
    name: "workflow-only skips the repository rule",
    args: ["--workflow-only"],
    requests: [],
  },
  {
    name: "repository-only hides workflow-located findings",
    args: ["--repository-only"],
    requests: ["repo", "runs", "jobs"],
  },
  {
    name: "private override still needs API confirmation",
    args: ["--assume-visibility", "private"],
    repo: { private: false, full_name: repository },
    requests: ["repo"],
  },
  {
    name: "repository metadata name mismatch",
    repo: { private: true, full_name: "other/other" },
    requests: ["repo"],
  },
  {
    name: "Actions context required",
    env: { GITHUB_ACTIONS: "false" },
    requests: [],
  },
  {
    name: "missing token",
    env: { GH_TOKEN: "", GITHUB_TOKEN: "" },
    requests: [],
  },
  {
    name: "untrusted API origin",
    env: { GITHUB_API_URL: "https://untrusted.fixture.invalid" },
    requests: [],
  },
  {
    name: "checkout origin mismatch",
    env: { GITHUB_REPOSITORY: "other/other" },
    requests: [],
  },
  { name: "invalid timezone", env: { TZ: "Invalid/Fixture" }, requests: [] },
  { name: "HTML-commented policy", policy: `<!-- ${policy} -->`, requests: [] },
  {
    name: "Japanese submission timing",
    policy: "PR前に `bun run lint` を実行する",
    requests: ["repo", "runs", "jobs"],
    expected: "recognized setup 60s",
  },
  { name: "missing operational evidence", skill: "", requests: [] },
  {
    name: "hook that prints a command",
    skill: "",
    settings: {
      hooks: {
        Stop: [{ hooks: [{ type: "command", command: "echo 'bun run lint'" }] }],
      },
    },
    requests: [],
  },
  {
    name: "mixed lint and tests",
    steps: `${steps}\n      - run: bun test`,
    requests: [],
  },
  {
    name: "unknown step shell",
    steps: `${steps}\n        shell: python`,
    requests: [],
  },
  {
    name: "unknown action",
    steps: `${steps}\n      - uses: owner/action@v1`,
    requests: [],
  },
  {
    name: "conditional job",
    jobEntries: "    if: github.event_name == 'push'\n",
    requests: [],
  },
  {
    name: "matrix job",
    jobEntries: "    strategy:\n      matrix:\n        node: [22, 24]\n",
    requests: [],
  },
  {
    name: "lifecycle script",
    scripts: { lint: "oxlint .", prelint: "echo setup" },
    requests: [],
  },
  {
    name: "empty lifecycle script does not exclude lint",
    scripts: { lint: "oxlint .", prelint: "" },
    requests: ["repo", "runs", "jobs"],
    expected: "recognized setup 60s",
  },
  {
    name: "help flag via script",
    scripts: { lint: "oxlint --help" },
    requests: [],
  },
  {
    name: "leading whitespace in package script",
    scripts: { lint: " oxlint ." },
    requests: [],
  },
  {
    name: "tab separator in tool wrapper",
    scripts: { lint: "bunx\toxlint ." },
    requests: ["repo", "runs", "jobs"],
    expected: "recognized setup 60s",
  },
  {
    name: "unauthorized API",
    error: { at: "repo", status: 403 },
    requests: ["repo"],
  },
  {
    name: "runs endpoint returns malformed JSON",
    error: { at: "runs", rawBody: "{broken" },
    requests: ["repo", "runs"],
  },
  {
    name: "metadata endpoint must return JSON rather than YAML",
    error: { at: "repo", rawBody: `private: true\nfull_name: ${repository}\n` },
    requests: ["repo"],
  },
  {
    name: "jobs endpoint returns redirect with valid body",
    error: { at: "jobs", status: 302 },
    requests: ["repo", "runs", "jobs"],
  },
  {
    name: "incomplete job listing",
    jobs: "incomplete-list",
    requests: ["repo", "runs", "jobs"],
  },
  {
    name: "fractional job count rejected",
    jobs: "fractional-total",
    requests: ["repo", "runs", "jobs"],
  },
  {
    name: "duplicate job names",
    jobs: "duplicate-job",
    requests: ["repo", "runs", "jobs"],
  },
  {
    name: "duplicate setup step names",
    jobs: "duplicate-step",
    requests: ["repo", "runs", "jobs"],
  },
];

function telemetry(scenario: Scenario, today: string) {
  const days = completedDays(today);
  const since = new Date(Date.parse(days[0]) - dayMs).toISOString();
  const runsFor = (count: number, start: number): Run[] =>
    Array.from({ length: count }, (_, i) => ({
      id: start + i,
      path: workflow,
      status: "completed",
      event: ["push", "pull_request", "merge_group"][i % 3],
      created_at: scenario.earlyUtc
        ? new Date(Date.parse(days[i % 3]) + dayMs + 60_000).toISOString()
        : `${days[i % (scenario.activeDays ?? 3)]}T12:00:00Z`,
    }));
  const runs = runsFor(scenario.runCount ?? 100, 1);
  scenario.editRuns?.(runs);
  const pageTwo = runsFor(scenario.pageTwo ?? 0, runs.length + 1);
  const representative = [...runs, ...pageTwo].sort(
    (a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id,
  )[0];
  const started = "2026-01-01T00:00:00.000Z";
  const setup = [
    { name: "Run actions/checkout@v4", elapsed: 15_000 },
    {
      name: "Run bun install --frozen-lockfile",
      elapsed: (scenario.setupMs ?? 60_000) - 15_000,
    },
  ].map(({ name, elapsed }) => ({
    name,
    status: "completed",
    conclusion: "success",
    started_at: started,
    completed_at: new Date(Date.parse(started) + elapsed).toISOString(),
  }));
  if (scenario.jobs === "duplicate-step") setup.push(setup[0]);
  const job = {
    name: "lint",
    status: "completed",
    conclusion: "success",
    steps: setup,
  };
  const totalRuns = scenario.totalRuns ?? runs.length;
  const root = `${scenario.env?.GITHUB_API_URL?.endsWith("/api/v3") ? "/api/v3" : ""}/repos/${repository}`;
  const query = `created=${encodeURIComponent(`>=${since}`)}&per_page=100`;
  const routes = {
    repo: root,
    runs: `${root}/actions/runs?${query}&page=1`,
    page2: `${root}/actions/runs?${query}&page=2`,
    jobs: `${root}/actions/runs/${representative.id}/jobs?per_page=100&filter=latest`,
  };
  const fixtures: Fixtures = {
    [routes.repo]: {
      body: scenario.repo ?? { private: true, full_name: repository },
    },
    [routes.runs]: { body: { total_count: totalRuns, workflow_runs: runs } },
    [routes.page2]: {
      body: { total_count: totalRuns, workflow_runs: pageTwo },
    },
    [routes.jobs]: {
      body: {
        total_count:
          scenario.jobs === "duplicate-job" || scenario.jobs === "incomplete-list"
            ? 2
            : scenario.jobs === "fractional-total"
              ? 1.5
              : 1,
        jobs: scenario.jobs === "duplicate-job" ? [job, job] : [job],
      },
    },
  };
  if (scenario.error) Object.assign(fixtures[routes[scenario.error.at]], scenario.error);
  return { fixtures, routes };
}

function runParity(tsRoot: string, executable: string) {
  ok(
    tsRoot && executable && isAbsolute(tsRoot) && isAbsolute(executable),
    "Usage: bun scripts/parity/inner-loop.ts <absolute-ts-root> <absolute-blood-executable>",
  );
  const temp = realpathSync(mkdtempSync(join(tmpdir(), "inner-loop-parity-")));
  try {
    const git = Bun.which("git");
    ok(git, "git is required");
    symlinkSync(git, join(temp, "git"));
    const shellQuote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
    const curl = join(temp, "curl");
    writeFileSync(
      curl,
      `#!/bin/sh\nexec ${shellQuote(process.execPath)} --no-install ${shellQuote(import.meta.path)} --mock-curl "$@"\n`,
    );
    chmodSync(curl, 0o755);
    let failures = 0;
    for (const [index, scenario] of scenarios.entries()) {
      const repo = join(temp, `repo-${index}`);
      const write = (path: string, text: string) => {
        mkdirSync(dirname(join(repo, path)), { recursive: true });
        writeFileSync(join(repo, path), text);
      };
      write("AGENTS.md", scenario.policy ?? policy);
      write(skill, scenario.skill ?? "Run `bun run lint` before submitting.");
      if (scenario.settings) write(".claude/settings.json", JSON.stringify(scenario.settings));
      write("package.json", JSON.stringify({ scripts: scenario.scripts ?? { lint: "oxlint ." } }));
      write(
        workflow,
        `name: Checks\non: pull_request\njobs:\n  lint:\n    runs-on: ubuntu-latest\n${scenario.jobEntries ?? ""}    steps:\n${scenario.steps ?? steps}\n`,
      );
      const env = {
        PATH: temp,
        HOME: temp,
        GIT_CONFIG_NOSYSTEM: "1",
        GITHUB_ACTIONS: "true",
        GH_TOKEN: token,
        GITHUB_REPOSITORY: repository,
        GITHUB_WORKSPACE: scenario.workspaceLink ? `${repo}-link` : repo,
        GITHUB_SERVER_URL: server,
        GITHUB_API_URL: api,
        TZ: "UTC",
        ...scenario.env,
      };
      if (scenario.workspaceLink) symlinkSync(repo, env.GITHUB_WORKSPACE);
      for (const command of [
        ["git", "init", "--quiet", "--template="],
        ["git", "remote", "add", "origin", `${env.GITHUB_SERVER_URL}/${repository}.git`],
      ]) {
        const result = Bun.spawnSync(command, { cwd: repo, env });
        equal(result.exitCode, 0, result.stderr.toString());
      }
      const { fixtures, routes } = telemetry(scenario, localDay(Date.now(), scenario.sinceTimeZone ?? "UTC"));
      const fixturePath = join(repo, ".git", "fixtures.json");
      writeFileSync(fixturePath, JSON.stringify(fixtures));
      let reference: unknown;
      for (const [name, command] of [
        [
          "TypeScript",
          [process.execPath, "--no-install", "--preload", import.meta.path, join(tsRoot, "src/cli.ts")],
        ],
        ["Blood", [executable]],
      ] as const) {
        const log = join(repo, ".git", `${name}.requests`);
        writeFileSync(log, "");
        const result = Bun.spawnSync(
          [...command, repo, "--format", "json", "--findings-only", "--exit-zero", ...(scenario.args ?? [])],
          {
            cwd: repo,
            env: {
              ...env,
              INNER_LOOP_FIXTURES: fixturePath,
              INNER_LOOP_LOG: log,
              INNER_LOOP_PRELOAD: name === "TypeScript" ? "1" : "",
            },
          },
        );
        try {
          equal(result.exitCode, 0, result.stderr.toString());
          const findings = JSON.parse(result.stdout.toString()).filter(
            (item: { ruleId: string }) => item.ruleId === rule,
          );
          const expectedRequests = scenario.requests.map((key) => {
            const origin = env.GITHUB_API_URL.replace(/\/api\/v3$/, "");
            return `${origin}${routes[key as keyof typeof routes]}`;
          });
          deepStrictEqual(
            readFileSync(log, "utf8").trim().split("\n").filter(Boolean),
            expectedRequests,
            "API requests",
          );
          equal(findings.length, scenario.expected ? 1 : 0, "finding count");
          if (scenario.expected) {
            ok(findings[0].message.includes(scenario.expected), findings[0].message);
            equal(findings[0].severity, "warning");
            equal(findings[0].confidence, "medium");
            equal(findings[0].score, 35);
            deepStrictEqual(findings[0].location, {
              path: workflow,
              line: 4,
              column: 3,
            });
          }
          if (name === "TypeScript") reference = findings;
          else if (reference !== undefined) deepStrictEqual(findings, reference, "finding parity");
          console.log(`${scenario.name}: ${name} passed`);
        } catch (error) {
          failures++;
          console.error(`${scenario.name}: ${name}:`, error instanceof Error ? error.message : error);
        }
      }
    }
    equal(failures, 0, `${failures} CLI checks failed`);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (process.env.INNER_LOOP_PRELOAD === "1") {
  mockFetch();
} else if (process.argv[2] === "--mock-curl") {
  mockCurl(process.argv.slice(3));
} else {
  runParity(process.argv[2], process.argv[3]);
}
