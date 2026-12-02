# prefer-prisma-5-minor-performance-milestone

Repositories on Prisma 5.x below 5.17.0 miss the release that reduced `queryRaw` response size and serialization overhead, which can speed up large raw-query workloads.

## Why it matters

Prisma 5.17.0 changed the `queryRaw` response format to reduce its average size, cutting serialization CPU overhead and memory use. The upstream report shows up to 2x faster `queryRaw` for large result sets. The gain depends on how much a workload uses `queryRaw` and on result size, so it is not a blanket CI speedup.

## What it flags

A repository whose `prisma` or `@prisma/client` dependency resolves to a Prisma 5.x version below 5.17.0. Exact or lockfile-resolved versions are checked, along with closed ranges that cannot reach 5.17 (for example `~5.10.0` or `>=5.0.0 <5.17.0`); open ranges that could resolve to 5.17 or later are not flagged. When `prisma` and `@prisma/client` are on different majors, only the newest major is reported.

## Suggested action

If you use `queryRaw` on large datasets while on Prisma 5.x, move `prisma` and `@prisma/client` to 5.17.0 or later and refresh the lockfile. Projects without `queryRaw`-heavy CI paths should not expect a measurable gain.

## Verification

Compare `queryRaw` latency, peak memory, and total job time on representative large result sets before and after the bump, holding cache and runner state constant.

## What the scanner does

Reads the root `package.json`, resolves `prisma` and `@prisma/client` through the existing lockfile helper, and reports when a resolved 5.x version is below 5.17.0.