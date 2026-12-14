import { afterEach, expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker } from "./helpers.ts";

const tempDirs = createTempDirTracker();
afterEach(async () => {
  await tempDirs.cleanup();
});

async function reportFor(steps: string, files: Record<string, string> = {}, services = "") {
  const root = await tempDirs.create("apl-app-audit-");
  const entries = {
    ".github/workflows/ci.yml": `name: CI\non: push\njobs:\n  test:\n    runs-on: ubuntu-latest\n${services}    steps:\n${steps}\n`,
    ...files,
  };
  for (const [name, text] of Object.entries(entries)) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await writeFile(path.join(root, name), text);
  }
  return analyzeRepository({ cwd: root, targetPath: ".", topCount: 50, mode: "exploratory" });
}

for (const version of ["7.0.8", "7.1.5", "7.2.0", "8.0.0", "8.1.0"]) {
  test(`Rails milestone scope: ${version}`, async () => {
    const report = await reportFor("      - run: bundle exec rspec", {
      Gemfile: `source 'https://rubygems.org'\ngem 'rails', '~> ${version}'\n`,
    });
    expect(report.findings.some((f) => f.ruleId === "prefer-rails-performance-milestone")).toBe(
      version.startsWith("7.0") || version.startsWith("7.1"),
    );
  });
}

for (const duplicates of [false, true]) {
  test(`checkout separates install groups, duplicates=${duplicates}`, async () => {
    const install = "      - run: uv sync --locked\n";
    const report = await reportFor(
      `${
        install + (duplicates ? install : "")
      }      - uses: actions/checkout@v4\n        with:\n          ref: '\${{ github.event.pull_request.base.sha }}'\n${
        install
      }${duplicates ? install : ""}`,
    );
    expect(report.findings.filter((f) => f.ruleId === "repeated-install-in-same-job")).toHaveLength(
      duplicates ? 2 : 0,
    );
  });
}

for (const [image, pgdata, expected] of [
  ["postgres:17-alpine", "", "--tmpfs /var/lib/postgresql/data"],
  ["postgres:18", "", "--tmpfs /var/lib/postgresql"],
  ["postgres:19", "", "--tmpfs /var/lib/postgresql"],
  ["postgres:18", "/custom/data", "--tmpfs /custom/data"],
  ["postgres:latest", "", "verified data directory"],
  ["bitnami/postgresql:18", "", "--tmpfs /bitnami/postgresql"],
  ["postgres:18", "${{ vars.PGDATA }}", "resolved PGDATA"],
] as const) {
  test(`PostgreSQL advice: ${image}, ${pgdata}`, async () => {
    const report = await reportFor(
      "      - run: echo tests",
      {},
      `    services:\n      postgres:\n        image: ${image}\n${pgdata ? `        env:\n          PGDATA: '${pgdata}'\n` : ""}`,
    );
    const finding = report.findings.find((f) => f.ruleId === "db-io-reduce");
    expect(finding).toBeDefined();
    expect(finding?.suggestion).toContain(expected);
    expect(finding?.suggestion).toContain("fsync=off in postgresql.conf");
    expect(finding?.suggestion).not.toContain("PGOPTIONS:");
    expect(finding?.aiHandoff).toContain("not postgres server arguments");
  });
}

for (const [build, source, history] of [
  ["", 'fn main() { run(&["git", "describe", "--tags"]); }', true],
  ["", "fn main() {}", false],
  ["build = false", 'fn main() { run(&["git", "describe"]); }', false],
  ["", '// run(&["git", "describe"]);\nfn main() {}', false],
  ['build = "version.rs"', 'fn main() { run(&["git", "describe"]); }', true],
] as const) {
  test(`Cargo Git evidence: ${build}, ${source}`, async () => {
    const report = await reportFor(
      "      - uses: actions/checkout@v4\n        with:\n          fetch-depth: 0\n      - run: cargo test\n      - uses: docker/build-push-action@v6\n        with:\n          context: .",
      {
        "Cargo.toml": `[package]\nname = "sample"\nversion = "0.1.0"\n${build}\n`,
        [build.includes("version.rs") ? "version.rs" : "build.rs"]: source,
        Dockerfile: "FROM rust:1\nCOPY . .\nRUN cargo build\n",
        ".dockerignore": "target\n",
        ".git/HEAD": "ref: refs/heads/main\n",
        "node_modules/example/index.js": "",
      },
    );
    expect(report.findings.some((f) => f.ruleId === "deep-checkout-without-need")).toBe(!history);
    const ignore = report.findings.find(
      (f) => f.ruleId === "dockerignore-misses-noisy-build-context-paths",
    );
    expect(ignore).toBeDefined();
    expect(ignore?.message).toContain("`node_modules`");
    expect(ignore?.message.includes("`.git`")).toBe(!history);
  });
}

