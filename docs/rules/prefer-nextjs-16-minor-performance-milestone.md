# prefer-nextjs-16-minor-performance-milestone

Workflow build evidence uses executed Next.js commands, not labels, comments or displayed examples. Supported wrappers/substitutions and independent repository version advice remain available; version gates and scoring are unchanged.

Workflow findings use root dependency version evidence. Unresolved ranges crossing 16.5 are not treated as old installed versions.

## What it flags

Flags workflows that visibly run `next build` when the repository depends on Next.js `16.0` through `16.4`.

The rule recommends `16.5.x` because that is the main 16.x CI/build milestone.

## Why it matters

Next.js `16.5` focuses on Turbopack build performance. Vercel's dashboard benchmarks report **~4.2x faster cold compilation**, **~2x faster full cold production builds**, **38% less peak compile memory**, and a **14% smaller on-disk cache**. Automatic disk cache cleanup is also enabled by default.

Earlier 16.x releases contribute to the same target:

- `16.3` enabled Turbopack's persistent filesystem cache for `next build` by default, so repeat CI builds can reuse prior work (Vercel reports up to **5.5x faster repeat builds** when `.next/cache` is restored between runs).
- `16.4` reduced the Turbopack disk cache size by 20–25%, generated smaller production bundles, and improved the Rust React Compiler's memory and compile time.
- `16.1` and `16.2` mostly improved the dev server (filesystem cache for `next dev`, faster `next dev` startup), not production builds.

## Current heuristic

The rule requires both:

- a detectable `next` dependency in root `package.json`
- a workflow job that visibly runs `next build`

It does not flag Next.js `16.5` or newer, and it does not cover Next.js 15 (which reached end of life on 2026-10-21).

## When to ignore it

Ignore this finding when:

- the project is intentionally pinned below `16.5` for compatibility reasons
- the visible workflow job does not represent a meaningful Next.js production build

## Suggested verification

- Compare `next build` wall-clock time for cold and warm runs with and without a restored `.next/cache`
- Compare peak build memory and the size of `.next/cache` if CI exposes them
- Confirm a `.next/cache` cache step exists, otherwise the filesystem cache cannot help (see `missing-next-build-cache`)

## Sources

- https://nextjs.org/blog/next-16
- https://nextjs.org/blog/next-16-1
- https://nextjs.org/blog/next-16-2
- https://nextjs.org/blog/next-16-3-turbopack
- https://nextjs.org/blog/next-16-4
- https://nextjs.org/blog/next-16-5
