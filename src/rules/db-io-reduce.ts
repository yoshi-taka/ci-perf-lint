import path from "node:path";
import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { WorkflowDocument, WorkflowJob, WorkflowStep } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { stepDisplayName } from "./shared/any-step.ts";
import { dockerRunCommands } from "./shared/docker-image-runs.ts";
import { shellInvocations } from "./shared/shell-invocations.ts";
import { parseDocument } from "../yaml/index.ts";

const ruleMeta = {
  id: "db-io-reduce",
  severity: "warning",
  confidence: "high",
  docsPath: "docs/rules/db-io-reduce.md",
} satisfies RuleMeta;

type DbType =
  "mysql" | "postgres" | "mongodb" | "clickhouse" | "cockroachdb" | "minio" | "kafka" | "rabbitmq";

const DB_INFO: Record<DbType, { name: string; dataDir: string }> = {
  mysql: { name: "MySQL", dataDir: "/var/lib/mysql" },
  postgres: { name: "PostgreSQL", dataDir: "/var/lib/postgresql/data" },
  mongodb: { name: "MongoDB", dataDir: "/data/db" },
  clickhouse: { name: "ClickHouse", dataDir: "/var/lib/clickhouse" },
  cockroachdb: { name: "CockroachDB", dataDir: "/cockroach/cockroach-data" },
  minio: { name: "MinIO", dataDir: "/data" },
  kafka: { name: "Kafka", dataDir: "/var/lib/kafka/data" },
  rabbitmq: { name: "RabbitMQ", dataDir: "/var/lib/rabbitmq" },
};

// Bitnami images keep their data under /bitnami instead of the upstream defaults.
const BITNAMI_DATA_DIR: Record<string, string> = {
  mysql: "/bitnami/mysql",
  mariadb: "/bitnami/mariadb",
  postgresql: "/bitnami/postgresql",
  mongodb: "/bitnami/mongodb",
  kafka: "/bitnami/kafka",
  rabbitmq: "/bitnami/rabbitmq",
  minio: "/bitnami/minio/data",
};

const SERVER_NAMES: Record<DbType, string[]> = {
  mysql: ["mysqld", "mariadbd"],
  postgres: ["postgres"],
  mongodb: ["mongod"],
  clickhouse: ["clickhouse-server", "clickhouse"],
  cockroachdb: ["cockroach", "start", "start-single-node"],
  minio: ["minio", "server"],
  kafka: ["kafka-server-start.sh", "kafka-server-start", "kafka"],
  rabbitmq: ["rabbitmq-server", "rabbitmq"],
};

function normalizedImageName(image: string): string {
  return image
    .toLowerCase()
    .replace(/^(?:docker\.io\/)?(?:library\/)?/, "")
    .split("@", 1)[0]!;
}

function bitnamiDataDir(image: string): string | undefined {
  const match = /^bitnami\/(mysql|mariadb|postgresql|mongodb|kafka|rabbitmq|minio)(?:[:/]|$)/.exec(
    normalizedImageName(image),
  );
  return match ? BITNAMI_DATA_DIR[match[1]!] : undefined;
}

const DATA_DIR_OVERRIDES: readonly (readonly [RegExp, string])[] = [
  [/^apache\/kafka(?:-native)?(?:[:/]|$)/, "/tmp/kraft-combined-logs"],
  [/^wurstmeister\/kafka(?:[:/]|$)/, "/kafka/kafka-logs"],
];

function defaultDataDir(dbType: DbType, image: string): string {
  const bitnami = bitnamiDataDir(image);
  if (bitnami) {
    return bitnami;
  }
  const normalized = normalizedImageName(image);
  for (const [pattern, directory] of DATA_DIR_OVERRIDES) {
    if (pattern.test(normalized)) {
      return directory;
    }
  }
  return DB_INFO[dbType].dataDir;
}