const composeUp = "      - run: docker compose up -d";

for (const [name, compose, expected] of [
  [
    "tmpfs key",
    "services:\n  db:\n    image: postgres:17\n    tmpfs:\n      - /var/lib/postgresql/data\n",
    false,
  ],
  [
    "tmpfs long volume syntax",
    "services:\n  db:\n    image: mongo:8\n    volumes:\n      - type: tmpfs\n        target: /data/db\n",
    false,
  ],
  [
    "mysql command flag",
    "services:\n  db:\n    image: mysql:8\n    command: --innodb_flush_log_at_trx_commit=2\n",
    false,
  ],
  [
    "postgres command flag",
    "services:\n  db:\n    image: postgres:17\n    command: ['postgres', '-c', 'fsync=off']\n",
    false,
  ],
  ["postgres without optimization", "services:\n  db:\n    image: postgres:17\n", true],
  ["mongodb without optimization", "services:\n  db:\n    image: mongo:8\n", true],
  ["non-database service only", "services:\n  web:\n    image: node:22\n", false],
] as const) {
  test(`compose file inspection: ${name}`, async () => {
    const report = await reportFor(composeUp, { "compose.yml": compose });
    const findings = report.findings.filter((finding) => finding.ruleId === "db-io-reduce");
    expect(findings.length > 0).toBe(expected);
  });
}

for (const [name, compose] of [
  ["unresolved image", "services:\n  db:\n    image: ${DB_IMAGE}\n"],
  ["extends", "services:\n  db:\n    image: postgres:17\n  app:\n    extends: base\n"],
  ["include", "include:\n  - other.yml\nservices:\n  db:\n    image: mongo:8\n"],
] as const) {
  test(`compose ${name} keeps the hint fallback`, async () => {
    const report = await reportFor("      - run: docker compose up -d postgres", {
      "compose.yml": compose,
    });
    expect(report.findings.some((candidate) => candidate.ruleId === "db-io-reduce")).toBe(true);
  });
}

test("compose file findings name the service and the resolved file", async () => {
  const report = await reportFor(composeUp, {
    "compose.yml": "services:\n  database:\n    image: postgres:17\n",
  });
  const finding = report.findings.find((candidate) => candidate.ruleId === "db-io-reduce");
  expect(finding?.message).toContain('"database"');
  expect(finding?.suggestion).toContain("tmpfs: /var/lib/postgresql/data");
  expect(finding?.suggestion).toContain("compose.yml");
});

test("compose file is resolved through -f and working-directory", async () => {
  const report = await reportFor(
    "      - run: docker compose -f db.yml up -d\n        working-directory: infra",
    { "infra/db.yml": "services:\n  mongo:\n    image: mongo:8\n" },
  );
  const finding = report.findings.find((candidate) => candidate.ruleId === "db-io-reduce");
  expect(finding?.suggestion).toContain("infra/db.yml");
  expect(finding?.suggestion).toContain("tmpfs: /data/db");
});

test("compose tmpfs suppresses the command-text hint", async () => {
  const report = await reportFor("      - run: docker compose up -d postgres", {
    "compose.yml":
      "services:\n  postgres:\n    image: postgres:17\n    tmpfs:\n      - /var/lib/postgresql/data\n",
  });
  expect(report.findings.some((candidate) => candidate.ruleId === "db-io-reduce")).toBe(false);
});

test("compose profiles only count when the invocation enables them", async () => {
  const compose = "services:\n  db:\n    image: postgres:17\n    profiles: [db]\n";
  const inactive = await reportFor("      - run: docker compose up -d postgres", {
    "compose.yml": compose,
  });
  expect(inactive.findings.some((candidate) => candidate.ruleId === "db-io-reduce")).toBe(false);

  const active = await reportFor("      - run: docker compose --profile db up -d postgres", {
    "compose.yml": compose,
  });
  expect(active.findings.some((candidate) => candidate.ruleId === "db-io-reduce")).toBe(true);
});

