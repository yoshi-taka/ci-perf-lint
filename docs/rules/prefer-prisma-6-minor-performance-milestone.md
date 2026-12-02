# prefer-prisma-6-minor-performance-milestone

Repositories on Prisma 6.x below 6.16.0 miss the release that made the Rust-free ORM and driver adapters generally available, along with the ESM-first `prisma-client` generator.

## Why it matters

Prisma 6.16.0 makes the Rust-free ORM (query compiler) and driver adapters generally available and promotes the ESM-first `prisma-client` generator. That removes the Rust query engine binary from the client, lowering install and bundle size, reducing CPU overhead, and improving type-checking performance; upstream benchmarks also show faster queries. The bundling and startup gains require opting into the new generator and engine type, so a version bump alone may not change runtime behavior.

## What it flags

A repository whose `prisma` or `@prisma/client` dependency resolves to a Prisma 6.x version below 6.16.0. Exact or lockfile-resolved versions are checked, along with closed ranges that cannot reach 6.16 (for example `~6.12.0` or `>=6.0.0 <6.16.0`); open ranges that could resolve to 6.16 or later are not flagged. When `prisma` and `@prisma/client` are on different majors, only the newest major is reported.

## Suggested action

On Prisma 6.x, move `prisma` and `@prisma/client` to 6.16.0 or later, then evaluate the Rust-free `prisma-client` generator with `engineType = "client"` and a driver adapter for your database. Keep the existing generator until the migration is verified.

## Verification

Compare install/generate time, generated client size, type-check time, peak memory and query latency before and after enabling the Rust-free generator, holding cache and runner state constant.

## What the scanner does

Reads the root `package.json`, resolves `prisma` and `@prisma/client` through the existing lockfile helper, and reports when a resolved 6.x version is below 6.16.0.