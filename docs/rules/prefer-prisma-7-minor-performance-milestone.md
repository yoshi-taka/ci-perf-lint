# prefer-prisma-7-minor-performance-milestone

Repositories on Prisma 7.x below 7.4.0 miss the query caching layer that cuts repeated query compilation cost, plus partial indexes.

## Why it matters

Prisma 7.4.0 added a query caching layer that cuts per-query compilation cost from roughly 0.1–1ms to 1–10µs at high cache-hit rates, plus partial indexes, on top of Prisma 7's Rust-free query compiler. Query-heavy CI suites can get faster, and install no longer needs the Rust engine binary. Be careful: Rust-free Prisma 7 connects more slowly per process in independent measurements, so suites that start many short-lived processes may see less gain or a regression. Measure total CI time, not just query time.

## What it flags

A repository whose `prisma` or `@prisma/client` dependency resolves to a Prisma 7.x version below 7.4.0. Exact or lockfile-resolved versions are checked; open ranges that could resolve to 7.4 or later are not flagged.

## Suggested action

On Prisma 7.x below 7.4.0, move `prisma` and `@prisma/client` to 7.4.0 or later and refresh the lockfile. Target the latest 7.x stable if you also want the later query-plan execution reductions. Keep the `prisma.config.ts`, driver adapter and generator setup unchanged.

## Verification

Compare total CI wall-clock time, per-process startup/connect time, query latency, memory and install time before and after, holding cache and runner state constant and including process-per-test-file workers.

## What the scanner does

Reads the root `package.json`, resolves `prisma` and `@prisma/client` through the existing lockfile helper, and reports when a resolved 7.x version is below 7.4.0.