const composeFinding = (report: Awaited<ReturnType<typeof reportFor>>) =>
  report.findings.filter((finding) => finding.ruleId === "db-io-reduce");

test("compose false positive: a service named postgres that is not a database", async () => {
  const report = await reportFor("      - run: docker compose up -d postgres", {
    "compose.yml": "services:\n  postgres:\n    image: node:22\n",
  });
  expect(composeFinding(report)).toHaveLength(0);
});

test("compose false positive: extends on an unrelated service", async () => {
  const report = await reportFor("      - run: docker compose up -d postgres", {
    "compose.yml":
      "services:\n  db:\n    image: postgres:17\n    tmpfs:\n      - /var/lib/postgresql/data\n  app:\n    extends: base\n",
  });
  expect(composeFinding(report)).toHaveLength(0);
});

test("compose false positive: a database service that is not started", async () => {
  const report = await reportFor("      - run: docker compose up -d web", {
    "compose.yml": "services:\n  web:\n    image: node:22\n  db:\n    image: postgres:17\n",
  });
  expect(composeFinding(report)).toHaveLength(0);
});

test("compose false positive: --no-deps keeps dependencies out", async () => {
  const report = await reportFor("      - run: docker compose up --no-deps -d web", {
    "compose.yml":
      "services:\n  web:\n    image: node:22\n    depends_on:\n      - db\n  db:\n    image: postgres:17\n",
  });
  expect(composeFinding(report)).toHaveLength(0);
});

test("compose false negative: default docker-compose.yml is discovered", async () => {
  const report = await reportFor("      - run: docker compose up -d", {
    "docker-compose.yml": "services:\n  db:\n    image: mongo:8\n",
  });
  expect(composeFinding(report)).toHaveLength(1);
});

test("compose false negative: scalar tmpfs form", async () => {
  const report = await reportFor("      - run: docker compose up -d", {
    "compose.yml":
      "services:\n  db:\n    image: postgres:17\n    tmpfs: /var/lib/postgresql/data\n",
  });
  expect(composeFinding(report)).toHaveLength(0);
});

test("compose false negative: mysql command as a list", async () => {
  const report = await reportFor("      - run: docker compose up -d", {
    "compose.yml":
      'services:\n  db:\n    image: mysql:8\n    command: ["mysqld", "--innodb_flush_log_at_trx_commit=2"]\n',
  });
  expect(composeFinding(report)).toHaveLength(0);
});

test("compose false negative: an override file can add tmpfs", async () => {
  const report = await reportFor(
    "      - run: docker compose -f compose.yml -f override.yml up -d",
    {
      "compose.yml": "services:\n  db:\n    image: postgres:17\n",
      "override.yml": "services:\n  db:\n    tmpfs:\n      - /var/lib/postgresql/data\n",
    },
  );
  expect(composeFinding(report)).toHaveLength(0);
});

test("compose false negative: a started dependency is inspected", async () => {
  const report = await reportFor("      - run: docker compose up -d web", {
    "compose.yml":
      "services:\n  web:\n    image: node:22\n    depends_on:\n      - db\n  db:\n    image: postgres:17\n",
  });
  const findings = composeFinding(report);
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain('"db"');
});

test("compose false negative: an anonymous volume is not tmpfs", async () => {
  const report = await reportFor("      - run: docker compose up -d", {
    "compose.yml": "services:\n  db:\n    image: mysql:8\n    volumes:\n      - /var/lib/mysql\n",
  });
  expect(composeFinding(report)).toHaveLength(1);
});

test("compose false negative: tmpfs on another service does not exempt the database", async () => {
  const report = await reportFor("      - run: docker compose up -d", {
    "compose.yml":
      "services:\n  web:\n    image: node:22\n    tmpfs:\n      - /tmp\n  db:\n    image: postgres:17\n",
  });
  expect(composeFinding(report)).toHaveLength(1);
});

