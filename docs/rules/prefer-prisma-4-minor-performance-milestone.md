# prefer-prisma-4-minor-performance-milestone

Repositories still on early Prisma 4.x miss the 4.8.0 release, which roughly halved the query engine binary size and improved large-schema loading for the first query.

## Why it matters

Prisma 4.8.0 cut the query engine binary size by about 50% (for example, the Debian/OpenSSL 3.0 engine went from roughly 39 MB to 14 MB) and optimized how a large schema is loaded during initialization. Smaller engines and faster schema loading reduce download, install and cold-start work in CI. The actual gain depends on platform, schema size, and cache state.

## What it flags

A repository whose `prisma` or `@prisma/client` dependency resolves to a Prisma 4.x version below 4.8.0. Exact or lockfile-resolved versions are checked, along with closed ranges that cannot reach 4.8 (for example `~4.7.0` or `>=4.0.0 <4.8.0`); open ranges that could resolve to 4.8 or later are not flagged. When `prisma` and `@prisma/client` are on different majors, only the newest major is reported.

## Suggested action

If you are staying on Prisma 4.x, require `prisma` and `@prisma/client` at 4.8.0 or later and refresh the lockfile. Prisma 4 is no longer supported, so a newer major (which also removes the engine binary) should be handled as a separate migration.

## Verification

Compare Prisma install/generate time, first-query latency on a large schema, and total CI duration before and after the bump, keeping cache and runner state comparable.

## What the scanner does

Reads the root `package.json`, resolves `prisma` and `@prisma/client` through the existing lockfile helper, and reports when a resolved 4.x version is below 4.8.0.