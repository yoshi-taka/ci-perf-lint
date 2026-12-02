# `db-io-reduce`

Shell starts use shared command extraction and Docker option/image ownership. A database name in a container label, name or display string is not a database image. Tmpfs options and server configuration must belong to the same run; printed settings or another container's settings do not optimize it. Explicit client/script commands and unknown entrypoints are not assumed to start a DB server. Compose still uses medium-confidence DB hints, but requires an actual Compose invocation; other commands' output is not a hint. Existing structured service-option/environment heuristics remain separate.

Database service containers and ad-hoc `docker run` commands in CI write to disk by default. On GitHub Actions hosted runners, this causes unnecessary I/O overhead that can significantly slow down test suites.

Optimise by either:

1. **Using `--tmpfs`** to mount the database data directory as an in-memory filesystem.
2. **Configuring the database to reduce disk I/O** (disk flushes are a major source of I/O overhead on CI runners):
   - **MySQL**: Set `innodb_flush_log_at_trx_commit=2`.
   - **PostgreSQL**: Set `fsync=off` in `postgresql.conf` or the server command line, not client `PGOPTIONS`.

MongoDB offers no supported server flag for this: since 6.1 it always enables journaling and removed `--nojournal` and `storage.journal.enabled`. Use `--tmpfs` at the data directory (`/data/db` by default, or the `--dbpath` value) instead. Bitnami images use `/bitnami/mongodb` (`/bitnami/mysql` and `/bitnami/postgresql` for the other databases), so the advice follows the image rather than the upstream default. The in-memory storage engine exists only in MongoDB Enterprise, so it is not a general recommendation.

Use these options only for disposable, reproducible test data. Check memory limits and retain normal durability settings for durability/recovery tests. A tmpfs mount counts toward the container memory limit, so a large mount can trigger OOM kills.
For the official PostgreSQL image, mount `/var/lib/postgresql/data` through version 17 and `/var/lib/postgresql` for version 18 and later. An explicit `PGDATA` overrides this advice; verify the actual directory for custom images or unpinned tags.

## Scope

This rule checks three patterns:

- **Service containers**: `jobs.<id>.services.*.image` matching MySQL, PostgreSQL, or MongoDB server images.
- **Direct `docker run`**: Steps that call `docker run` with one of those images.
- **`docker compose`**: Steps that call `docker compose up/start/run` when the step name or command mentions MySQL, PostgreSQL, or MongoDB.

MongoDB images recognised: `mongo`, `bitnami/mongodb`, `mongodb/mongodb-community-server`, and `mongodb/mongodb-enterprise-server`. Client and tool images are not matched.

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
