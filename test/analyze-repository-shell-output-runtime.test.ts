import { afterEach, expect, test } from "bun:test";
import { stringify } from "yaml";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());
const loadRule = "docker-build-load-true-unnecessary";
const dbRule = "db-io-reduce";
const railsRule = "rails-db-schema-load-over-migrate";
const milestoneRule = "prefer-rails-performance-milestone";

async function scan(
  steps: Record<string, unknown>[],
  extra: Record<string, unknown> = {},
  ruby = false,
) {
  const cwd = await tempDirs.create("apl-shell-runtime-");
  await writeRepositoryFiles(cwd, {
    ...(ruby ? { Gemfile: "source 'https://rubygems.org'\ngem 'rails', '~> 7.1.5'\n" } : {}),
    ".github/workflows/ci.yml": stringify({
      name: "CI",
      on: "push",
      jobs: {
        check: {
          "runs-on": "ubuntu-latest",
          ...extra,
          steps,
        },
      },
    }),
  });
  const report = await analyzeRepository({
    cwd,
    targetPath: ".",
    mode: "exploratory",
    topCount: 100,
  });
  return report.findings.filter((finding) => finding.scope !== "repository");
}

const loadedImage = { uses: "docker/build-push-action@v6", with: { load: true, tags: "app:test" } };

test.each([
  "echo 'docker run app:test'",
  "printf '%s' 'app:test ./bin/check.sh'",
  "# docker run app:test",
  "echo '${{ steps.image.outputs.digest }}'",
  "grep app:test Dockerfile",
])("displayed image consumption does not exempt load: %s", async (run) => {
  const findings = await scan([loadedImage, { run }]);
  expect(findings.some((finding) => finding.ruleId === loadRule)).toBe(true);
});

test.each([
  "docker run app:test",
  "./bin/run-tests-in-docker.sh",
  "make test",
  "npm run test:image",
  "uv run tests.py",
  'echo "$(docker run app:test)"',
  "scanner app:test",
])("actual or opaque consumers retain the load guard: %s", async (run) => {
  const findings = await scan([loadedImage, { run }]);
  expect(findings.some((finding) => finding.ruleId === loadRule)).toBe(false);
});

test("an opaque action or custom shell cannot prove the image unused", async () => {
  const action = await scan([loadedImage, { uses: "./.github/actions/test" }]);
  expect(action.some((finding) => finding.ruleId === loadRule)).toBe(false);
  const shell = await scan([loadedImage, { run: "check", shell: "custom-shell {0}" }]);
  expect(shell.some((finding) => finding.ruleId === loadRule)).toBe(false);
});

test("a script before the build is not a subsequent image consumer", async () => {
  const findings = await scan([{ run: "./scripts/prepare.sh" }, loadedImage, { run: "echo done" }]);
  expect(findings.some((finding) => finding.ruleId === loadRule)).toBe(true);
});