for (const [image, expected] of [
  ["mariadb:11", "--tmpfs /var/lib/mysql"],
  ["bitnami/mariadb:11", "--tmpfs /bitnami/mariadb"],
  ["timescale/timescaledb:latest-pg17", "--tmpfs /var/lib/postgresql/data"],
  ["pgvector/pgvector:pg18", "--tmpfs /var/lib/postgresql"],
  ["pgvector/pgvector:pg17", "--tmpfs /var/lib/postgresql/data"],
  ["supabase/postgres:15.8", "--tmpfs /var/lib/postgresql/data"],
] as const) {
  test(`RDB family service advice: ${image}`, async () => {
    const report = await reportFor(
      "      - run: echo tests",
      {},
      `    services:\n      db:\n        image: ${image}\n`,
    );
    const finding = report.findings.find((candidate) => candidate.ruleId === "db-io-reduce");
    expect(finding).toBeDefined();
    expect(finding?.suggestion).toContain(expected);
  });
}

test("compose resolves a cd directory in the step script", async () => {
  const report = await reportFor(
    "      - run: |\n          cd docker\n          docker compose up -d",
    { "docker/docker-compose.yml": "services:\n  db:\n    image: postgres:17\n" },
  );
  const findings = composeFinding(report);
  expect(findings).toHaveLength(1);
  expect(findings[0]?.suggestion).toContain("docker/docker-compose.yml");
});

test("compose prefers the cd directory over an unrelated root file", async () => {
  const report = await reportFor(
    "      - run: |\n          cd docker\n          docker compose up -d",
    {
      "docker/docker-compose.yml":
        "services:\n  db:\n    image: postgres:17\n    tmpfs:\n      - /var/lib/postgresql/data\n",
      "compose.yml": "services:\n  db:\n    image: postgres:17\n",
    },
  );
  expect(composeFinding(report)).toHaveLength(0);
});

test("compose findings are deduplicated within a step", async () => {
  const report = await reportFor(
    "      - run: |\n          docker compose up -d db\n          docker compose up -d db",
    { "compose.yml": "services:\n  db:\n    image: postgres:17\n" },
  );
  expect(composeFinding(report)).toHaveLength(1);
});

test("compose detects database images from other registries", async () => {
  const report = await reportFor("      - run: docker compose up -d", {
    "compose.yml": "services:\n  db:\n    image: ghcr.io/immich-app/postgres:14\n",
  });
  expect(composeFinding(report)).toHaveLength(1);
});

test("service options with --mount type=tmpfs count as optimized", async () => {
  const report = await reportFor(
    "      - run: echo tests",
    {},
    "    services:\n      pgsql:\n        image: postgres:15\n        options: --mount type=tmpfs,destination=/var/lib/postgresql/data\n",
  );
  expect(composeFinding(report)).toHaveLength(0);
});

for (const [image, expected] of [
  ["clickhouse/clickhouse-server:24", "--tmpfs /var/lib/clickhouse"],
  ["cockroachdb/cockroach:latest", "--tmpfs /cockroach/cockroach-data"],
  ["minio/minio:latest", "--tmpfs /data"],
  ["apache/kafka:3.9", "--tmpfs /tmp/kraft-combined-logs"],
  ["confluentinc/cp-kafka:7.9", "--tmpfs /var/lib/kafka/data"],
  ["wurstmeister/kafka:2.13", "--tmpfs /kafka/kafka-logs"],
  ["bitnami/kafka:3.9", "--tmpfs /bitnami/kafka"],
  ["rabbitmq:3-management", "--tmpfs /var/lib/rabbitmq"],
] as const) {
  test(`datastore service advice: ${image}`, async () => {
    const report = await reportFor(
      "      - run: echo tests",
      {},
      `    services:\n      store:\n        image: ${image}\n`,
    );
    const finding = report.findings.find((candidate) => candidate.ruleId === "db-io-reduce");
    expect(finding).toBeDefined();
    expect(finding?.suggestion).toContain(expected);
  });
}

test("compose tmpfs covers Kafka and CockroachDB memory stores", async () => {
  const kafka = await reportFor("      - run: docker compose up -d", {
    "compose.yml":
      "services:\n  broker:\n    image: apache/kafka:3.9\n    tmpfs:\n      - /tmp/kraft-combined-logs\n",
  });
  expect(composeFinding(kafka)).toHaveLength(0);

  const cockroach = await reportFor("      - run: docker compose up -d", {
    "compose.yml":
      "services:\n  db:\n    image: cockroachdb/cockroach:latest\n    command: start-single-node --store=type=mem,size=1GiB\n",
  });
  expect(composeFinding(cockroach)).toHaveLength(0);
});
