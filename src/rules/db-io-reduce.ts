import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { WorkflowDocument, WorkflowJob, WorkflowStep } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { stepDisplayName } from "./shared/any-step.ts";
import { dockerRunCommands } from "./shared/docker-image-runs.ts";
import { shellInvocations } from "./shared/shell-invocations.ts";

const ruleMeta = {
  id: "db-io-reduce",
  severity: "warning",
  confidence: "high",
  docsPath: "docs/rules/db-io-reduce.md",
} satisfies RuleMeta;

type DbType = "mysql" | "postgres" | "mongodb";

const DB_INFO: Record<DbType, { name: string; dataDir: string }> = {
  mysql: { name: "MySQL", dataDir: "/var/lib/mysql" },
  postgres: { name: "PostgreSQL", dataDir: "/var/lib/postgresql/data" },
  mongodb: { name: "MongoDB", dataDir: "/data/db" },
};

// Bitnami images keep their data under /bitnami instead of the upstream defaults.
const BITNAMI_DATA_DIR: Record<DbType, string> = {
  mysql: "/bitnami/mysql",
  postgres: "/bitnami/postgresql",
  mongodb: "/bitnami/mongodb",
};

function normalizedImageName(image: string): string {
  return image
    .toLowerCase()
    .replace(/^(?:docker\.io\/)?(?:library\/)?/, "")
    .split("@", 1)[0]!;
}

function isBitnamiImage(image: string): boolean {
  return /^bitnami\/(?:mysql|postgresql|mongodb)(?:[:/]|$)/.test(normalizedImageName(image));
}

function defaultDataDir(dbType: DbType, image: string): string {
  return isBitnamiImage(image) ? BITNAMI_DATA_DIR[dbType] : DB_INFO[dbType].dataDir;
}

function configAdvice(dbType: DbType): string {
  switch (dbType) {
    case "mysql":
      return "Alternatively, configure innodb_flush_log_at_trx_commit=2 in the server configuration.";
    case "postgres":
      return "Alternatively, configure fsync=off in postgresql.conf or the PostgreSQL server command line, not client PGOPTIONS.";
    case "mongodb":
      return "MongoDB 6.1 and later always keep journaling enabled, so there is no supported server flag to disable it.";
  }
}

function dockerConfigAdvice(dbType: DbType): string {
  switch (dbType) {
    case "mysql":
      return "Alternatively, pass --innodb_flush_log_at_trx_commit=2 as a MySQL server argument after the image.";
    case "postgres":
      return "Alternatively, pass -c fsync=off as a PostgreSQL server argument after the image.";
    case "mongodb":
      return "MongoDB 6.1 and later always keep journaling enabled, so there is no supported server flag to disable it.";
  }
}

function handoffConfigNote(dbType: DbType): string {
  switch (dbType) {
    case "mysql":
      return "Review innodb_flush_log_at_trx_commit in server configuration.";
    case "postgres":
      return "Configure fsync=off only in postgresql.conf or the server command line, never through client PGOPTIONS.";
    case "mongodb":
      return "Do not try to disable journaling: MongoDB 6.1 and later removed --nojournal and storage.journal.enabled.";
  }
}

function handoffServiceNote(dbType: DbType): string {
  switch (dbType) {
    case "mysql":
      return "GitHub service options are Docker options, not server arguments.";
    case "postgres":
      return "GitHub service options are Docker options, not postgres server arguments.";
    case "mongodb":
      return "GitHub service options are Docker options, not mongod arguments.";
  }
}

function postgresTmpfsAdvice(image: string, env?: Record<string, unknown>): string {
  const pgdata = env?.PGDATA;
  if (typeof pgdata === "string" && /^\/[\w/.-]+$/.test(pgdata)) {
    return `--tmpfs ${pgdata}`;
  }
  if (pgdata !== undefined) {
    return "a tmpfs mount at the resolved PGDATA directory";
  }
  if (isBitnamiImage(image)) {
    return `--tmpfs ${BITNAMI_DATA_DIR.postgres}`;
  }
  const major = /^(?:docker\.io\/)?(?:library\/)?postgres:(\d+)(?:[.-]|$)/i.exec(image)?.[1];
  if (major) {
    return `--tmpfs ${Number(major) >= 18 ? "/var/lib/postgresql" : "/var/lib/postgresql/data"}`;
  }
  return "a tmpfs mount at the image's verified data directory (official PostgreSQL 18+: /var/lib/postgresql; 17 and earlier: /var/lib/postgresql/data); check PGDATA overrides";
}

function detectDbType(image: string): DbType | undefined {
  const n = image
    .toLowerCase()
    .replace(/^(?:docker\.io\/)?(?:library\/)?/, "")
    .split("@", 1)[0]!;
  if (
    n === "mysql" ||
    n.startsWith("mysql:") ||
    n.startsWith("mysql/") ||
    n.startsWith("bitnami/mysql")
  ) {
    return "mysql";
  }
  if (
    n === "postgres" ||
    n.startsWith("postgres:") ||
    n.startsWith("postgres/") ||
    n.startsWith("bitnami/postgresql") ||
    n.startsWith("postgis/")
  ) {
    return "postgres";
  }
  if (
    n === "mongo" ||
    n.startsWith("mongo:") ||
    n.startsWith("bitnami/mongodb") ||
    n.startsWith("mongodb/mongodb-community-server") ||
    n.startsWith("mongodb/mongodb-enterprise-server")
  ) {
    return "mongodb";
  }
  return undefined;
}

