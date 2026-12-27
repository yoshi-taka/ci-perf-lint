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

function workflow(jobs: Record<string, unknown>, rootEnv?: Record<string, unknown>) {
  return stringify({ name: "CI", on: { push: null }, ...(rootEnv ? { env: rootEnv } : {}), jobs });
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

  test("does not accept PGOPTIONS as server configuration", async () => {
    const matches = await findings({
      ".github/workflows/ci.yml": workflow({
        test: {
          "runs-on": "ubuntu-latest",
          services: {
            postgres: {
              image: "postgres:17",
              env: { POSTGRES_PASSWORD: "postgres", PGOPTIONS: "-c fsync=off" },
            },
          },
          steps: [{ run: "npm test" }],
        },
      }),
    });
    expect(matches).toHaveLength(1);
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

  test.each([
    ["--tmpfs /tmp", 1],
    ["--tmpfs /var/lib/postgresql/data", 0],
  ])("service options %s", async (serviceOptions, expected) => {
    const matches = await findings({
      ".github/workflows/ci.yml": workflow({
        test: {
          "runs-on": "ubuntu-latest",
          services: { postgres: { image: "postgres:17", options: serviceOptions } },
          steps: [{ run: "npm test" }],
        },
      }),
    });
    expect(matches).toHaveLength(expected);
  });

  test.each([
    ["docker run -d --tmpfs /tmp postgres:16", 1],
    ["docker run -d --tmpfs /var/lib/postgresql/data postgres:16", 0],
    ["docker run -d postgres:16 -c fsync=off", 0],
    ["docker run -d postgres:16 -c fsync=on", 1],
    ["docker run -d mysql:8 --innodb_flush_log_at_trx_commit=1", 1],
    ["docker run -d mysql:8 --innodb_flush_log_at_trx_commit=2", 0],
  ])("docker run %s", async (run, expected) => {
    const matches = await findings({
      ".github/workflows/ci.yml": workflow({
        test: { "runs-on": "ubuntu-latest", steps: [{ run }] },
      }),
    });
    expect(matches).toHaveLength(expected);
  });

  test.each([
    ["tmpfs:\n      - /tmp", 1],
    ["tmpfs:\n      - /var/lib/postgresql/data", 0],
  ])("compose %s", async (tmpfs, expected) => {
    const matches = await findings({
      ".github/workflows/ci.yml": workflow({
        test: { "runs-on": "ubuntu-latest", steps: [{ run: "docker compose up -d" }] },
      }),
      "compose.yml": `services:\n  db:\n    image: postgres:17\n    ${tmpfs}\n`,
    });
    expect(matches).toHaveLength(expected);
  });

  test.each([
    [
      "array PGDATA with matching tmpfs",
      [
        "    environment:",
        "      - PGDATA=/var/lib/postgresql/data2",
        "    tmpfs:",
        "      - /var/lib/postgresql/data2",
      ],
      0,
    ],
    [
      "array PGDATA with default tmpfs",
      [
        "    environment:",
        "      - PGDATA=/var/lib/postgresql/data2",
        "    tmpfs:",
        "      - /var/lib/postgresql/data",
      ],
      1,
    ],
    [
      "map PGDATA with matching tmpfs",
      [
        "    environment:",
        "      PGDATA: /var/lib/postgresql/data2",
        "    tmpfs:",
        "      - /var/lib/postgresql/data2",
      ],
      0,
    ],
    [
      "array environment without PGDATA",
      [
        "    environment:",
        "      - POSTGRES_PASSWORD=postgres",
        "    tmpfs:",
        "      - /var/lib/postgresql/data",
      ],
      0,
    ],
  ])("compose environment resolution: %s", async (_name, lines, expected) => {
    const matches = await findings({
      ".github/workflows/ci.yml": workflow({
        test: { "runs-on": "ubuntu-latest", steps: [{ run: "docker compose up -d" }] },
      }),
      "compose.yml": ["services:", "  db:", "    image: postgres:17", ...lines, ""].join("\n"),
    });
    expect(matches).toHaveLength(expected);
  });

  test.each([
    ["docker compose run --tmpfs /tmp db", 1],
    ["docker compose run --tmpfs /var/lib/postgresql/data db", 0],
  ])("%s", async (run, expected) => {
    const matches = await findings({
      ".github/workflows/ci.yml": workflow({
        test: { "runs-on": "ubuntu-latest", steps: [{ run }] },
      }),
      "compose.yml": "services:\n  db:\n    image: postgres:17\n",
    });
    expect(matches).toHaveLength(expected);
  });

  test("a cd after the compose invocation does not change its working directory", async () => {
    const matches = await findings({
      ".github/workflows/ci.yml": workflow({
        test: {
          "runs-on": "ubuntu-latest",
          steps: [{ run: "docker compose up -d\ncd sub" }],
        },
      }),
      "compose.yml": "services:\n  web:\n    image: nginx:alpine\n",
      "sub/compose.yml": "services:\n  db:\n    image: postgres:17\n",
    });
    expect(matches).toHaveLength(0);
  });

  test("a cd before the compose invocation selects that directory", async () => {
    const matches = await findings({
      ".github/workflows/ci.yml": workflow({
        test: {
          "runs-on": "ubuntu-latest",
          steps: [{ run: "cd sub\ndocker compose up -d" }],
        },
      }),
      "compose.yml": "services:\n  web:\n    image: nginx:alpine\n",
      "sub/compose.yml": "services:\n  db:\n    image: postgres:17\n",
    });
    expect(matches).toHaveLength(1);
  });

  test("pairs each compose invocation with the cd before it", async () => {
    const matches = await findings({
      ".github/workflows/ci.yml": workflow({
        test: {
          "runs-on": "ubuntu-latest",
          steps: [{ run: "docker compose up -d\ncd sub\ndocker compose up -d" }],
        },
      }),
      "compose.yml": "services:\n  web:\n    image: nginx:alpine\n",
      "sub/compose.yml": "services:\n  db:\n    image: postgres:17\n",
    });
    expect(matches).toHaveLength(1);
  });

  test("a cd inside a subshell does not leak to later commands", async () => {
    const matches = await findings({
      ".github/workflows/ci.yml": workflow({
        test: {
          "runs-on": "ubuntu-latest",
          steps: [{ run: "(cd sub && docker compose up -d)\ndocker compose up -d" }],
        },
      }),
      "compose.yml": "services:\n  db:\n    image: postgres:17\n",
      "sub/compose.yml": "services:\n  web:\n    image: nginx:alpine\n",
    });
    expect(matches).toHaveLength(1);
  });

  test("a cd inside an if block does not leak to later commands", async () => {
    const matches = await findings({
      ".github/workflows/ci.yml": workflow({
        test: {
          "runs-on": "ubuntu-latest",
          steps: [{ run: "if [ -d sub ]; then cd sub; fi\ndocker compose up -d" }],
        },
      }),
      "compose.yml": "services:\n  db:\n    image: postgres:17\n",
      "sub/compose.yml": "services:\n  web:\n    image: nginx:alpine\n",
    });
    expect(matches).toHaveLength(1);
  });

  test("popd restores the directory saved by pushd", async () => {
    const matches = await findings({
      ".github/workflows/ci.yml": workflow({
        test: {
          "runs-on": "ubuntu-latest",
          steps: [{ run: "pushd sub\npopd\ndocker compose up -d" }],
        },
      }),
      "compose.yml": "services:\n  db:\n    image: postgres:17\n",
      "sub/compose.yml": "services:\n  web:\n    image: nginx:alpine\n",
    });
    expect(matches).toHaveLength(1);
  });

  test.each(["cd /tmp", "cd $TARGET_DIR", "cd ~"])(
    "%s does not become a literal repository subdirectory",
    async (cd) => {
      const matches = await findings({
        ".github/workflows/ci.yml": workflow({
          test: {
            "runs-on": "ubuntu-latest",
            steps: [{ run: `${cd}\ndocker compose up -d` }],
          },
        }),
        "compose.yml": "services:\n  db:\n    image: postgres:17\n",
      });
      expect(matches).toHaveLength(1);
    },
  );

  test("an explicit service target starts a profile service", async () => {
    const matches = await findings({
      ".github/workflows/ci.yml": workflow({
        test: {
          "runs-on": "ubuntu-latest",
          steps: [{ run: "docker compose up -d db" }],
        },
      }),
      "compose.yml": "services:\n  db:\n    image: postgres:17\n    profiles: [manual]\n",
    });
    expect(matches).toHaveLength(1);
  });

  test("a service without profiles starts with up -d", async () => {
    const matches = await findings({
      ".github/workflows/ci.yml": workflow({
        test: { "runs-on": "ubuntu-latest", steps: [{ run: "docker compose up -d" }] },
      }),
      "compose.yml": "services:\n  db:\n    image: postgres:17\n",
    });
    expect(matches).toHaveLength(1);
  });

  test.each([
    ["step", 1],
    ["job", 1],
    ["workflow", 1],
  ] as const)("COMPOSE_PROFILES from %s enables the profile", async (scope, expected) => {
    const stepEnv = scope === "step" ? { COMPOSE_PROFILES: "db" } : undefined;
    const jobEnv = scope === "job" ? { COMPOSE_PROFILES: "db" } : undefined;
    const workflowEnv = scope === "workflow" ? { COMPOSE_PROFILES: "db" } : undefined;
    const matches = await findings({
      ".github/workflows/ci.yml": workflow(
        {
          test: {
            "runs-on": "ubuntu-latest",
            ...(jobEnv ? { env: jobEnv } : {}),
            steps: [
              {
                run: "docker compose up -d",
                ...(stepEnv ? { env: stepEnv } : {}),
              },
            ],
          },
        },
        workflowEnv,
      ),
      "compose.yml": "services:\n  db:\n    image: postgres:17\n    profiles: [db]\n",
    });
    expect(matches).toHaveLength(expected);
  });

  test("step COMPOSE_PROFILES overrides the job value", async () => {
    const matches = await findings({
      ".github/workflows/ci.yml": workflow({
        test: {
          "runs-on": "ubuntu-latest",
          env: { COMPOSE_PROFILES: "app" },
          steps: [
            {
              run: "docker compose up -d",
              env: { COMPOSE_PROFILES: "db" },
            },
          ],
        },
      }),
      "compose.yml": "services:\n  db:\n    image: postgres:17\n    profiles: [db]\n",
    });
    expect(matches).toHaveLength(1);
  });

  test("CLI --profile and COMPOSE_PROFILES are a union", async () => {
    const matches = await findings({
      ".github/workflows/ci.yml": workflow({
        test: {
          "runs-on": "ubuntu-latest",
          steps: [
            {
              run: "docker compose --profile db up -d",
              env: { COMPOSE_PROFILES: "app" },
            },
          ],
        },
      }),
      "compose.yml": "services:\n  db:\n    image: postgres:17\n    profiles: [db]\n",
    });
    expect(matches).toHaveLength(1);
  });

  test.each([
    ["--profile app up -d", 0],
    ["--profile db up -d", 1],
  ])("profile selection with %s", async (args, expected) => {
    const matches = await findings({
      ".github/workflows/ci.yml": workflow({
        test: { "runs-on": "ubuntu-latest", steps: [{ run: `docker compose ${args}` }] },
      }),
      "compose.yml": "services:\n  db:\n    image: postgres:17\n    profiles: [db]\n",
    });
    expect(matches).toHaveLength(expected);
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