// PostgreSQL 18 moved the official data directory one level up; derivatives follow it.
function postgresMajorVersion(image: string): number | undefined {
  const tag = normalizedImageName(image).split(":").slice(1).join(":");
  const version = /\bpg(\d{2})\b/i.exec(tag)?.[1] ?? /^(\d{2})(?:\.|-|$)/.exec(tag)?.[1];
  return version ? Number(version) : undefined;
}

const CONFIG_ADVICE: Record<DbType, { service: string; docker: string; handoff: string }> = {
  mysql: {
    service:
      "Alternatively, configure innodb_flush_log_at_trx_commit=2 in the server configuration.",
    docker:
      "Alternatively, pass --innodb_flush_log_at_trx_commit=2 as a MySQL server argument after the image.",
    handoff: "Review innodb_flush_log_at_trx_commit in server configuration.",
  },
  postgres: {
    service:
      "Alternatively, configure fsync=off in postgresql.conf or the PostgreSQL server command line, not client PGOPTIONS.",
    docker: "Alternatively, pass -c fsync=off as a PostgreSQL server argument after the image.",
    handoff:
      "Configure fsync=off only in postgresql.conf or the server command line, never through client PGOPTIONS.",
  },
  mongodb: {
    service:
      "MongoDB 6.1 and later always keep journaling enabled, so there is no supported server flag to disable it.",
    docker:
      "MongoDB 6.1 and later always keep journaling enabled, so there is no supported server flag to disable it.",
    handoff:
      "Do not try to disable journaling: MongoDB 6.1 and later removed --nojournal and storage.journal.enabled.",
  },
  clickhouse: {
    service:
      "ClickHouse has no single server flag that avoids its disk writes; tmpfs is the lever.",
    docker: "ClickHouse has no single server flag that avoids its disk writes; tmpfs is the lever.",
    handoff:
      "Do not change ClickHouse durability settings; keep the change to the disposable data directory.",
  },
  cockroachdb: {
    service: "Alternatively, run CockroachDB with --store=type=mem for disposable data.",
    docker: "Alternatively, pass --store=type=mem as a CockroachDB start argument.",
    handoff: "Prefer --store=type=mem for disposable data and keep durability tests on disk.",
  },
  minio: {
    service: "MinIO has no supported flag that avoids disk writes; tmpfs is the lever.",
    docker: "MinIO has no supported flag that avoids disk writes; tmpfs is the lever.",
    handoff:
      "Do not change MinIO durability settings; keep the change to the disposable data directory.",
  },
  kafka: {
    service: "Kafka has no single CI flag for this; tmpfs is the lever.",
    docker: "Kafka has no single CI flag for this; tmpfs is the lever.",
    handoff:
      "Do not change Kafka durability settings; keep the change to the disposable log directory.",
  },
  rabbitmq: {
    service: "RabbitMQ has no single CI flag for this; tmpfs is the lever.",
    docker: "RabbitMQ has no single CI flag for this; tmpfs is the lever.",
    handoff:
      "Do not change RabbitMQ durability settings; keep the change to the disposable data directory.",
  },
};

function configAdvice(dbType: DbType): string {
  return CONFIG_ADVICE[dbType].service;
}

function dockerConfigAdvice(dbType: DbType): string {
  return CONFIG_ADVICE[dbType].docker;
}

function handoffConfigNote(dbType: DbType): string {
  return CONFIG_ADVICE[dbType].handoff;
}

function handoffServiceNote(dbType: DbType): string {
  if (dbType === "postgres") {
    return "GitHub service options are Docker options, not postgres server arguments.";
  }
  if (dbType === "mongodb") {
    return "GitHub service options are Docker options, not mongod arguments.";
  }
  return "GitHub service options are Docker options, not server arguments.";
}

