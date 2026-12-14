export type DbType =
  "mysql" | "postgres" | "mongodb" | "clickhouse" | "cockroachdb" | "minio" | "kafka" | "rabbitmq";

export const DB_INFO: Record<DbType, { name: string; dataDir: string }> = {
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

export function defaultDataDir(dbType: DbType, image: string): string {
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

export function postgresTmpfsPath(
  image: string,
  env?: Record<string, unknown>,
): string | undefined {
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

export function detectDbType(image: string): DbType | undefined {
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
    n === "minio/minio" ||
    n.startsWith("minio/minio:") ||
    n === "bitnami/minio" ||
    n.startsWith("bitnami/minio:")
  ) {
    return "minio";
  }
  if (
    /^apache\/kafka(?:-native)?(?:[:@]|$)/.test(n) ||
    /^bitnami\/kafka(?:[:@]|$)/.test(n) ||
    /^confluentinc\/cp-kafka(?:[:@]|$)/.test(n)
  ) {
    return "kafka";
  }
  if (
    n === "rabbitmq" ||
    n.startsWith("rabbitmq:") ||
    n === "bitnami/rabbitmq" ||
    n.startsWith("bitnami/rabbitmq:")
  ) {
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

export function mongodbDataPath(serverArgs: string): string | undefined {
  const dbPath = /--dbpath(?:=|\s+)(\S+)/.exec(serverArgs)?.[1];
  return dbPath && /^\/[\w/.-]+$/.test(dbPath) ? dbPath : undefined;
}

function mountParameterValue(value: string, name: string): string | undefined {
  for (const part of value.split(",")) {
    const equal = part.indexOf("=");
    if (equal > 0 && part.slice(0, equal).trim() === name) {
      return part.slice(equal + 1).trim();
    }
  }
  return undefined;
}

/** tmpfs mount targets from docker/compose option text. */
export function tmpfsMountPaths(text: string): string[] {
  const paths: string[] = [];
  for (const match of text.matchAll(/--tmpfs(?:=|\s+)(?:"([^"]+)"|'([^']+)'|(\S+))/g)) {
    const value = match[1] ?? match[2] ?? match[3] ?? "";
    const mountPath = value.split(":")[0];
    if (mountPath) {
      paths.push(mountPath);
    }
  }
  for (const match of text.matchAll(/--mount(?:=|\s+)(?:"([^"]+)"|'([^']+)'|(\S+))/g)) {
    const value = match[1] ?? match[2] ?? match[3] ?? "";
    if (mountParameterValue(value, "type") !== "tmpfs") {
      continue;
    }
    const target =
      mountParameterValue(value, "target") ??
      mountParameterValue(value, "destination") ??
      mountParameterValue(value, "dst");
    if (target) {
      paths.push(target);
    }
  }
  return paths;
}

function dockerOptionTmpfsPaths(options: Map<string, string>): string[] {
  const text = [...options]
    .map(([name, value]) => (value === "true" ? name : `${name} ${value}`))
    .join(" ");
  return tmpfsMountPaths(text);
}

/** The database directory the container writes to. */
export function resolveDataDir(
  dbType: DbType,
  image: string,
  serverArgs = "",
  env?: Record<string, unknown>,
): string {
  if (dbType === "postgres") {
    return postgresTmpfsPath(image, env) ?? defaultDataDir(dbType, image);
  }
  if (dbType === "mongodb") {
    return mongodbDataPath(serverArgs) ?? defaultDataDir(dbType, image);
  }
  return defaultDataDir(dbType, image);
}

export function tmpfsCoversDataDir(paths: readonly string[], dataDir: string): boolean {
  return paths.some((mountPath) => {
    const normalized = mountPath.replace(/\/+$/, "") || "/";
    return dataDir === normalized || dataDir.startsWith(`${normalized}/`);
  });
}

function mysqlHasConfig(text: string): boolean {
  const match = /innodb[_-]flush[_-]log[_-]at[_-]trx[_-]commit(?:=|\s+)(\d+)\b/i.exec(text);
  return match?.[1] === "0" || match?.[1] === "2";
}

function postgresHasConfig(text: string): boolean {
  return /(?:^|[\s,])-c\s+fsync\s*=\s*off\b|(?:^|[\s,])fsync\s*=\s*off\b/i.test(text);
}

export function textHasFlushConfig(dbType: DbType, text: string): boolean {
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

export function serviceIsOptimized(
  dbType: DbType,
  image: string,
  options: string,
  env?: Record<string, unknown>,
): boolean {
  if (tmpfsCoversDataDir(tmpfsMountPaths(options), resolveDataDir(dbType, image, "", env))) {
    return true;
  }
  return textHasFlushConfig(dbType, options);
}

export function runHasTmpfsOverDataDir(
  dbType: DbType,
  image: string,
  options: Map<string, string>,
  serverArgs: string,
): boolean {
  return tmpfsCoversDataDir(
    dockerOptionTmpfsPaths(options),
    resolveDataDir(dbType, image, serverArgs),
  );
}
