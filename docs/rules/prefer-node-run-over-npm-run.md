# `prefer-node-run-over-npm-run`

Detects simple GitHub Actions steps and package.json scripts that run package scripts through `npm run` when `node --run` may be a lower-overhead replacement.

Why this rule exists:

- `node --run <script>` can avoid npm startup overhead for simple package-script execution on recent Node.js versions
- this is most useful for short lint, format, and repository tooling steps where command startup is a meaningful share of total time

Important compatibility notes:

- `node --run` is not a universal drop-in replacement for `npm run`
- npm-specific `.npmrc` behavior is not applied in the same way
- npm-provided lifecycle environment variables may be absent or different
- npm `pre<script>` and `post<script>` lifecycle scripts are not run
- npm workspace flags and other npm CLI flags need separate review

The rule reports as a warning because the analyzer also collects visible compatibility evidence:

- `.npmrc` files in the repository, excluding noisy generated or vendored directories
- matching `pre<script>` and `post<script>` package scripts
- package scripts that reference npm-provided environment such as `npm_package_*`, `npm_lifecycle_*`, or `npm_config_*`
- workflow files that reference npm-related environment such as `NPM_CONFIG_*` or `NODE_AUTH_TOKEN`

For package-script findings, evidence is scoped to that manifest: lifecycle hooks
and npm environment references come only from its own scripts. `.npmrc` evidence
comes from the package directory and its ancestors up to the repository root,
not siblings. These files are potential compatibility evidence, not a resolution
of npm's effective configuration; workspace invocation modes, user/global files,
environment overrides and workflow execution directories still need review.
Only setting names and file paths are reported, never configuration values.
Workflow findings retain their existing repository-wide evidence.
Known matching lifecycle hooks suppress package-script and workflow replacements,
instead of merely appearing as a caveat. Package-script findings can still name
other safe delegations in the same command; hooked targets are left unchanged.
Workflow hook checks use the visible working directory's manifest when available,
not a sibling's hooks.

Current MVP heuristic:

- for workflow steps, the step is a single-line command and the same job visibly configures `actions/setup-node` with Node.js 22 or newer
- for `package.json`, the root and declared workspaces (array/object `workspaces` or `pnpm-workspace.yaml`) are scanned for nested `npm run <script>` or `npm run-script <script>` delegation
- targets must exist as string scripts in that same manifest; directory-changing or sourced-shell scripts are skipped rather than borrowing another package's evidence
- package-script advice is suppressed when the package's `engines.node` (or the root fallback), inherited `.nvmrc` / `.node-version`, or a visible GitHub Actions `setup-node` pin/matrix still admits Node older than 22. A modern version file does not override an older declared support range. The CI check is conservative and repository-wide, not package-to-workflow reachability analysis
- absent Node declarations retain conditional advice, not proof of compatibility; explicit ranges/aliases that cannot establish a Node 22 minimum suppress package-script advice
- workspace discovery supports literal paths, `*`, `**`, bounded `{a,b}` alternatives and `!` exclusions; `!**/test/**` excludes the test directory itself as well as descendants
- explicit workspace prefixes such as `packages/**` retain real packages named `out`, `generated` or `fixtures`; only root-wide patterns such as `**` keep the broad fixture/generated/vendor noise exclusions. `.git` and `node_modules` are never scanned
- repository-internal directory/manifest symlinks are supported, with cycle detection; repository-external targets are skipped
- unsupported positive patterns warn without discarding other supported declarations. Unsupported exclusions or invalid declarations conservatively retain only root. Completed discovery warnings are included in `analysisWarnings`, independently of unrelated background/prewarm warnings
- script locations come from the root `scripts` object's JSON key offsets, including escaped keys, rather than the first matching key anywhere in the manifest
- optional script arguments after `--` are allowed
- commands with npm flags or workspace flags are ignored
- workflow multiline scripts are ignored

Simple `vercel.json` `buildCommand` and Vercel CI `ci.bootstrapping.installCommand` invocations are also checked. These configuration checks do not prove the Node.js version or npm lifecycle compatibility; verify both before replacing the command.

Typical remediation:

- replace `npm run lint` with `node --run lint` only when the repository targets a Node.js version that supports it
- before changing, account for any compatibility evidence included in the finding
- measure the step duration before and after the change

Summary reports group these findings under a shared remediation, including package.json,
workflow, and deployment configuration locations. Individual findings retain their script
names, exact replacements, and available compatibility evidence in the AI handoff details.
JSON and findings-only output retain the individual diagnostics.
