# node --run workspace collector validation — 2026-12-03

## Outcome and scope

`prefer-node-run-over-npm-run` now audits root and declared workspace manifests.
Package lifecycle/env evidence stays with its owning manifest; `.npmrc` evidence
is restricted to its directory and ancestors through the repository root.
Sibling settings/hooks cannot be borrowed. Setting values are never reported.

The package-script gate also recognizes child-only scripts, including pnpm repos
without a root manifest. Existing workflow findings retain their repository-wide
evidence; this change does not resolve workflow working directories.

Only simple local delegations with an existing string script target qualify.
Directory-changing/sourced-shell scripts and npm workspace/prefix flags are
excluded rather than assigned potentially incorrect local evidence.
Discovery retains the shared literal/`*`/`**`/exclusion subset and fixture/output
exclusions. Unsupported declarations warn rather than broadening discovery.

No claim of drop-in compatibility: ancestor/local `.npmrc` files are potential
evidence, not npm's effective-config resolution. User/global config, overrides,
Node version, indirect shell effects and actual runtime savings remain unverified.
Hooks such as `postlint` must be preserved explicitly before applying advice.

## Reproduction

- Baseline tool: `12dff1ff3a6bfd3740498b4947ce3b0494ccd4d8`.
- Candidate: this change's source, tests and optional formal checker.
- Local snapshot/artifacts directory:
  `/private/var/folders/9x/tghbn0ts43jglw6zfp68x78r0000gn/T/opencode/node-run-workspaces.kBlCk0/`.
- `implementation.tar.gz` contains the candidate files listed below;
  `validate.ts` runs baseline and candidate through `analyzeRepository`;
  `results.json` retains paths, lines, commands and AI handoffs.
- Snapshot files: `src/repository-npm-compatibility.ts`,
  `src/repository-signals-aux.ts`,
  `src/repository-diagnostics/package-json-node-run.ts`,
  `src/repository-diagnostics/gates.ts`,
  `test/analyze-repository-node-run-workspaces.test.ts`,
  `docs/rules/prefer-node-run-over-npm-run.md`,
  `formal/node-run-workspaces.ts`, `formal/package.json`.
- Baseline source was extracted with `git archive` into `baseline/`; dependency
  resolution used a symlink to the tool's existing `node_modules`.
- Both real repositories were full shallow clones, without submodule recursion,
  dependency installation or execution of their scripts.
- Analyzer options: `targetPath: "."`, `mode: "strict"`, `topCount: 10000`;
  counts below filter this rule to `package.json` locations only.
- Commands: `bun <artifacts>/validate.ts`,
  `bun run --cwd formal verify:node-run-workspaces`.

The local archive preserves the uncommitted implementation used for the run;
the source/tests/formal checker in this change are the durable reproduction
inputs if temporary artifacts are removed.

## Pinned real repositories

| Repository | Revision | Declared manifests incl. root | Baseline | Candidate |
|---|---|---:|---:|---:|
| https://github.com/npm/cli | `52b10b26312cfdc9865de40106f10d154af62691` | 17 | 0 | 48 |
| https://github.com/vercel/turborepo | `3bf4291969816ed8bd0276492c59c7ce0ded648a` | 21 | 0 | 1 |

- **TP: npm CLI, 48 delegations across 16 child manifests.**
  Examples: `workspaces/libnpmexec/package.json:36` (`lint` → `eslint`),
  `:37` (`posttest` → `lint`), `:41` (`lintfix` → `eslint -- --fix`);
  `workspaces/arborist/package.json:56`, `:59`, `:60` show the same forms.
  The `posttest` handoffs explicitly retain the local `postlint` evidence.
  This validates conditional review advice, not the safety of deleting hooks.
- **TP: Turborepo, 1 delegation.**
  `packages/turbo-vsc/package.json:28`,
  `vscode:prepublish` → `esbuild-base -- --minify`, with the target declared locally.
- **TN controls:** npm CLI's direct `eslint`/`tap` scripts are not delegation
  findings. Turbo VSC's `copy` uses pnpm and produces no npm-run finding.
  `packages/turbo` is explicitly excluded by `pnpm-workspace.yaml:5` and emits
  none (its scripts are also nonqualifying, so this alone does not isolate the
  exclusion; the dedicated regression supplies a qualifying excluded package).
- **FP/FN search:** independently enumerate direct, literal `npm run` /
  `npm run-script` sources with same-manifest targets across all 38 selected
  manifests. Their 49 path/script pairs exactly match candidate findings.
  Source lines and declaration membership were checked for every finding.
  Within this direct-command corpus, no FP or remaining FN observed.
  The previous 49 absent child findings are covered by the expansion.
- **Unresolved:** arbitrary shell/indirect invocations, runtime speedup,
  effective npm config precedence, complete workflow-to-package mapping,
  and real-repository Bun/Yarn-specific execution behavior.
  Bun/Yarn declaration shapes have synthetic integration coverage only.

Real script shapes are retained in
`test/analyze-repository-node-run-workspaces.test.ts`.

## Bounded formal check and implementation connection

Tool: existing optional `z3-solver` 5.4.1; no new dependency or CI integration.
Experiment ran in the temporary directory first, then was retained as
`formal/node-run-workspaces.ts`.

Model: root, one candidate workspace and one sibling, with boolean declaration,
script-call and lifecycle-hook evidence. A call stored in a manifest is itself
script evidence. No gate outcome or compatibility conclusion is assumed.

Checked:

1. A child-only positive is satisfiable (SAT).
2. An eligible child call blocked by the modeled tooling/script gates has no
   counterexample (UNSAT).
3. An emitted package's modeled hook evidence differing from its local hook
   has no counterexample (UNSAT).
4. Intentionally root-only gates admit a missed-child counterexample (SAT).
5. Intentionally merged root/local/sibling hooks admit foreign evidence (SAT).

The simple model encodes the intended scoped dataflow, not a proof of TypeScript
or npm behavior. Connect it to the actual analyzer with all 32 combinations of
workspace declaration, root/child/sibling hook bits and root script presence:
emission and local-hook evidence agree in all cases.

Ordinary entrypoint regressions additionally cover absent root manifests,
ancestor/local/sibling npmrc files, redaction, missing local targets, cwd changes,
npm flags, malformed siblings, fixtures/output and mixed package managers.
Model scope excludes shell/config resolution and arbitrary package graphs.

## Verification

- Focused suite: 118 passed before the final real-source-shape regression;
  all 11 new workspace tests passed in the final full suite.
- `bun run lint`: pass after renaming a shadowed loop variable caught by the
  existing no-shadow lint guard; no new prevention mechanism needed.
- `bun run audit:static`: pass.
- `bun run test`: 9,888 pass, 1 skip, 0 fail (421 files).
- Optional Z3 check plus 32 analyzer comparisons: pass.
- `git diff --check`: pass.

No CI workload or external repository script was executed, and no performance
benefit was measured. No commit/push performed.
