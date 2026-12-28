# Publish

The maintained release procedure is [docs/publishing.md](docs/publishing.md).

- Prepare with `bash scripts/check-blood.sh all`, `blood test`, and `scripts/package-npm.sh` (which runs `scripts/check-package-contents.ts` on the packed tarball).
- Publish only the `ci-perf-lint` package. The scoped package and wrapper are retired and are not republished.
- Publish via a single `v<version>` tag or the Publish workflow's manual dispatch.
- The workflow validates the `ci-perf-lint` name and version, skips an already-published version, and can resume after a partial publish.
- Push only the intended tag. Never use `git push --tags`.