function mongodbTmpfsAdvice(serverArgs: string, image: string): string {
  const dbPath = /--dbpath(?:=|\s+)(\S+)/.exec(serverArgs)?.[1];
  if (dbPath && /^\/[\w/.-]+$/.test(dbPath)) {
    return `--tmpfs ${dbPath}`;
  }
  if (dbPath) {
    return "a tmpfs mount at the resolved --dbpath directory";
  }
  return `--tmpfs ${defaultDataDir("mongodb", image)}`;
}

function hasTmpfs(text: string): boolean {
  return text.includes("--tmpfs");
}

function mysqlHasConfig(text: string): boolean {
  return text.includes("innodb_flush_log_at_trx_commit");
}

function postgresHasConfig(text: string, env?: Record<string, unknown>): boolean {
  if (text.includes("fsync=off") || text.includes("-c fsync")) {
    return true;
  }
  if (!env) {
    return false;
  }
  for (const val of Object.values(env)) {
    if (typeof val === "string" && val.includes("fsync=off")) {
      return true;
    }
  }
  return false;
}

function serviceIsOptimized(
  dbType: DbType,
  options: string,
  env?: Record<string, unknown>,
): boolean {
  if (hasTmpfs(options)) {
    return true;
  }
  if (dbType === "mysql" && mysqlHasConfig(options)) {
    return true;
  }
  if (dbType === "postgres" && postgresHasConfig(options, env)) {
    return true;
  }
  // MongoDB has no supported server flag to disable journaling; tmpfs is the lever.
  return false;
}

function composeCommandsWithDbHint(step: WorkflowStep): string[][] {
  return shellInvocations(step.run ?? "", false).flatMap(([tool, action, ...args]) => {
    if (tool !== "docker" || action !== "compose") {
      return [];
    }
    let index = 0;
    while (args[index]?.startsWith("-")) {
      const arg = args[index++]!;
      if (
        [
          "-f",
          "--file",
          "-p",
          "--project-name",
          "--project-directory",
          "--env-file",
          "--profile",
        ].includes(arg)
      ) {
        index++;
      } else if (
        arg !== "--compatibility" &&
        !/^--(?:file|project-name|project-directory|env-file|profile)=/.test(arg)
      ) {
        return [];
      }
    }
    if (!["up", "start", "run"].includes(args[index] ?? "")) {
      return [];
    }
    return /\b(mysql|postgres|mongo|mongodb)\b(?!-)/i.test(`${args.join(" ")} ${step.name ?? ""}`)
      ? [args]
      : [];
  });
}

function checkServiceContainers(workflow: WorkflowDocument, meta: RuleMeta, job: WorkflowJob) {
  const services = job.raw.services;
  if (!services || typeof services !== "object" || Array.isArray(services)) {
    return [];
  }

  const findings: Diagnostic[] = [];

  for (const [serviceName, config] of Object.entries(services)) {
    if (!config || typeof config !== "object") {
      continue;
    }
    const service = config as Record<string, unknown>;

    const image = typeof service.image === "string" ? service.image : undefined;
    if (!image) {
      continue;
    }

    const dbType = detectDbType(image);
    if (!dbType) {
      continue;
    }

    const options = typeof service.options === "string" ? service.options : "";
    const env = service.env as Record<string, unknown> | undefined;
    if (serviceIsOptimized(dbType, options, env)) {
      continue;
    }

    const info = DB_INFO[dbType];
    const tmpfs =
      dbType === "postgres"
        ? postgresTmpfsAdvice(image, env)
        : dbType === "mongodb"
          ? mongodbTmpfsAdvice("", image)
          : `--tmpfs ${defaultDataDir(dbType, image)}`;
    findings.push(
      buildDiagnostic(workflow, meta, job.idNode ?? job.node, {
        message: `Job "${job.id}" uses ${info.name} service container "${serviceName}" without disk I/O optimization`,
        why: `${info.name} containers in CI write to disk by default. On GitHub Actions hosted runners this causes unnecessary I/O overhead that can slow down test suites.`,
        suggestion: `For disposable test data only, add ${tmpfs} to services.${serviceName}.options. ${configAdvice(dbType)} Verify memory limits and preserve durability tests.`,
        measurementHint: `Compare test duration before and after adding tmpfs or DB config to the "${serviceName}" service in ${workflow.relativePath}.`,
        aiHandoff: `In ${workflow.relativePath}, job "${job.id}", verify the "${serviceName}" service contains only disposable test data. Check image version, data directory overrides and memory limits before adding ${tmpfs}. ${handoffConfigNote(dbType)} ${handoffServiceNote(dbType)} Preserve durability tests.`,
        score: 65,
      }),
    );
  }

  return findings;
}

