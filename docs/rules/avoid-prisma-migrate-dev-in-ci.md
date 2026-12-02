# avoid-prisma-migrate-dev-in-ci

`prisma migrate dev` is a development command: it creates a shadow database, runs drift detection, and may prompt for input. Running it in CI is slower and less predictable than applying already-reviewed migrations.

## Why it matters

In CI, migrations are already committed. `prisma migrate dev` still creates a shadow database and checks for drift, adding avoidable overhead and risking interactive prompts on non-interactive runners. `prisma migrate deploy` applies committed migrations directly. For verification-only needs, `prisma migrate diff` or `prisma validate` are cheaper.

## What it flags

A workflow step whose shell command runs `prisma migrate dev` (including `npx prisma migrate dev`, `npx prisma@5.20.0 migrate dev`, `bunx prisma migrate dev`, etc.) without `--create-only`. Commands using `--create-only` for migration-generation checks are allowed.

## Suggested action

Replace `prisma migrate dev` with `prisma migrate deploy` in CI steps, or with a verification-only command such as `prisma migrate diff` / `prisma validate`. Keep `prisma migrate dev` for local development and migration authoring.

## Verification

Compare CI database setup time before and after switching from `prisma migrate dev` to `prisma migrate deploy`.

## What the scanner does

Scans workflow command text across GitHub Actions, Buildkite, GitLab CI, and CircleCI for consecutive `prisma migrate dev` tokens, excluding printed examples (echo/printf) and `--create-only` invocations.