function postgresTmpfsPath(image: string, env?: Record<string, unknown>): string | undefined {
  const pgdata = env?.PGDATA;
  if (typeof pgdata === "string" && /^\/[\w/.-]+$/.test(pgdata)) {
    return pgdata;
  }
  if (pgdata !== undefined) {
    return undefined;
  }
  const bitnami = bitnamiDataDir(image);
  if (bitnami) {
    return bitnami;
  }
  const major = postgresMajorVersion(image);
  if (major) {
    return major >= 18 ? "/var/lib/postgresql" : "/var/lib/postgresql/data";
  }
  return undefined;
}

function postgresTmpfsAdvice(image: string, env?: Record<string, unknown>): string {
  const tmpfsPath = postgresTmpfsPath(image, env);
  if (tmpfsPath) {
    return `--tmpfs ${tmpfsPath}`;
  }
  if (env?.PGDATA !== undefined) {
    return "a tmpfs mount at the resolved PGDATA directory";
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
    n.startsWith("bitnami/mysql") ||
    n === "mariadb" ||
    n.startsWith("mariadb:") ||
    n.startsWith("bitnami/mariadb") ||
    n === "percona" ||
    n.startsWith("percona:") ||
    n === "percona/percona-server" ||
    n.startsWith("percona/percona-server:")
  ) {
    return "mysql";
  }
  if (
    n === "postgres" ||
    n.startsWith("postgres:") ||
    n.startsWith("postgres/") ||
    n.startsWith("bitnami/postgresql") ||
    n.startsWith("postgis/") ||
    n.startsWith("timescale/timescaledb") ||
    n.startsWith("pgvector/pgvector") ||
    n === "supabase/postgres" ||
    n.startsWith("supabase/postgres:")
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
  if (
    n === "clickhouse" ||
    n.startsWith("clickhouse:") ||
    n.startsWith("clickhouse/clickhouse-server")
  ) {
    return "clickhouse";
  }
  if (n === "cockroachdb/cockroach" || n.startsWith("cockroachdb/cockroach:")) {
    return "cockroachdb";
  }
  if (
    n === "minio" ||
    n.startsWith("minio:") ||
    n.startsWith("minio/minio") ||
    n.startsWith("bitnami/minio")
  ) {
    return "minio";
  }
  if (
    n.startsWith("apache/kafka") ||
    n.startsWith("bitnami/kafka") ||
    n.startsWith("confluentinc/cp-kafka")
  ) {
    return "kafka";
  }
  if (n === "rabbitmq" || n.startsWith("rabbitmq:") || n.startsWith("bitnami/rabbitmq")) {
    return "rabbitmq";
  }
  // Images from other registries or organisations often keep the upstream name.
  const basename = n.split("/").at(-1)?.split(":")[0];
  if (basename === "postgres" || basename === "postgresql") {
    return "postgres";
  }
  if (basename === "mysql" || basename === "mariadb") {
    return "mysql";
  }
  if (basename === "mongo" || basename === "mongodb") {
    return "mongodb";
  }
  if (basename === "clickhouse" || basename === "clickhouse-server") {
    return "clickhouse";
  }
  if (basename === "cockroach") {
    return "cockroachdb";
  }
  if (basename === "minio") {
    return "minio";
  }
  if (basename === "kafka") {
    return "kafka";
  }
  if (basename === "rabbitmq") {
    return "rabbitmq";
  }
  return undefined;
}

function mongodbDataPath(serverArgs: string): string | undefined {
  const dbPath = /--dbpath(?:=|\s+)(\S+)/.exec(serverArgs)?.[1];
  return dbPath && /^\/[\w/.-]+$/.test(dbPath) ? dbPath : undefined;
}

function mongodbTmpfsAdvice(serverArgs: string, image: string): string {
  const dbPath = mongodbDataPath(serverArgs);
  if (dbPath) {
    return `--tmpfs ${dbPath}`;
  }
  if (serverArgs.includes("--dbpath")) {
    return "a tmpfs mount at the resolved --dbpath directory";
  }
  return `--tmpfs ${defaultDataDir("mongodb", image)}`;
}

function hasTmpfs(text: string): boolean {
  return text.includes("--tmpfs") || /--mount(?:=|\s+)type=tmpfs\b/.test(text);
}

function runHasTmpfs(options: Map<string, string>): boolean {
  if (options.has("--tmpfs")) {
    return true;
  }
  const mount = options.get("--mount");
  return mount !== undefined && /(?:^|,)type=tmpfs(?:,|$)/.test(mount);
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

function textHasFlushConfig(dbType: DbType, text: string): boolean {
  if (dbType === "mysql") {
    return mysqlHasConfig(text);
  }
  if (dbType === "postgres") {
    return postgresHasConfig(text);
  }
  if (dbType === "cockroachdb") {
    return /--store[= ]type=mem\b/.test(text);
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
  if (dbType === "postgres") {
    return postgresHasConfig(options, env);
  }
  return textHasFlushConfig(dbType, options);
}

interface ComposeInvocation {
  args: string[];
  files: string[];
  command: "up" | "start" | "run";
  requested: string[];
  noDeps: boolean;
}

interface ComposeServiceState {
  image?: string;
  file: string;
  tmpfs: boolean;
  command: string;
  profiles: boolean;
  dependsOn: string[];
  unresolved: boolean;
  unresolvedImage: boolean;
}

const DEFAULT_COMPOSE_FILES = [
  "compose.yml",
  "compose.yaml",
  "docker-compose.yml",
  "docker-compose.yaml",
] as const;
const MAX_COMPOSE_FILES = 8;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const COMPOSE_VALUE_FLAGS = new Set([
  "--exit-code-from",
  "--attach",
  "--no-attach",
  "--scale",
  "--pull",
  "--wait-timeout",
  "--timeout",
  "-e",
  "--env",
  "-l",
  "--label",
  "-p",
  "--publish",
  "-v",
  "--volume",
  "-w",
  "--workdir",
  "-u",
  "--user",
  "--name",
  "--entrypoint",
]);

function parseComposeInvocations(step: WorkflowStep): ComposeInvocation[] {
  return shellInvocations(step.run ?? "", false).flatMap(([tool, action, ...args]) => {
    if (tool !== "docker" || action !== "compose") {
      return [];
    }
    const files: string[] = [];
    let index = 0;
    while (args[index]?.startsWith("-")) {
      const arg = args[index++]!;
      if (arg === "-f" || arg === "--file") {
        const value = args[index++];
        if (value === undefined) {
          return [];
        }
        files.push(value);
        continue;
      }
      if (arg.startsWith("--file=")) {
        files.push(arg.slice("--file=".length));
        continue;
      }
      if (
        ["-p", "--project-name", "--project-directory", "--env-file", "--profile"].includes(arg)
      ) {
        index++;
        continue;
      }
      if (
        arg !== "--compatibility" &&
        !/^--(?:project-name|project-directory|env-file|profile)=/.test(arg)
      ) {
        return [];
      }
    }
    if (!["up", "start", "run"].includes(args[index] ?? "")) {
      return [];
    }
    const command = args[index] as ComposeInvocation["command"];
    const rest = args.slice(index + 1);
    const requested: string[] = [];
    for (let position = 0; position < rest.length; position++) {
      const arg = rest[position]!;
      if (COMPOSE_VALUE_FLAGS.has(arg)) {
        position++;
        continue;
      }
      if (!arg.startsWith("-")) {
        requested.push(arg);
      }
    }
    return [
      {
        args,
        files,
        command,
        requested,
        noDeps: args.includes("--no-deps"),
      },
    ];
  });
}

function composeHasDbHint(step: WorkflowStep, invocation: ComposeInvocation): boolean {
  return /\b(mysql|postgres|mongo|mongodb)\b(?!-)/i.test(
    `${invocation.args.join(" ")} ${step.name ?? ""}`,
  );
}

function composeFilesFromEnv(value: unknown): string[] {
  if (typeof value === "string") {
    return value
      .split(/[:\s]+/)
      .map((item) => item.trim())
      .filter(Boolean);
  }
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string" && item.trim() !== "");
  }
  return [];
}

function stepWorkingDirectory(job: WorkflowJob, step: WorkflowStep): string {
  if (step.workingDirectory) {
    return step.workingDirectory;
  }
  const defaults = job.raw.defaults;
  if (isRecord(defaults) && isRecord(defaults.run)) {
    const directory = defaults.run["working-directory"];
    if (typeof directory === "string") {
      return directory;
    }
  }
  return "";
}

function composeBaseDirectories(job: WorkflowJob, step: WorkflowStep): string[] {
  const base = stepWorkingDirectory(job, step);
  const changed: string[] = [];
  for (const match of (step.run ?? "").matchAll(
    /(?:^|[\n;&|(]\s*)(?:cd|pushd)\s+["']?([^\s;&|"']+)/g,
  )) {
    changed.unshift(path.posix.join(base, match[1]!));
  }
  // A `cd` before the invocation usually sets its working directory.
  return [...new Set([...changed, base])];
}

function composeFileGroups(
  workflow: WorkflowDocument,
  job: WorkflowJob,
  step: WorkflowStep,
  invocation: ComposeInvocation,
): string[][] | undefined {
  const configured =
    invocation.files.length > 0
      ? invocation.files
      : [
          ...composeFilesFromEnv(isRecord(job.raw.env) ? job.raw.env.COMPOSE_FILE : undefined),
          ...composeFilesFromEnv(
            isRecord(workflow.parsed?.env) ? workflow.parsed.env.COMPOSE_FILE : undefined,
          ),
        ];
  const names = configured.length > 0 ? configured : [...DEFAULT_COMPOSE_FILES];
  // Absolute paths are outside the repository scan context; fall back to the hint.
  if (names.some((name) => path.isAbsolute(name))) {
    return undefined;
  }
  const groups = composeBaseDirectories(job, step).map((base) => {
    const resolved = [
      ...new Set(names.map((name) => path.posix.normalize(path.posix.join(base, name)))),
    ];
    // Paths that escape the repository are outside the scan context.
    return resolved
      .filter((name) => name !== ".." && !name.startsWith("../"))
      .slice(0, MAX_COMPOSE_FILES);
  });
  return groups.filter((group) => group.length > 0);
}

async function readComposeFile(
  relativePath: string,
  context: RuleContext,
): Promise<string | undefined> {
  const scan = context.scanContext;
  if (scan) {
    const fullPath = scan.resolve(relativePath);
    if (!(await scan.pathExists(fullPath))) {
      return undefined;
    }
    return scan.readTextFileOrWarn(fullPath);
  }
  const index = context.fileIndex;
  if (!index || !(await index.fileExists(relativePath))) {
    return undefined;
  }
  return index.readTextFile(relativePath);
}

async function inspectComposeServices(
  files: string[],
  context: RuleContext,
): Promise<Map<string, ComposeServiceState> | undefined> {
  const services = new Map<string, ComposeServiceState>();
  let readable = 0;

  for (const file of files) {
    const text = await readComposeFile(file, context);
    if (text === undefined) {
      continue;
    }
    readable++;
    const document = parseDocument(text);
    if (document.errors.length > 0) {
      return undefined;
    }
    const value = document.toJS();
    if (!isRecord(value)) {
      return undefined;
    }
    // `include` pulls in services we cannot see from this file.
    if (value.include !== undefined) {
      return undefined;
    }
    if (!isRecord(value.services)) {
      continue;
    }

    for (const [name, definition] of Object.entries(value.services)) {
      if (!isRecord(definition)) {
        continue;
      }
      const state = services.get(name) ?? {
        file,
        tmpfs: false,
        command: "",
        profiles: false,
        dependsOn: [],
        unresolved: false,
        unresolvedImage: false,
      };
      state.file = file;
      if (typeof definition.image === "string") {
        state.image = definition.image;
        if (definition.image.includes("$")) {
          state.unresolvedImage = true;
        }
      }
      if (definition.tmpfs !== undefined) {
        state.tmpfs = true;
      }
      if (Array.isArray(definition.volumes)) {
        for (const volume of definition.volumes) {
          if (isRecord(volume) && volume.type === "tmpfs") {
            state.tmpfs = true;
          }
        }
      }
      const command = definition.command;
      if (typeof command === "string") {
        state.command += ` ${command}`;
      } else if (Array.isArray(command)) {
        state.command += ` ${command
          .filter((item): item is string => typeof item === "string")
          .join(" ")}`;
      }
      if (definition.extends !== undefined) {
        state.unresolved = true;
      }
      if (definition.profiles !== undefined) {
        state.profiles = true;
      }
      const dependsOn = definition.depends_on;
      if (Array.isArray(dependsOn)) {
        for (const item of dependsOn) {
          if (typeof item === "string") {
            state.dependsOn.push(item);
          }
        }
      } else if (isRecord(dependsOn)) {
        state.dependsOn.push(...Object.keys(dependsOn));
      }
      services.set(name, state);
    }
  }

  return readable > 0 ? services : undefined;
}

function composeServiceIsOptimized(dbType: DbType, state: ComposeServiceState): boolean {
  if (state.tmpfs) {
    return true;
  }
  return textHasFlushConfig(dbType, state.command);
}

function startedComposeServices(
  invocation: ComposeInvocation,
  services: Map<string, ComposeServiceState>,
): Set<string> {
  const known = new Set(services.keys());
  const explicit = invocation.requested.filter((name) => known.has(name));
  const started = new Set(explicit.length > 0 ? explicit : known);
  if (invocation.noDeps) {
    return started;
  }
  const queue = [...started];
  while (queue.length > 0) {
    const name = queue.pop()!;
    for (const dependency of services.get(name)?.dependsOn ?? []) {
      if (known.has(dependency) && !started.has(dependency)) {
        started.add(dependency);
        queue.push(dependency);
      }
    }
  }
  return started;
}

function composeTmpfsAdvice(dbType: DbType, image: string, command: string): string {
  if (dbType === "postgres") {
    const tmpfsPath = postgresTmpfsPath(image);
    return tmpfsPath
      ? `tmpfs: ${tmpfsPath}`
      : "a tmpfs mount at the verified PostgreSQL data directory (check PGDATA overrides)";
  }
  if (dbType === "mongodb") {
    const dbPath = mongodbDataPath(command);
    if (dbPath) {
      return `tmpfs: ${dbPath}`;
    }
    return command.includes("--dbpath")
      ? "a tmpfs mount at the resolved --dbpath directory"
      : `tmpfs: ${defaultDataDir("mongodb", image)}`;
  }
  return `tmpfs: ${defaultDataDir(dbType, image)}`;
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
      const serverNames = SERVER_NAMES[type];
      const entrypoint = command.options.get("--entrypoint");
      if (entrypoint !== undefined && !serverNames.includes(entrypoint.split("/").at(-1) ?? "")) {
        return false;
      }
      // An image used to run a client or an opaque script does not prove a DB server starts.
      const first = command.arguments[0];
      if (first && !first.startsWith("-") && ![...serverNames, ">", "<"].includes(first)) {
        return false;
      }
      if (runHasTmpfs(command.options)) {
        return false;
      }
      const redirect = command.arguments.findIndex((arg) => arg === ">" || arg === "<");
      const serverArgs = command.arguments.slice(0, redirect < 0 ? undefined : redirect).join(" ");
      return !textHasFlushConfig(type, serverArgs);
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

async function checkDockerComposeSteps(
  workflow: WorkflowDocument,
  meta: RuleMeta,
  job: WorkflowJob,
  context: RuleContext,
) {
  const findings: Diagnostic[] = [];

  for (const step of job.steps) {
    const emitted = new Set<string>();
    for (const invocation of parseComposeInvocations(step)) {
      if (invocation.args.some((arg) => arg === "--tmpfs" || arg.startsWith("--tmpfs="))) {
        continue;
      }

      const groups = composeFileGroups(workflow, job, step, invocation);
      let services: Map<string, ComposeServiceState> | undefined;
      for (const group of groups ?? []) {
        services = await inspectComposeServices(group, context);
        if (services) {
          break;
        }
      }
      const profileActive = invocation.args.some(
        (arg) => arg === "--profile" || arg.startsWith("--profile="),
      );
      const inspected = services
        ? [...services.entries()].flatMap(([name, state]) => {
            const dbType = state.image ? detectDbType(state.image) : undefined;
            return dbType ? [{ name, state, dbType }] : [];
          })
        : [];
      const started = services ? startedComposeServices(invocation, services) : new Set<string>();
      const startedDb = inspected.filter(({ name }) => started.has(name));
      // An unresolved database service could still be unoptimised; keep the hint.
      const unknownDb = inspected.some(
        ({ name, state }) =>
          started.has(name) && state.unresolved && (profileActive || !state.profiles),
      );

      if (services && startedDb.length > 0 && !unknownDb) {
        for (const { name, state, dbType } of startedDb) {
          if (!profileActive && state.profiles) {
            continue;
          }
          if (composeServiceIsOptimized(dbType, state)) {
            continue;
          }
          const key = `${state.file}\u0000${name}`;
          if (emitted.has(key)) {
            continue;
          }
          emitted.add(key);
          const info = DB_INFO[dbType];
          const advice = composeTmpfsAdvice(dbType, state.image!, state.command);
          findings.push(
            buildDiagnostic(workflow, meta, step.runNode ?? step.node, {
              severity: "warning",
              confidence: "medium",
              message: `Job "${job.id}" starts ${info.name} service "${name}" via \`docker compose\` without disk I/O optimization`,
              why: `${info.name} containers in CI write to disk by default. ${state.file} does not configure tmpfs or database I/O settings for the "${name}" service.`,
              suggestion: `For disposable test data only, add ${advice} to the "${name}" service in ${state.file}. ${configAdvice(dbType)} Verify memory limits and preserve durability tests.`,
              measurementHint: `Compare test duration before and after adding tmpfs or DB config to the "${name}" service in ${state.file}.`,
              aiHandoff: `In ${workflow.relativePath}, job "${job.id}", the step "${stepDisplayName(step)}" runs \`docker compose\` with ${state.file}. Verify the "${name}" service contains only disposable test data, then add ${advice}. ${handoffConfigNote(dbType)} Preserve durability tests.`,
              score: 45,
            }),
          );
        }
        continue;
      }

      // Only uninspectable files, unresolved database services, or variable
      // images fall back to the text hint.
      const variableImage = services
        ? [...started].some((name) => services.get(name)?.unresolvedImage === true)
        : false;
      if (services && !variableImage && !unknownDb) {
        continue;
      }

      if (!composeHasDbHint(step, invocation)) {
        continue;
      }
      if (emitted.has("hint")) {
        continue;
      }
      emitted.add("hint");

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
  }

  return findings;
}

export const dbIoReduceRule = {
  meta: ruleMeta,
  async check(workflow: WorkflowDocument, context: RuleContext) {
    const findings: Diagnostic[] = [];

    for (const job of workflow.jobs) {
      if (job.usesReusableWorkflow) {
        continue;
      }
      findings.push(
        ...checkServiceContainers(workflow, ruleMeta, job),
        ...checkDockerRunSteps(workflow, ruleMeta, job),
        ...(await checkDockerComposeSteps(workflow, ruleMeta, job, context)),
      );
    }

    return findings;
  },
};