test.each([
  ["docker run -d -e POSTGRES_PASSWORD=test postgres:17", true],
  ["echo 'docker run -d postgres:17'", false],
  ["printf '%s' 'docker run -d mysql:8'", false],
  ["# docker run -d postgres:17\necho done", false],
  ['echo "$(docker run -d postgres:17)"', true],
  ["docker run --label database=postgres alpine", false],
  ["docker run --name postgres alpine", false],
  ["docker run --entrypoint echo postgres:17", false],
  ["docker run docker.io/library/postgres:17", true],
  ["docker run postgres@sha256:deadbeef", true],
  ["docker run postgres:17 psql --version", false],
  ["docker run postgres:17 sh -c 'echo fsync=off'", false],
  ["docker run -e NOTE=fsync=off postgres:17", true],
  ["docker run --label '--tmpfs' postgres:17", true],
  ["docker run --tmpfs /var/lib/postgresql/data postgres:17", false],
  ["docker run postgres:17 -c fsync=off", false],
  ["docker run postgres:17\necho '-c fsync=off --tmpfs /data'", true],
  ["docker run mysql:8 --innodb_flush_log_at_trx_commit=2\ndocker run postgres:17", true],
  ["docker run -d mongo:8", true],
  ["docker run -d mongo:8 --replSet rs0", true],
  ["docker run -d --tmpfs /data/db mongo:8", false],
  ["docker run mongo:8 mongosh", false],
  ["docker run --entrypoint echo mongo:8", false],
  ["docker run --name mongo alpine", false],
  ["docker run -d bitnami/mongodb:8.0", true],
  ["docker run -d mongodb/mongodb-community-server:8.0-ubi8", true],
  ["docker run -d mongo:8 --dbpath /data/db", true],
  ["echo 'docker run -d mongo:8'", false],
  ["docker run -d mariadb:11", true],
  ["docker run -d --tmpfs /var/lib/mysql mariadb:11", false],
  ["docker run -d percona:8", true],
  ["docker run -d bitnami/mariadb:11", true],
  ["docker run -d percona/percona-server-mongodb:7", false],
  ["docker run -d timescale/timescaledb:latest-pg17", true],
  ["docker run -d pgvector/pgvector:pg18", true],
  ["docker run -d supabase/postgres:15.8", true],
  ["docker run -d supabase/postgres-meta:latest", false],
  ["docker run -d --tmpfs /var/lib/postgresql pgvector/pgvector:pg18", false],
  ["docker run -d ghcr.io/immich-app/postgres:14", true],
  ["docker run -d ghcr.io/immich-app/postgres-meta:1", false],
  ["docker run -d registry.example.com/mariadb:11", true],
  ["docker run -d --mount type=tmpfs,destination=/var/lib/mysql mysql:8", false],
  ["docker run -d --mount=type=tmpfs,destination=/data mongo:8", false],
  ["docker run -d clickhouse/clickhouse-server:24", true],
  ["docker run -d --tmpfs /var/lib/clickhouse clickhouse/clickhouse-server:24", false],
  ["docker run -d clickhouse/clickhouse-server:24 clickhouse-client", false],
  ["docker run -d cockroachdb/cockroach:latest start-single-node --insecure", true],
  [
    "docker run -d cockroachdb/cockroach:latest start-single-node --store=type=mem,size=1GiB",
    false,
  ],
  ["docker run -d cockroachdb/cockroach:latest version", false],
  ["docker run -d minio/minio server /data", true],
  ["docker run -d --tmpfs /data minio/minio server /data", false],
  ["docker run -d minio/mc:latest", false],
  ["docker run -d apache/kafka:3.9", true],
  ["docker run -d --tmpfs /tmp/kraft-combined-logs apache/kafka:3.9", false],
  ["docker run -d bitnami/kafka:3.9", true],
  ["docker run -d --tmpfs /bitnami/kafka bitnami/kafka:3.9", false],
  ["docker run -d rabbitmq:3-management", true],
  ["docker run -d --tmpfs /var/lib/rabbitmq rabbitmq:3-management", false],
  ["docker run -d kafka-ui:latest", false],
] as const)(
  "DB evidence and optimization belong to their invocation: %s",
  async (run, expected) => {
    const findings = await scan([{ name: "Run", run }]);
    expect(findings.some((finding) => finding.ruleId === dbRule)).toBe(expected);
  },
);

test("MongoDB tmpfs advice follows an explicit --dbpath", async () => {
  const findings = await scan([{ run: "docker run -d mongo:8 --dbpath /custom/db" }]);
  const finding = findings.find((candidate) => candidate.ruleId === dbRule);
  expect(finding?.suggestion).toContain("--tmpfs /custom/db");
  expect(finding?.suggestion).toContain("always keep journaling enabled");
});

test.each([
  ["bitnami/mongodb:8.0", "/bitnami/mongodb"],
  ["mongo:8", "/data/db"],
])("MongoDB service tmpfs advice follows the image data directory: %s", async (image, dir) => {
  const findings = await scan([], { services: { db: { image } } });
  const finding = findings.find((candidate) => candidate.ruleId === dbRule);
  expect(finding?.suggestion).toContain(`--tmpfs ${dir}`);
});

test.each([
  ["bitnami/mongodb:8.0", "--tmpfs /bitnami/mongodb"],
  ["bitnami/mysql:8.4", "--tmpfs /bitnami/mysql"],
  ["bitnami/postgresql:17", "--tmpfs /bitnami/postgresql"],
])("Bitnami %s uses its own data directory", async (image, expected) => {
  const findings = await scan([{ run: `docker run -d ${image}` }]);
  expect(findings.find((candidate) => candidate.ruleId === dbRule)?.suggestion).toContain(expected);
});

test("MongoDB service has no config-flag exemption", async () => {
  const findings = await scan([], {
    services: { mongo: { image: "mongo:8", options: "--nojournal" } },
  });
  expect(findings.some((finding) => finding.ruleId === dbRule)).toBe(true);
});

test.each([
  ["docker compose up -d postgres", true],
  ["docker compose -f compose.yml up -d mysql", true],
  ["echo 'docker compose up postgres'", false],
  ["docker compose up web\necho postgres", false],
  ["docker compose up postgres\necho --tmpfs", true],
  ["docker compose up -d mongo", true],
  ["docker compose -f compose.yml up mongodb", true],
  ["docker compose up mongo-express", false],
] as const)("Compose display text cannot create DB/config evidence: %s", async (run, expected) => {
  const findings = await scan([{ run }]);
  expect(findings.some((finding) => finding.ruleId === dbRule)).toBe(expected);
});