function checkDockerRunSteps(workflow: WorkflowDocument, meta: RuleMeta, job: WorkflowJob) {
  const findings: Diagnostic[] = [];

  for (const step of job.steps) {
    const run = dockerRunCommands(step.run ?? "").find((command) => {
      const type = detectDbType(command.image);
      if (!type) {
        return false;
      }
      const serverNames =
        type === "postgres"
          ? ["postgres"]
          : type === "mongodb"
            ? ["mongod"]
            : ["mysqld", "mariadbd"];
      const entrypoint = command.options.get("--entrypoint");
      if (entrypoint !== undefined && !serverNames.includes(entrypoint.split("/").at(-1) ?? "")) {
        return false;
      }
      // An image used to run a client or an opaque script does not prove a DB server starts.
      const first = command.arguments[0];
      if (first && !first.startsWith("-") && ![...serverNames, ">", "<"].includes(first)) {
        return false;
      }
      if (command.options.has("--tmpfs")) {
        return false;
      }
      const redirect = command.arguments.findIndex((arg) => arg === ">" || arg === "<");
      const serverArgs = command.arguments.slice(0, redirect < 0 ? undefined : redirect).join(" ");
      if (type === "mysql") {
        return !mysqlHasConfig(serverArgs);
      }
      if (type === "postgres") {
        return !postgresHasConfig(serverArgs);
      }
      // MongoDB 6.1+ always journals; only tmpfs reduces its write cost.
      return true;
    });
    if (!run) {
      continue;
    }
    const dbType = detectDbType(run.image)!;

    const info = DB_INFO[dbType];
    const redirect = run.arguments.findIndex((arg) => arg === ">" || arg === "<");
    const serverArgs = run.arguments.slice(0, redirect < 0 ? undefined : redirect).join(" ");
    const tmpfs =
      dbType === "postgres"
        ? postgresTmpfsAdvice(run.image)
        : dbType === "mongodb"
          ? mongodbTmpfsAdvice(serverArgs, run.image)
          : `--tmpfs ${defaultDataDir(dbType, run.image)}`;
    findings.push(
      buildDiagnostic(workflow, meta, step.runNode ?? step.node, {
        message: `Job "${job.id}" starts ${info.name} via \`docker run\` without disk I/O optimization`,
        why: `${info.name} containers in CI write to disk by default. On GitHub Actions hosted runners this causes unnecessary I/O overhead that can slow down test suites.`,
        suggestion: `For disposable test data only, add ${tmpfs} to the docker run options. ${dockerConfigAdvice(dbType)} Check memory limits and preserve durability tests.`,
        measurementHint: `Compare test duration before and after adding tmpfs or DB config to the docker run step in ${workflow.relativePath}.`,
        aiHandoff: `In ${workflow.relativePath}, job "${job.id}", review the step "${stepDisplayName(step)}". For disposable data only, verify the image version, PGDATA or other data directory overrides and memory limits before adding ${tmpfs}. ${handoffConfigNote(dbType)} Preserve durability tests.`,
        score: 60,
      }),
    );
  }

  return findings;
}

function checkDockerComposeSteps(workflow: WorkflowDocument, meta: RuleMeta, job: WorkflowJob) {
  const findings: Diagnostic[] = [];

  for (const step of job.steps) {
    const commands = composeCommandsWithDbHint(step);
    if (commands.length === 0) {
      continue;
    }

    if (
      !commands.some((args) => !args.some((arg) => arg === "--tmpfs" || arg.startsWith("--tmpfs=")))
    ) {
      continue;
    }

    findings.push(
      buildDiagnostic(workflow, meta, step.runNode ?? step.node, {
        severity: "warning",
        confidence: "medium",
        message: `Job "${job.id}" starts services via \`docker compose\` (step mentions MySQL/PostgreSQL/MongoDB) without visible disk I/O optimization`,
        why: "Database containers in CI write to disk by default. Compose files should configure tmpfs or database-specific I/O settings for MySQL, PostgreSQL, or MongoDB services.",
        suggestion:
          "Verify your docker compose file adds tmpfs mounts or DB config flags (innodb_flush_log_at_trx_commit for MySQL, fsync=off for PostgreSQL, tmpfs for MongoDB) to database service definitions.",
        measurementHint:
          "Review the compose file referenced in the step and compare test duration before/after adding disk I/O optimization.",
        aiHandoff: `In ${workflow.relativePath}, job "${job.id}", the step "${stepDisplayName(step)}" runs \`docker compose\` with MySQL/PostgreSQL/MongoDB hints. Check the compose file and add \`--tmpfs\` or appropriate DB config flags to database services.`,
        score: 40,
      }),
    );
  }

  return findings;
}

export const dbIoReduceRule = {
  meta: ruleMeta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    const findings: Diagnostic[] = [];

    for (const job of workflow.jobs) {
      if (job.usesReusableWorkflow) {
        continue;
      }
      findings.push(
        ...checkServiceContainers(workflow, ruleMeta, job),
        ...checkDockerRunSteps(workflow, ruleMeta, job),
        ...checkDockerComposeSteps(workflow, ruleMeta, job),
      );
    }

    return findings;
  },
};
