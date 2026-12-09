# CodSpeed Benchmarks

- Targets: `bench/analyze-repository.bench.ts` defines opencode TS, oxc Rust, and pytorch Python cases
- Workflow: `.github/workflows/codspeed.yml` — runs on PRs, main pushes, and dispatch; release tags do not start another benchmark
- Targets are shallow-cloned fresh each run; Node executes bundled Tinybench/CodSpeed API benchmarks
- Same-workflow matrix shards: micro, opencode, oxc, pytorch. `BENCH_SHARD` selects disjoint cases; unset runs all locally. Target SHAs and suite elapsed times are logged.
- Change target clones in the workflow and benchmark cases together; any failed task makes the runner fail

## Known Issues

- Individual benchmark failures are logged while other benches continue. The final exit status is nonzero if any task failed or did not complete.
- Register `withCodSpeed(new Bench(...))` before adding tasks. CodSpeed simulation executes captured callbacks directly and leaves Tinybench statistics `not-started`; a successfully awaited analysis run must not be failed for that state. The isolated simulation regression in `test/codspeed-benchmarks.test.ts` checks registration and failure propagation.
