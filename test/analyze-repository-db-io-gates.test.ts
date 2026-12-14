import { afterEach, describe, expect, test } from "bun:test";
import { stringify } from "yaml";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());

const options = { targetPath: ".", topCount: 100, mode: "strict" as const };
const ruleId = "db-io-reduce";

async function findings(files: Record<string, string>) {
  const root = await tempDirs.create("apl-db-io-gates-");
  await writeRepositoryFiles(root, files);
  const report = await analyzeRepository({ cwd: root, ...options });
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

function workflow(jobs: Record<string, unknown>) {
  return stringify({ name: "CI", on: { push: null }, jobs });
}

function postgresJob(extra: Record<string, unknown> = {}) {
  return {
    "runs-on": "ubuntu-latest",
    services: {
      postgres: { image: "postgres:17", env: { POSTGRES_PASSWORD: "postgres" } },
    },
    steps: [{ run: "npm test" }],
    ...extra,
  };
}

describe(ruleId, () => {
  test("ignores a disabled job", async () => {
    expect(
      await findings({
        ".github/workflows/ci.yml": workflow({ test: postgresJob({ if: false }) }),
      }),
    ).toHaveLength(0);
  });

  test("ignores a disabled step", async () => {
    expect(
      await findings({
        ".github/workflows/ci.yml": workflow({
          test: {
            "runs-on": "ubuntu-latest",
            steps: [
              {
                if: "false",
                run: "docker run -d -p 5432:5432 -e POSTGRES_PASSWORD=postgres postgres:14",
              },
            ],
          },
        }),
      }),
    ).toHaveLength(0);
  });

  test.each([
    "bitnami/minio-client:latest",
    "minio/minio-client:latest",
    "bitnami/kafka-exporter:latest",
    "bitnami/rabbitmq-operator:latest",
  ])("does not treat the client image %s as a database server", async (image) => {
    expect(
      await findings({
        ".github/workflows/ci.yml": workflow({
          test: {
            "runs-on": "ubuntu-latest",
            services: { tool: { image } },
            steps: [{ run: "npm test" }],
          },
        }),
      }),
    ).toHaveLength(0);
  });

  test("uses only the most specific COMPOSE_FILE scope", async () => {
    const matches = await findings({
      ".github/workflows/ci.yml": workflow({
        test: {
          "runs-on": "ubuntu-latest",
          env: { COMPOSE_FILE: "job.yml" },
          steps: [
            {
              run: "docker compose up -d",
              env: { COMPOSE_FILE: "step.yml" },
            },
          ],
        },
      }),
      "step.yml": ["services:", "  web:", "    image: nginx:alpine", ""].join("\n"),
      "job.yml": [
        "services:",
        "  db:",
        "    image: postgres:17",
        "    environment:",
        '      POSTGRES_PASSWORD: "postgres"',
        "",
      ].join("\n"),
    });
    expect(matches).toHaveLength(0);
  });

  test("reads a step-level COMPOSE_FILE", async () => {
    const matches = await findings({
      ".github/workflows/ci.yml": workflow({
        test: {
          "runs-on": "ubuntu-latest",
          steps: [
            {
              run: "docker compose up -d",
              env: { COMPOSE_FILE: "docker-compose.ci.yml" },
            },
          ],
        },
      }),
      "docker-compose.ci.yml": [
        "services:",
        "  db:",
        "    image: mysql:8",
        "    environment:",
        '      MYSQL_ALLOW_EMPTY_PASSWORD: "yes"',
        "",
      ].join("\n"),
    });
    expect(matches).toHaveLength(1);
    expect(matches[0]?.message).toContain("MySQL");
  });
});