const dbService = {
  services: { postgres: { image: "postgres:17", env: { POSTGRES_PASSWORD: "test" } } },
};
test.each([
  ["bundle exec rails db:migrate", true],
  ["bin/rails db:migrate", true],
  ["echo 'bundle exec rails db:migrate'", false],
  ["printf '%s' 'rails db:migrate'", false],
  ["# rails db:migrate\necho done", false],
  ['echo "$(rails db:migrate)"', true],
  ["rails db:migrate\necho db:migrate:redo", true],
  ["rails db:migrate:redo\nrails db:migrate", true],
  ["rails db:migrate:redo", false],
] as const)("Rails migration tasks use command positions: %s", async (run, expected) => {
  const findings = await scan([{ run }, { run: "bundle exec rspec" }], dbService, true);
  expect(findings.some((finding) => finding.ruleId === railsRule)).toBe(expected);
});

test.each(["echo 'bundle exec rspec'", "printf '%s' 'rails test'", "# rails test"])(
  "printed tests do not establish a Rails test context: %s",
  async (run) => {
    const findings = await scan(
      [{ run: "rails db:migrate" }, { name: "rails test", run }],
      dbService,
      true,
    );
    expect(
      findings.some((finding) => finding.ruleId === railsRule || finding.ruleId === milestoneRule),
    ).toBe(false);
  },
);

test("explicit Rails test environment remains a context signal", async () => {
  const findings = await scan(
    [{ run: "rails db:migrate" }],
    { ...dbService, env: { RAILS_ENV: "test" } },
    true,
  );
  expect(findings.some((finding) => finding.ruleId === railsRule)).toBe(true);
});

test("explicit migration intent remains an exemption", async () => {
  const findings = await scan(
    [{ name: "Verify migration compatibility", run: "rails db:migrate" }, { run: "rspec" }],
    dbService,
    true,
  );
  expect(findings.some((finding) => finding.ruleId === railsRule)).toBe(false);
});

test.each(["rspec", "bundle exec rspec", "bin/rails test", "rake assets:precompile"])(
  "real Rails performance workloads remain detected: %s",
  async (run) => {
    const findings = await scan([{ run }], {}, true);
    expect(findings.some((finding) => finding.ruleId === milestoneRule)).toBe(true);
  },
);

async function scanFiles(files: Record<string, string>) {
  const cwd = await tempDirs.create("apl-load-all-");
  await writeRepositoryFiles(cwd, files);
  const report = await analyzeRepository({
    cwd,
    targetPath: ".",
    mode: "exploratory",
    topCount: 100,
  });
  return report.findings.filter((finding) => finding.ruleId === loadRule);
}

function buildkiteStep(commands: string[]) {
  return stringify({ steps: [{ label: "image", commands }] });
}

test("flags --load in a Buildkite step whose image is unused", async () => {
  const findings = await scanFiles({
    ".buildkite/pipeline.yml": buildkiteStep(["docker buildx build --load -t app:test ."]),
  });
  expect(findings).toHaveLength(1);
});

test("keeps --load when the same Buildkite step consumes the image", async () => {
  const findings = await scanFiles({
    ".buildkite/pipeline.yml": buildkiteStep([
      "docker buildx build --load -t app:test .",
      "docker run app:test",
    ]),
  });
  expect(findings).toHaveLength(0);
});

test("does not exempt a displayed consumer in Buildkite", async () => {
  const findings = await scanFiles({
    ".buildkite/pipeline.yml": buildkiteStep([
      "docker buildx build --load -t app:test .",
      "echo 'docker run app:test'",
    ]),
  });
  expect(findings).toHaveLength(1);
});

test("does not flag a dynamic tag in Buildkite", async () => {
  const findings = await scanFiles({
    ".buildkite/pipeline.yml": buildkiteStep(["docker buildx build --load -t ${{ matrix.tag }} ."]),
  });
  expect(findings).toHaveLength(0);
});

test("flags --load in a GitLab CI script and keeps a real consumer", async () => {
  const unused = await scanFiles({
    ".gitlab-ci.yml": stringify({
      build: { script: ["docker buildx build --load -t app:test ."] },
    }),
  });
  expect(unused).toHaveLength(1);

  const used = await scanFiles({
    ".gitlab-ci.yml": stringify({
      build: {
        script: ["docker buildx build --load -t app:test .", "docker run app:test"],
      },
    }),
  });
  expect(used).toHaveLength(0);
});
