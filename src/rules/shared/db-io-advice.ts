import {
  defaultDataDir,
  mongodbDataPath,
  postgresTmpfsPath,
  type DbType,
} from "./db-io-decision.ts";

export const SERVER_NAMES: Record<DbType, string[]> = {
  mysql: ["mysqld", "mariadbd"],
  postgres: ["postgres"],
  mongodb: ["mongod"],
  clickhouse: ["clickhouse-server", "clickhouse"],
  cockroachdb: ["cockroach", "start", "start-single-node"],
  minio: ["minio", "server"],
  kafka: ["kafka-server-start.sh", "kafka-server-start", "kafka"],
  rabbitmq: ["rabbitmq-server", "rabbitmq"],
};

// PostgreSQL 18 moved the official data directory one level up; derivatives follow it.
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

export function configAdvice(dbType: DbType): string {
  return CONFIG_ADVICE[dbType].service;
}

export function dockerConfigAdvice(dbType: DbType): string {
  return CONFIG_ADVICE[dbType].docker;
}

export function handoffConfigNote(dbType: DbType): string {
  return CONFIG_ADVICE[dbType].handoff;
}

export function handoffServiceNote(dbType: DbType): string {
  if (dbType === "postgres") {
    return "GitHub service options are Docker options, not postgres server arguments.";
  }
  if (dbType === "mongodb") {
    return "GitHub service options are Docker options, not mongod arguments.";
  }
  return "GitHub service options are Docker options, not server arguments.";
}

export function postgresTmpfsAdvice(image: string, env?: Record<string, unknown>): string {
  const tmpfsPath = postgresTmpfsPath(image, env);
  if (tmpfsPath) {
    return `--tmpfs ${tmpfsPath}`;
  }
  if (env?.PGDATA !== undefined) {
    return "a tmpfs mount at the resolved PGDATA directory";
  }
  return "a tmpfs mount at the image's verified data directory (official PostgreSQL 18+: /var/lib/postgresql; 17 and earlier: /var/lib/postgresql/data); check PGDATA overrides";
}

export function mongodbTmpfsAdvice(serverArgs: string, image: string): string {
  const dbPath = mongodbDataPath(serverArgs);
  if (dbPath) {
    return `--tmpfs ${dbPath}`;
  }
  if (serverArgs.includes("--dbpath")) {
    return "a tmpfs mount at the resolved --dbpath directory";
  }
  return `--tmpfs ${defaultDataDir("mongodb", image)}`;
}
