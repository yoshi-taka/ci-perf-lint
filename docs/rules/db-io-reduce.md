# `db-io-reduce`

Shell starts use shared command extraction and Docker option/image ownership. A database name in a container label, name or display string is not a database image. Tmpfs options and server configuration must belong to the same run; printed settings or another container's settings do not optimize it. Explicit client/script commands and unknown entrypoints are not assumed to start a DB server. Compose reads the referenced files when it can resolve them; only unresolved files fall back to medium-confidence DB hints. Other commands' output is not a hint. Existing structured service-option/environment heuristics remain separate.

Database and datastore service containers and ad-hoc `docker run` commands in CI write to disk by default. On GitHub Actions hosted runners, this causes unnecessary I/O overhead that can significantly slow down test suites.

Optimise by either:

1. **Using `--tmpfs` or `--mount type=tmpfs`** to mount the data directory as an in-memory filesystem.
2. **Configuring the store to reduce disk I/O** (disk flushes are a major source of I/O overhead on CI runners):
   - **MySQL**: Set `innodb_flush_log_at_trx_commit=2`.
   - **PostgreSQL**: Set `fsync=off` in `postgresql.conf` or the server command line, not client `PGOPTIONS`.
   - **CockroachDB**: Start with `--store=type=mem` for disposable data.

MongoDB, ClickHouse, MinIO, Kafka, and RabbitMQ offer no supported server flag for this in CI, so tmpfs is the lever. MongoDB since 6.1 always enables journaling and removed `--nojournal` and `storage.journal.enabled`; its in-memory storage engine exists only in MongoDB Enterprise. Bitnami images use `/bitnami/...` paths (`/bitnami/mysql`, `/bitnami/mariadb`, `/bitnami/postgresql`, `/bitnami/mongodb`, `/bitnami/kafka`, `/bitnami/rabbitmq`, `/bitnami/minio/data`), so the advice follows the image rather than the upstream default.

Use these options only for disposable, reproducible test data. Check memory limits and retain normal durability settings for durability/recovery tests. A tmpfs mount counts toward the container memory limit, so a large mount can trigger OOM kills.
For the official PostgreSQL image, mount `/var/lib/postgresql/data` through version 17 and `/var/lib/postgresql` for version 18 and later. An explicit `PGDATA` overrides this advice; verify the actual directory for custom images or unpinned tags. The same version split is applied to derivatives whose tag names the PostgreSQL major version (`pg17`, `pg18`).

## Scope

This rule checks three patterns:

- **Service containers**: `jobs.<id>.services.*.image` matching a recognised database or datastore server image.
- **Direct `docker run`**: Steps that call `docker run` with one of those images.
- **`docker compose`**: Steps that call `docker compose up/start/run`. The referenced files are resolved from `-f`/`--file`, then the first defined `env.COMPOSE_FILE` among step, job and workflow, then the default `compose.yml`, `compose.yaml`, `docker-compose.yml`, `docker-compose.yaml` in the step's working directory. Each recognised service is checked for a tmpfs mount that covers its data directory, a `volumes: type: tmpfs` mount at that directory, or a flush-reducing `command`.

A tmpfs mount only counts when its target covers the database data directory (including a `PGDATA` or `--dbpath` override); an unrelated mount such as `/tmp` is not an optimization. For PostgreSQL, `PGOPTIONS` is a client setting and does not count: only server arguments such as `-c fsync=off` do. MySQL family counts `innodb_flush_log_at_trx_commit=0` or `=2`, not `=1`.

Compose falls back to the older medium-confidence hint when the file is missing, an absolute path is used, the YAML has errors, `include` is present, a service uses `extends`, or a started service's image contains a variable. Each `docker compose` invocation uses the `cd`/`pushd`/`popd` directory in effect at its position in the step script, relative to the step's configured working directory; subshell and `if` blocks restore their entry directory, and a later `cd` does not change an earlier invocation. Absolute or variable `cd` targets fall back to the step working directory. When several files are given, services and their settings are merged; later files override `image`. A mounted `postgresql.conf` or `my.cnf` is not inspected. Only services the invocation starts are checked: explicit `up`/`start`/`run` targets plus their `depends_on` chain, unless `--no-deps` is given. Services with `profiles` start when an active `--profile` or `COMPOSE_PROFILES` matches, or when the service is an explicit target. `COMPOSE_PROFILES` is read from step, job or workflow `env` with the most specific definition winning, and its profiles are combined with CLI `--profile` values.

MongoDB images recognised: `mongo`, `bitnami/mongodb`, `mongodb/mongodb-community-server`, and `mongodb/mongodb-enterprise-server`. MySQL-family images include `mysql`, `mariadb`, `percona`, `percona/percona-server`, and their Bitnami variants. PostgreSQL-family images include `postgres`, `postgis`, `bitnami/postgresql`, `timescale/timescaledb`, `pgvector/pgvector`, and `supabase/postgres`. Other datastores: `clickhouse` and `clickhouse/clickhouse-server` (data `/var/lib/clickhouse`), `cockroachdb/cockroach` (`/cockroach/cockroach-data`), `minio/minio` and `bitnami/minio` (`/data`), Kafka images (`apache/kafka` defaults to `/tmp/kraft-combined-logs`, `confluentinc/cp-kafka` to `/var/lib/kafka/data`, `wurstmeister/kafka` to `/kafka/kafka-logs`; check `KAFKA_LOG_DIRS`), and `rabbitmq` and `bitnami/rabbitmq` (`/var/lib/rabbitmq`). Images from other registries are recognised when the final path segment is exactly `postgres`, `postgresql`, `mysql`, `mariadb`, `mongo`, `mongodb`, `clickhouse`, `clickhouse-server`, `cockroach`, `minio`, `kafka`, or `rabbitmq` (for example `ghcr.io/org/postgres`). Client and tool images such as `minio/mc` and `kafka-ui` are not matched.

## Examples

### Not optimal

```yaml
services:
  mysql:
    image: mysql:8
    env:
      MYSQL_ALLOW_EMPTY_PASSWORD: yes
```

```yaml
steps:
  - run: docker run -d -p 3306:3306 mysql:8
```

### Optimal (tmpfs)

```yaml
services:
  mysql:
    image: mysql:8
    options: --tmpfs /var/lib/mysql
    env:
      MYSQL_ALLOW_EMPTY_PASSWORD: yes
```

### PostgreSQL 18 service (tmpfs)

```yaml
services:
  postgres:
    image: postgres:18
    options: --tmpfs /var/lib/postgresql
    env:
      POSTGRES_PASSWORD: password
```

For `docker run`, a server configuration alternative is `docker run postgres:18 -c fsync=off` (with credentials and other required options added). GitHub Actions service `options` accepts Docker flags, not PostgreSQL server arguments; use a mounted server configuration or a suitable image for server settings.

### MongoDB service (tmpfs)

```yaml
services:
  mongo:
    image: mongo:8
    options: --tmpfs /data/db
```

For a custom data path, mount the directory passed to `--dbpath` instead:

```yaml
steps:
  - run: docker run -d --tmpfs /custom/db mongo:8 --dbpath /custom/db
```

### Compose file (tmpfs)

```yaml
# compose.yml
services:
  db:
    image: postgres:17
    tmpfs:
      - /var/lib/postgresql/data
```

Long volume syntax works too:

```yaml
services:
  mongo:
    image: mongo:8
    volumes:
      - type: tmpfs
        target: /data/db
```

An anonymous volume such as `volumes: [/var/lib/mysql]` is disk-backed, not tmpfs, so it does not count as an optimization.
