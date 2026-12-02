# prefer-prisma-7-minor-performance-milestone

Repositories on Prisma 7.x below 7.10.0 miss the query-plan execution and query-setup optimizations added after the initial Rust-free release.

## Why it matters

Prisma 7.10.0 reduces ordinary query setup overhead by lazily building fluent-relation field maps in linear time, and optimizes query-plan execution by eagerly evaluating plans with one unconditional database operation and synchronously interpreting the rest; cached plans stay immutable. It builds on 7.4.0's query caching, which cut per-query compilation cost from roughly 0.1–1ms to 1–10µs at high cache-hit rates. Query-heavy CI suites can get faster, and install no longer needs the Rust engine binary. Be careful: Rust-free Prisma 7 connects more slowly per process in independent measurements, so suites that start many short-lived processes may see less gain or a regression. Measure total CI time, not just query time.

## What it flags

A repository whose `prisma` or `@prisma/client` dependency resolves to a Prisma 7.x version below 7.10.0. Exact or lockfile-resolved versions are checked, along with closed ranges that cannot reach 7.10 (for example `~7.3.0` or `>=7.0.0 <7.10.0`); open ranges that could resolve to 7.10 or later are not flagged. When `prisma` and `@prisma/client` are on different majors, only the newest major is reported.

## Suggested action

On Prisma 7.x below 7.10.0, move `prisma` and `@prisma/client` to 7.10.0 or later and refresh the lockfile. Keep the `prisma.config.ts`, driver adapter and generator setup unchanged.

## Verification

Compare total CI wall-clock time, per-process startup/connect time, query latency, memory and install time before and after, holding cache and runner state constant and including process-per-test-file workers.

## What the scanner does

Reads the root `package.json`, resolves `prisma` and `@prisma/client` through the existing lockfile helper, and reports when a resolved 7.x version is below 7.10.0.