import { afterEach, test } from "bun:test";
import { stringify } from "yaml";
import { createTempDirTracker } from "./helpers.ts";
import {
  runShellEvidenceContract,
  type ShellEvidenceScenario,
} from "./shell-evidence-metamorphic.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());
const workflow = (
  steps: Record<string, unknown>[],
  extra: Record<string, unknown> = {},
  name = "Checks",
) =>
  stringify({
    name,
    on: "pull_request",
    jobs: { verify: { "runs-on": "ubuntu-latest", ...extra, steps } },
  });
const files = (source: string, extra: Record<string, string> = {}) => ({
  ".github/workflows/ci.yml": source,
  ...extra,
});
const avreaWorkflow = (
  steps: Record<string, unknown>[],
  extra: Record<string, unknown> = {},
  name = "Checks",
) =>
  stringify({
    name,
    on: "push",
    jobs: { verify: { "runs-on": "avrea-ubuntu-latest-2-vcpu", ...extra, steps } },
  });

const scenarios: ShellEvidenceScenario[] = [
  {
    name: "hidden PR validation needs actual execution before advising caller concurrency",
    command: "npm run build",
    build: (run) => ({
      ".github/workflows/pr.yml": stringify({
        on: "pull_request",
        jobs: { client: { uses: "./.github/workflows/client.yml" } },
      }),
      ".github/workflows/client.yml": stringify({
        on: "workflow_call",
        jobs: { verify: { "runs-on": "ubuntu-latest", steps: [{ run }] } },
      }),
      "package.json": JSON.stringify({ private: true, scripts: { build: "tsup src/index.ts" } }),
    }),
    expectations: [
      {
        id: "reusable-workflow-missing-concurrency",
        severity: "warning",
        count: 1,
        literalCount: 0,
      },
    ],
  },
  {
    name: "reusable duplicate triggers require executable work, not printed build examples",
    command: "npm run build",
    build: (run) => ({
      ".github/workflows/release.yml": stringify({
        on: { push: { branches: ["main"] } },
        jobs: { build: { uses: "./.github/workflows/build.yml" } },
      }),
      ".github/workflows/build.yml": stringify({
        on: { push: { branches: ["main"] }, workflow_call: null },
        jobs: { verify: { "runs-on": "ubuntu-latest", steps: [{ run }] } },
      }),
    }),
    expectations: [
      { id: "reusable-workflow-duplicate-trigger", severity: "warning", count: 1, literalCount: 0 },
    ],
  },
  {
    name: "mypy alternatives require executable type checking, not printed examples",
    command: "uv run --frozen mypy src",
    build: (run) =>
      files(workflow([{ run }]), {
        "pyproject.toml": '[dependency-groups]\ndev = ["mypy==2.4.1"]\n',
      }),
    workflowOnly: false,
    expectations: [
      {
        id: "consider-faster-python-type-checker",
        severity: "warning",
        scope: "repository",
        count: 1,
        literalCount: 0,
      },
    ],
  },
  {
    name: "Rye sync opens the Python collector gate only for executable commands",
    command: "rye sync --all-features",
    build: (run) =>
      files(workflow([{ run }, { run: "./scripts/lint" }]), {
        "requirements-dev.lock": "pyright==1.1.364\n",
      }),
    workflowOnly: false,
    expectations: [
      {
        id: "prefer-pyright-performance-milestone",
        severity: "warning",
        scope: "repository",
        count: 1,
        literalCount: 0,
        literalGateSkipped: true,
      },
    ],
  },
  {
    name: "actual publication retains the tagged cache exemption; printed examples do not",
    command: "npm publish --access public",
    build: (run) =>
      files(
        stringify({
          name: "Checks",
          on: { push: { branches: ["main"], tags: ["v*"] }, pull_request: null },
          jobs: {
            verify: {
              "runs-on": "ubuntu-latest",
              steps: [{ uses: "actions/setup-node@v4" }, { run: "npm ci" }, { run }],
            },
          },
        }),
      ),
    expectations: [
      { id: "missing-dependency-cache", severity: "suggestion", count: 0, literalCount: 1 },
      { id: "missing-concurrency", severity: "warning", count: 1, literalCount: 1 },
    ],
  },
  {
    name: "Tuist test preference requires executable xcodebuild test, not printed examples",
    command: "xcodebuild test -scheme App",
    build: (run) =>
      files(workflow([{ run: "tuist generate --no-open" }, { run }], { "runs-on": "macos-15" })),
    expectations: [
      {
        id: "prefer-tuist-test-over-xcodebuild",
        severity: "warning",
        count: 1,
        literalCount: 0,
      },
    ],
  },
  {
    name: "Blacksmith cache overlap is configuration evidence, not printed command text",
    command: "npm ci",
    build: (run) =>
      files(
        workflow(
          [
            { uses: "useblacksmith/checkout@v1" },
            { uses: "actions/setup-node@v7", with: { cache: "npm" } },
            { uses: "useblacksmith/stickydisk@v1", with: { key: "npm", path: "~/.npm" } },
            { run },
          ],
          { "runs-on": "blacksmith-2vcpu-ubuntu-2404" },
        ),
      ),
    expectations: [
      {
        id: "blacksmith-sticky-disk-cache-overlap",
        severity: "suggestion",
        count: 1,
        literalCount: 1,
      },
    ],
  },
  ...["npx turbo run build", "npx turbo run build -- --dry=json"].map(
    (command): ShellEvidenceScenario => ({
      name: `Turbo task execution, not a printed example: ${command}`,
      command,
      build: (run) =>
        files(workflow([{ run }]), {
          "package.json": JSON.stringify({ devDependencies: { turbo: "2.5.0" } }),
        }),
      expectations: [{ id: "missing-turbo-cache", severity: "warning", count: 1, literalCount: 0 }],
    }),
  ),
  {
    name: "Turbo dry-run is metadata rather than cacheable task execution",
    command: "npx turbo run build --dry=json",
    build: (run) =>
      files(workflow([{ uses: "actions/setup-node@v6" }, { run: "npm ci" }, { run }]), {
        "package.json": JSON.stringify({ devDependencies: { turbo: "2.5.0" } }),
      }),
    expectations: [
      { id: "missing-turbo-cache", severity: "warning", count: 0, literalCount: 0 },
      { id: "missing-dependency-cache", severity: "suggestion", count: 1, literalCount: 1 },
    ],
  },
  {
    name: "Blacksmith local-image consumer is execution, not printed data",
    command: "docker run --rm example/app:ci",
    build: (run) =>
      files(
        workflow(
          [
            { uses: "docker/setup-qemu-action@v4" },
            {
              uses: "useblacksmith/build-push-action@v2",
              with: {
                platforms: "linux/arm64",
                load: true,
                push: true,
                tags: "example/app:ci",
              },
            },
            { run },
          ],
          { "runs-on": "blacksmith-4vcpu-ubuntu-2404" },
        ),
      ),
    expectations: [
      {
        id: "prefer-native-arm-runner-over-qemu",
        severity: "suggestion",
        count: 1,
        literalCount: 1,
      },
      { id: "docker-build-load-true-unnecessary", severity: "warning", count: 0, literalCount: 1 },
    ],
  },
  ...["docker buildx use other", 'echo "DOCKER_HOST=tcp://other" >> "$GITHUB_ENV"'].map(
    (command): ShellEvidenceScenario => ({
      name: `Blacksmith builder override is execution, not printed data: ${command}`,
      command,
      build: (run) =>
        files(
          workflow(
            [
              { uses: "docker/setup-qemu-action@v4" },
              {
                uses: "useblacksmith/setup-docker-builder@v2",
                with: { "cache-key": "Dockerfile" },
              },
              { run },
              {
                uses: "useblacksmith/build-push-action@v2",
                with: { platforms: "linux/arm64", "cache-to": "type=gha,mode=max" },
              },
            ],
            { "runs-on": "blacksmith-4vcpu-ubuntu-2404" },
          ),
        ),
      expectations: [
        {
          id: "prefer-native-arm-runner-over-qemu",
          severity: "suggestion",
          count: 1,
          literalCount: 1,
        },
        { id: "blacksmith-docker-cache-export", severity: "suggestion", count: 0, literalCount: 1 },
      ],
    }),
  ),
  {
    name: "Depot action GHA export is configuration evidence, not printed command text",
    command: "depot build --cache-to type=gha .",
    build: (run) =>
      files(
        workflow(
          [
            { uses: "depot/setup-action@v1" },
            {
              uses: "depot/build-push-action@v1",
              with: { project: "example", "cache-to": "type=gha,mode=max" },
            },
            { run },
          ],
          { "runs-on": "depot-ubuntu-24.04" },
        ),
      ),
    expectations: [
      { id: "depot-build-gha-cache-export", severity: "warning", count: 1, literalCount: 1 },
    ],
  },
  {
    name: "literal depot CLI cache export executes, printed examples do not",
    command: "depot build --cache-to type=gha,mode=max .",
    build: (run) =>
      files(
        workflow([{ uses: "depot/setup-action@v1" }, { run }], {
          "runs-on": "depot-ubuntu-24.04",
        }),
      ),
    expectations: [
      { id: "depot-build-gha-cache-export", severity: "warning", count: 1, literalCount: 0 },
    ],
  },
  {
    name: "adding a Depot step does not remove an existing Docker layer-cache finding",
    command: "npm ci",
    build: (run) =>
      files(
        workflow(
          [
            { uses: "depot/setup-action@v1" },
            { uses: "depot/build-push-action@v1", with: { project: "example" } },
            { uses: "docker/build-push-action@v6", with: { context: "." } },
            { run },
          ],
          { "runs-on": "depot-ubuntu-24.04" },
        ),
      ),
    expectations: [
      { id: "docker-build-without-layer-cache", severity: "warning", count: 1, literalCount: 1 },
    ],
  },
  {
    name: "depot bake beside docker build keeps the Docker layer-cache finding",
    command: "npm ci",
    build: (run) => ({
      ".buildkite/pipeline.yml": stringify({
        steps: [{ label: "build", command: `depot bake\ndocker build -t app .\n${run}` }],
      }),
    }),
    expectations: [
      { id: "docker-build-without-layer-cache", severity: "warning", count: 1, literalCount: 1 },
    ],
  },
  {
    name: "component scope uses execution paths, not labels or logs",
    command: "npm run build",
    build: (run) => {
      const job = (directory: string) => ({
        "runs-on": "ubuntu-latest",
        steps: [{ uses: "actions/checkout@v4" }, { run, "working-directory": directory }],
      });
      return files(
        stringify({
          name: "CI",
          on: "pull_request",
          jobs: { first: job("apps/api"), second: job("apps/web") },
        }),
      );
    },
    expectations: [
      {
        id: "prefer-dorny-paths-filter-for-scoped-jobs",
        severity: "warning",
        count: 1,
        literalCount: 0,
      },
    ],
  },
  {
    name: "matching build command evidence",
    command: "npm run build",
    build: (run) => {
      const job = { "runs-on": "ubuntu-latest", steps: [{ uses: "actions/checkout@v4" }, { run }] };
      return files(
        stringify({ name: "CI", on: "pull_request", jobs: { first: job, second: job } }),
      );
    },
    expectations: [
      { id: "repeated-build-in-same-workflow", severity: "warning", count: 1, literalCount: 0 },
    ],
  },
  {
    name: "portable runner safety",
    command: "ruff check .",
    build: (run) => files(workflow([{ run }])),
    expectations: [
      {
        id: "prefer-standard-arm-runner-for-portable-tooling",
        severity: "warning",
        count: 1,
        literalCount: 0,
      },
    ],
  },
  {
    name: "API runner severity",
    command: "kubectl get pods",
    build: (run) => files(workflow([{ run }])),
    expectations: [
      {
        id: "prefer-standard-arm-runner-for-api-cli",
        severity: "suggestion",
        count: 1,
        literalCount: 0,
      },
    ],
  },
  {
    name: "meta skip and heavy timeout",
    command: "npm ci\nnpx eslint .",
    build: (run) =>
      files(
        stringify({
          name: "CI",
          on: "pull_request",
          jobs: {
            a: { "runs-on": "ubuntu-latest", steps: [{ run }] },
            b: { "runs-on": "ubuntu-latest", steps: [{ run }] },
          },
        }),
      ),
    expectations: [
      { id: "missing-paths-filter", severity: "warning", count: 1 },
      { id: "missing-path-ignore-for-non-code", severity: "warning", count: 1 },
      { id: "duplicate-install-or-lint", severity: "warning", count: 1 },
      { id: "missing-timeout-minutes", severity: "warning", count: 2 },
    ],
  },
  {
    name: "sparse scope and safety",
    command: "cat packages/app/version.txt",
    build: (run) =>
      files(
        workflow(
          [{ uses: "actions/checkout@v4", with: { "fetch-depth": 0 } }, { run }],
          {},
          "Release",
        ),
      ),
    expectations: [
      {
        id: "prefer-sparse-checkout-for-scoped-workflow",
        severity: "warning",
        count: 1,
        literalCount: 0,
      },
    ],
    executableSubstitution: true,
  },
  {
    name: "Elixir compile",
    command: "mix deps.compile",
    build: (run) =>
      files(
        workflow([
          {
            uses: "erlef/setup-beam@v1",
            with: { "elixir-version": "1.19.0", "otp-version": "27" },
          },
          { run },
        ]),
      ),
    expectations: [
      { id: "prefer-elixir-parallel-deps-compile", severity: "warning", count: 1, literalCount: 0 },
    ],
    executableSubstitution: true,
  },
  {
    name: "CDK hotswap",
    command: "cdk watch",
    build: (run) =>
      files(workflow([{ run }]), {
        "package.json": JSON.stringify({ devDependencies: { "aws-cdk": "2.1100.0" } }),
      }),
    expectations: [
      {
        id: "prefer-aws-cdk-cli-2-1125-for-hotswap",
        severity: "warning",
        count: 1,
        literalCount: 0,
      },
    ],
    executableSubstitution: true,
  },
  {
    name: "container package install",
    command: "apt-get install -y curl",
    build: (run) => files(workflow([{ run }, { run: "echo done" }], { container: "ubuntu:24.04" })),
    expectations: [
      {
        id: "wasteful-package-install-in-container",
        severity: "warning",
        count: 1,
        literalCount: 0,
      },
    ],
    executableSubstitution: true,
  },
  {
    name: "repository mise exemption",
    command: "true",
    workflowOnly: false,
    build: (run) =>
      files(workflow([{ run }]), {
        ".tool-versions": "nodejs 22\n",
        ".asdfrc": "legacy_version_file = yes\n",
      }),
    expectations: [
      {
        id: "prefer-mise-over-asdf",
        severity: "suggestion",
        scope: "repository",
        count: 1,
        literalCount: 1,
      },
    ],
  },
  {
    name: "tox workflow and repository",
    command: "tox",
    workflowOnly: false,
    build: (run) =>
      files(workflow([{ run }]), { "tox.ini": "[tox]\nenvlist=py\n[testenv]\ncommands=pytest\n" }),
    expectations: [
      {
        id: "tox-without-tox-uv",
        severity: "warning",
        scope: "workflow",
        count: 1,
        literalCount: 0,
      },
      {
        id: "tox-without-tox-uv",
        severity: "warning",
        scope: "repository",
        count: 1,
        literalCount: 1,
      },
    ],
    executableSubstitution: true,
  },
  {
    name: "package script ESLint",
    command: "eslint .",
    workflowOnly: false,
    build: (run) =>
      files(workflow([{ run: "npm ci" }]), {
        "package.json": JSON.stringify({
          devDependencies: { eslint: "9.39.2" },
          scripts: { lint: run },
        }),
      }),
    expectations: [
      {
        id: "prefer-eslint-concurrency",
        severity: "suggestion",
        scope: "repository",
        count: 1,
        literalCount: 0,
      },
    ],
    executableSubstitution: true,
  },
  {
    name: "package script tsc",
    command: "tsc --noEmit",
    workflowOnly: false,
    messageIncludesSource: true,
    build: (run) =>
      files(workflow([{ run: "npm ci" }]), {
        "package.json": JSON.stringify({
          devDependencies: { oxlint: "1.88.0", typescript: "7.0.2" },
          scripts: { typecheck: run },
        }),
      }),
    expectations: [
      {
        id: "prefer-oxlint-type-check-over-tsc",
        severity: "warning",
        scope: "repository",
        count: 1,
        literalCount: 0,
      },
    ],
    executableSubstitution: true,
  },
  {
    name: "persistent Docker builder",
    command: "docker buildx build .",
    workflowOnly: false,
    build: (run) =>
      files(workflow([{ uses: "useblacksmith/setup-docker-builder@v1" }, { run }]), {
        Dockerfile: "FROM rust:1.90\nRUN cargo build --release\n",
        "Cargo.toml": '[package]\nname="sample"\nversion="0.1.0"\n',
        "src/main.rs": "fn main() {}\n",
      }),
    expectations: [
      {
        id: "dockerfile-cargo-build-release-without-cache-mount",
        severity: "warning",
        scope: "repository",
        count: 1,
        literalCount: 0,
      },
    ],
    executableSubstitution: true,
  },
  {
    name: "Spotlight mitigation on macOS needs executable work, not printed examples",
    command: "xcodebuild -scheme App build",
    build: (run) => files(workflow([{ run }], { "runs-on": "macos-15" })),
    expectations: [
      {
        id: "disable-spotlight-indexing-on-hosted-macos",
        severity: "warning",
        count: 1,
        literalCount: 0,
      },
    ],
  },
  {
    name: "Avrea duplicate deploy is execution, not printed command text",
    command: "npm publish",
    workflowOnly: false,
    build: (run) => ({
      ".avrea/workflows/release.yml": avreaWorkflow([{ run }], {}, "Release"),
      ".github/workflows/release.yml": workflow([{ run }], {}, "Release"),
    }),
    expectations: [
      {
        id: "avrea-duplicate-deploy-workflow",
        severity: "warning",
        count: 1,
        literalCount: 0,
      },
    ],
  },
  {
    name: "Avrea GitHub write command is execution, not printed command text",
    command: "gh pr comment 123 --body ok",
    build: (run) => ({ ".avrea/workflows/ci.yml": avreaWorkflow([{ run }]) }),
    expectations: [
      {
        id: "avrea-missing-github-token",
        severity: "warning",
        count: 1,
        literalCount: 0,
      },
    ],
  },
  {
    name: "vcpkg GITHUB_ENV binary source setup is executable evidence, not printed text",
    command:
      'echo "VCPKG_BINARY_SOURCES=clear;filesystem,C:/vcpkg-cache,readwrite" >> "$GITHUB_ENV"',
    build: (run) =>
      files(
        stringify({
          name: "Checks",
          on: "pull_request",
          jobs: {
            configured: {
              "runs-on": "windows-latest",
              steps: [{ run }, { run: "vcpkg install zlib:x64-windows" }],
            },
            unconfigured: {
              "runs-on": "windows-latest",
              steps: [{ run: "vcpkg install protobuf:x64-windows" }],
            },
          },
        }),
      ),
    expectations: [
      {
        id: "vcpkg-install-without-binary-cache",
        severity: "warning",
        count: 1,
        literalCount: 2,
      },
    ],
  },
  {
    name: "nextest Makefile recipe adoption is executable evidence, not printed text",
    command: "make zjit-check",
    workflowOnly: false,
    build: (run) => {
      const literal = { run: "cargo test --workspace" };
      return files(
        stringify({
          name: "Checks",
          on: "pull_request",
          jobs: {
            make: { "runs-on": "ubuntu-latest", steps: [{ run }] },
            literal: { "runs-on": "ubuntu-latest", steps: [literal] },
          },
        }),
        {
          "Cargo.toml": '[workspace]\nmembers=["a","b"]\n',
          "a/Cargo.toml": '[package]\nname="a"\nversion="0.1.0"\n',
          "b/Cargo.toml": '[package]\nname="b"\nversion="0.1.0"\n',
          Makefile: "zjit-check:\n\tcargo nextest run --workspace\n",
        },
      );
    },
    expectations: [
      {
        id: "prefer-nextest-for-heavy-rust-tests",
        severity: "warning",
        scope: "workflow",
        count: 1,
        literalCount: 1,
      },
      {
        id: "prefer-nextest-for-heavy-rust-tests",
        severity: "warning",
        scope: "repository",
        count: 0,
        literalCount: 1,
      },
    ],
  },
  {
    name: "Make parallel tuning requires executable make, not printed examples",
    command: "make build",
    build: (run) => files(workflow([{ run }])),
    expectations: [{ id: "missing-make-j-flag", severity: "warning", count: 1, literalCount: 0 }],
  },
  {
    name: "GITHUB_ENV GNUMAKEFLAGS write suppresses later make; printed write does not",
    command: 'echo "GNUMAKEFLAGS=-sj$((1 + $(nproc)))" >> "$GITHUB_ENV"',
    build: (run) =>
      files(
        stringify({
          name: "Checks",
          on: "push",
          jobs: {
            configured: {
              "runs-on": "ubuntu-latest",
              steps: [{ run }, { run: "make build" }],
            },
            unconfigured: {
              "runs-on": "ubuntu-latest",
              steps: [{ run: "make build" }],
            },
          },
        }),
      ),
    expectations: [{ id: "missing-make-j-flag", severity: "warning", count: 1, literalCount: 2 }],
  },
  {
    name: "Container build dependencies consumed by configure/make abstain",
    command: "./configure --with-openssl --with-yaml",
    build: (run) =>
      files(
        stringify({
          name: "Checks",
          on: "push",
          jobs: {
            build: {
              "runs-on": "ubuntu-latest",
              container: "fedora:44",
              steps: [{ run: "dnf install -y gcc libyaml-devel openssl-devel" }, { run }],
            },
            unused: {
              "runs-on": "ubuntu-latest",
              container: "ubuntu:24.04",
              steps: [{ run: "apt-get install -y jq" }, { run: "echo done" }],
            },
          },
        }),
      ),
    expectations: [
      {
        id: "wasteful-package-install-in-container",
        severity: "warning",
        count: 1,
        literalCount: 2,
      },
    ],
  },
  {
    name: "Parallel submodule fetch env config only counts when written, not printed",
    command: [
      'echo "GIT_CONFIG_COUNT=1" >> "$GITHUB_ENV"',
      'echo "GIT_CONFIG_KEY_0=submodule.fetchJobs" >> "$GITHUB_ENV"',
      'echo "GIT_CONFIG_VALUE_0=4" >> "$GITHUB_ENV"',
    ].join("\n"),
    build: (run) =>
      files(
        stringify({
          name: "Checks",
          on: "push",
          jobs: {
            configured: {
              "runs-on": "ubuntu-latest",
              steps: [{ run }, { uses: "actions/checkout@v7", with: { submodules: "recursive" } }],
            },
            unconfigured: {
              "runs-on": "ubuntu-latest",
              steps: [{ uses: "actions/checkout@v7", with: { submodules: "recursive" } }],
            },
          },
        }),
        {
          ".gitmodules":
            '[submodule "vendor/a"]\n\tpath = vendor/a\n\turl = https://example.com/a.git\n[submodule "vendor/b"]\n\tpath = vendor/b\n\turl = https://example.com/b.git\n',
        },
      ),
    expectations: [
      {
        id: "prefer-parallel-submodule-fetch",
        severity: "warning",
        count: 1,
        literalCount: 2,
      },
    ],
  },
  {
    name: "Parallel submodule fetch config only counts when executed, not printed",
    command: "git config --global submodule.fetchJobs 0",
    build: (run) =>
      files(
        stringify({
          name: "Checks",
          on: "push",
          jobs: {
            configured: {
              "runs-on": "ubuntu-latest",
              steps: [{ run }, { uses: "actions/checkout@v7", with: { submodules: "recursive" } }],
            },
            unconfigured: {
              "runs-on": "ubuntu-latest",
              steps: [{ uses: "actions/checkout@v7", with: { submodules: "recursive" } }],
            },
          },
        }),
        {
          ".gitmodules":
            '[submodule "vendor/a"]\n\tpath = vendor/a\n\turl = https://example.com/a.git\n[submodule "vendor/b"]\n\tpath = vendor/b\n\turl = https://example.com/b.git\n',
        },
      ),
    expectations: [
      {
        id: "prefer-parallel-submodule-fetch",
        severity: "warning",
        count: 1,
        literalCount: 2,
      },
    ],
  },
];

test.each(scenarios)("shell evidence invariant: $name", (scenario) =>
  runShellEvidenceContract(scenario, (prefix) => tempDirs.create(prefix)),
);
