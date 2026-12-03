# avoid-prisma-migrate-dev-in-ci

`prisma migrate dev` is a development command: it creates a shadow database, runs drift detection, and may prompt for input. Running it in CI is slower and less predictable than applying already-reviewed migrations.

## Why it matters

When migrations are committed, `prisma migrate deploy` applies them directly. `prisma migrate dev` still creates a shadow database and checks for drift, adding avoidable overhead and risking interactive prompts on non-interactive runners. Some example/test repositories do not commit migrations: `migrate deploy` alone will not create their schema. For a disposable CI test database in that case, use `prisma db push`. For verification-only needs, consider `prisma migrate diff` or `prisma validate`.

## What it flags

A workflow step whose shell command runs `prisma migrate dev` (including `npx prisma migrate dev`, `npx prisma@5.20.0 migrate dev`, `bunx prisma migrate dev`, etc.) without `--create-only`. Commands using `--create-only` for migration-generation checks are allowed.

## Suggested action

Check committed migrations for the selected schema first. Use `prisma migrate deploy` with committed migrations, or `prisma db push` when CI creates a disposable test database without migrations. Do not use `db push` as a production migration substitute. Use `prisma migrate diff` / `prisma validate` only for verification, not database setup. Keep `prisma migrate dev` for local development and migration authoring.

## Verification

Compare CI database setup time before and after the change. Confirm the expected schema exists and database tests still pass.

## What the scanner does

Scans workflow command text across GitHub Actions, Buildkite, GitLab CI, and CircleCI for consecutive `prisma migrate dev` tokens, excluding printed examples (echo/printf) and `--create-only` invocations.
