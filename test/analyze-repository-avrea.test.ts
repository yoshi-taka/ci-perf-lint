import { afterEach, describe, expect, test } from "bun:test";
import { stringify } from "yaml";
import { getRunsOnSpec } from "../src/rules/shared/runs-on-facts.ts";
import { fixtures } from "./fixtures.ts";
import {
  analyzeRepositoryForRule,
  createTempDirTracker,
  createWorkflowJob,
  memoizedAnalyzeRepository,
  writeRepositoryFiles,
} from "./helpers.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());

type Mode = "strict" | "exploratory";

async function scan(
  files: Record<string, string>,
  id: string,
  mode: Mode = "strict",
  severity: "warning" | "suggestion" = "warning",
) {
  const cwd = await tempDirs.create("apl-avrea-");
  await writeRepositoryFiles(cwd, files);
  const report = await analyzeRepositoryForRule(
    { cwd, targetPath: ".", mode, topCount: 1000 },
    {
      id,
      severity,
    },
  );
  return report.findings.filter((finding) => finding.ruleId === id);
}

function workflow(options: {
  on?: unknown;
  runsOn?: unknown;
  steps: readonly Record<string, unknown>[];
  name?: string;
  job?: Record<string, unknown>;
  env?: Record<string, string>;
}) {
  return stringify({
    name: options.name ?? "CI",
    on: options.on ?? "push",
    ...(options.env ? { env: options.env } : {}),
    jobs: {
      build: {
        "runs-on": options.runsOn ?? "avrea-ubuntu-latest-2-vcpu",
        ...options.job,
        steps: options.steps,
      },
    },
  });
}

describe("Avrea CI discovery and provider facts", () => {
  test("detects and analyzes .avrea/workflows/ workflows", async () => {
    const report = await memoizedAnalyzeRepository({
      cwd: fixtures.avreaCiLike,
      targetPath: ".",
      topCount: 1000,
      mode: "exploratory",
    });
    expect(report.workflowCount).toBe(1);
    expect(report.workflows[0]?.path).toContain(".avrea/workflows/");
  });

  test("resolves .avrea directory and file targets", async () => {
    const directory = await memoizedAnalyzeRepository({
      cwd: fixtures.avreaCiLike,
      targetPath: ".avrea",
      topCount: 1000,
      mode: "exploratory",
    });
    expect(directory.workflowCount).toBe(1);
    const file = await memoizedAnalyzeRepository({
      cwd: fixtures.avreaCiLike,
      targetPath: ".avrea/workflows/ci.yml",
      topCount: 1000,
      mode: "exploratory",
    });
    expect(file.workflowCount).toBe(1);
  });

  test("recognizes Avrea runner operating systems and architectures", () => {
    expect(
      getRunsOnSpec(createWorkflowJob({ "runs-on": "avrea-windows-2025-4-vcpu" })).isWindows,
    ).toBe(true);
    const macos = getRunsOnSpec(createWorkflowJob({ "runs-on": "avrea-macos-26-8-vcpu" }));
    expect(macos.isMacos).toBe(true);
    expect(macos.arch).toBe("arm");
    expect(
      getRunsOnSpec(createWorkflowJob({ "runs-on": "avrea-ubuntu-latest-arm-4-vcpu" })).arch,
    ).toBe("arm");
  });
});

describe("Avrea CI caching provider behavior", () => {
  const nodeSteps = [{ uses: "actions/setup-node@v4" }, { run: "npm ci" }];

  test("does not ask for a dependency archive cache on Avrea runners", async () => {
    expect(
      await scan(
        { ".avrea/workflows/ci.yml": workflow({ steps: nodeSteps }) },
        "missing-dependency-cache",
        "exploratory",
        "suggestion",
      ),
    ).toHaveLength(0);
    expect(
      await scan(
        { ".github/workflows/ci.yml": workflow({ steps: nodeSteps }) },
        "missing-dependency-cache",
        "exploratory",
        "suggestion",
      ),
    ).toHaveLength(0);
    expect(
      await scan(
        {
          ".github/workflows/ci.yml": workflow({
            runsOn: "ubuntu-latest",
            steps: nodeSteps,
          }),
        },
        "missing-dependency-cache",
        "exploratory",
        "suggestion",
      ),
    ).toHaveLength(1);
  });

  test("downgrades Turbo cache advice on Avrea runners", async () => {
    const extra = {
      "package.json": JSON.stringify({ name: "example", devDependencies: { turbo: "2.5.0" } }),
    };
    const turbo = [{ run: "npx turbo run build" }];
    const avrea = await scan(
      { ...extra, ".avrea/workflows/ci.yml": workflow({ steps: turbo }) },
      "missing-turbo-cache",
      "exploratory",
    );
    expect(avrea).toHaveLength(1);
    expect(avrea[0]?.severity).toBe("suggestion");
    expect(avrea[0]?.message).toContain("Avrea runner");

    const standard = await scan(
      {
        ...extra,
        ".github/workflows/ci.yml": workflow({ runsOn: "ubuntu-latest", steps: turbo }),
      },
      "missing-turbo-cache",
      "exploratory",
    );
    expect(standard).toHaveLength(1);
    expect(standard[0]?.severity).toBe("warning");
  });

  test("downgrades Gradle build-cache advice on Avrea runners", async () => {
    const extra = { "settings.gradle": "rootProject.name = 'example'" };
    const gradle = [{ run: "./gradlew build" }];
    const avrea = await scan(
      { ...extra, ".avrea/workflows/ci.yml": workflow({ steps: gradle }) },
      "missing-gradle-build-cache",
      "exploratory",
    );
    expect(avrea).toHaveLength(1);
    expect(avrea[0]?.severity).toBe("suggestion");
    expect(avrea[0]?.message).toContain("Avrea runner");

    const standard = await scan(
      {
        ...extra,
        ".github/workflows/ci.yml": workflow({ runsOn: "ubuntu-latest", steps: gradle }),
      },
      "missing-gradle-build-cache",
      "exploratory",
    );
    expect(standard).toHaveLength(1);
    expect(standard[0]?.severity).toBe("warning");
  });

  test("does not recommend setup-action caching on Avrea runners", async () => {
    const steps = [{ uses: "actions/setup-node@v1" }, { run: "npm ci" }];
    expect(
      await scan(
        { ".avrea/workflows/ci.yml": workflow({ steps }) },
        "outdated-setup-action-without-cache",
      ),
    ).toHaveLength(0);
    expect(
      await scan(
        { ".github/workflows/ci.yml": workflow({ runsOn: "ubuntu-latest", steps }) },
        "outdated-setup-action-without-cache",
      ),
    ).toHaveLength(1);
  });

  test("does not recommend OS-package archive caching on Avrea runners", async () => {
    const steps = [
      { run: "sudo apt-get update" },
      { run: "sudo apt-get install -y build-essential" },
    ];
    expect(
      await scan(
        { ".github/workflows/ci.yml": workflow({ steps }) },
        "consider-caching-os-packages-or-using-a-custom-image",
        "exploratory",
        "suggestion",
      ),
    ).toHaveLength(0);
    expect(
      await scan(
        { ".github/workflows/ci.yml": workflow({ runsOn: "ubuntu-latest", steps }) },
        "consider-caching-os-packages-or-using-a-custom-image",
        "exploratory",
        "suggestion",
      ),
    ).toHaveLength(1);
  });
});

describe("Avrea CI workflow rules", () => {
  test("flags unsupported triggers only in .avrea workflows", async () => {
    const scheduled = workflow({
      on: { schedule: [{ cron: "0 0 * * *" }] },
      steps: [{ run: "echo hi" }],
    });
    expect(
      await scan({ ".avrea/workflows/ci.yml": scheduled }, "avrea-unsupported-trigger"),
    ).toHaveLength(1);
    expect(
      await scan({ ".github/workflows/ci.yml": scheduled }, "avrea-unsupported-trigger"),
    ).toHaveLength(0);
  });

  test("flags non-Avrea runner labels and runner groups", async () => {
    expect(
      await scan(
        {
          ".avrea/workflows/ci.yml": workflow({
            runsOn: "ubuntu-latest",
            steps: [{ run: "echo hi" }],
          }),
        },
        "avrea-non-avrea-runner-label",
      ),
    ).toHaveLength(1);
    expect(
      await scan(
        {
          ".avrea/workflows/ci.yml": workflow({
            runsOn: "${{ matrix.os }}",
            job: { strategy: { matrix: { os: ["avrea-ubuntu-latest-2-vcpu", "ubuntu-latest"] } } },
            steps: [{ run: "echo hi" }],
          }),
        },
        "avrea-non-avrea-runner-label",
      ),
    ).toHaveLength(1);
    expect(
      await scan(
        {
          ".avrea/workflows/ci.yml": workflow({
            runsOn: { group: "large", labels: ["linux"] },
            steps: [{ run: "echo hi" }],
          }),
        },
        "avrea-non-avrea-runner-label",
      ),
    ).toHaveLength(1);
    expect(
      await scan(
        { ".avrea/workflows/ci.yml": workflow({ steps: [{ run: "echo hi" }] }) },
        "avrea-non-avrea-runner-label",
      ),
    ).toHaveLength(0);
  });

  test("flags Docker GHA cache exports without url_v2 on Avrea runners", async () => {
    const step = (cacheTo: string) => ({
      uses: "docker/build-push-action@v7",
      with: { context: ".", "cache-to": cacheTo },
    });
    expect(
      await scan(
        {
          ".avrea/workflows/ci.yml": workflow({
            steps: [{ uses: "docker/setup-buildx-action@v4" }, step("type=gha,mode=max")],
          }),
        },
        "avrea-docker-cache-url-v2",
      ),
    ).toHaveLength(1);
    expect(
      await scan(
        {
          ".avrea/workflows/ci.yml": workflow({
            steps: [
              { uses: "docker/setup-buildx-action@v4" },
              step("type=gha,mode=max,url_v2=https://cache.avrea.com/"),
            ],
          }),
        },
        "avrea-docker-cache-url-v2",
      ),
    ).toHaveLength(0);
    expect(
      await scan(
        {
          ".github/workflows/ci.yml": workflow({
            runsOn: "ubuntu-latest",
            steps: [{ uses: "docker/setup-buildx-action@v4" }, step("type=gha,mode=max")],
          }),
        },
        "avrea-docker-cache-url-v2",
      ),
    ).toHaveLength(0);
  });

  test("flags workflow_run targets that exist only in GitHub Actions", async () => {
    const deploy = workflow({
      on: { workflow_run: { workflows: ["Build"], types: ["completed"] } },
      steps: [{ run: "echo deploy" }],
    });
    const githubBuild = workflow({ name: "Build", steps: [{ run: "echo build" }] });
    expect(
      await scan(
        {
          ".avrea/workflows/deploy.yml": deploy,
          ".github/workflows/build.yml": githubBuild,
        },
        "avrea-workflow-run-unmatched",
      ),
    ).toHaveLength(1);
    expect(
      await scan(
        {
          ".avrea/workflows/deploy.yml": deploy,
          ".avrea/workflows/build.yml": githubBuild,
        },
        "avrea-workflow-run-unmatched",
      ),
    ).toHaveLength(0);
  });

  test("flags deploy workflows copied to both systems", async () => {
    const release = workflow({ steps: [{ run: "npm publish" }] });
    expect(
      await scan(
        {
          ".avrea/workflows/release.yml": release,
          ".github/workflows/release.yml": release,
        },
        "avrea-duplicate-deploy-workflow",
      ),
    ).toHaveLength(1);
    const testOnly = workflow({ steps: [{ run: "npm test" }] });
    expect(
      await scan(
        {
          ".avrea/workflows/release.yml": testOnly,
          ".github/workflows/release.yml": testOnly,
        },
        "avrea-duplicate-deploy-workflow",
      ),
    ).toHaveLength(0);
  });

  test("flags GitHub-writing steps without an explicit token", async () => {
    const release = { uses: "softprops/action-gh-release@v2" };
    expect(
      await scan(
        { ".avrea/workflows/ci.yml": workflow({ steps: [release] }) },
        "avrea-missing-github-token",
      ),
    ).toHaveLength(1);
    expect(
      await scan(
        {
          ".avrea/workflows/ci.yml": workflow({
            steps: [{ ...release, with: { token: "${{ secrets.PAT }}" } }],
          }),
        },
        "avrea-missing-github-token",
      ),
    ).toHaveLength(0);
    expect(
      await scan(
        { ".github/workflows/ci.yml": workflow({ runsOn: "ubuntu-latest", steps: [release] }) },
        "avrea-missing-github-token",
      ),
    ).toHaveLength(0);

    const ghcrLogin = {
      uses: "docker/login-action@v4",
      with: {
        registry: "${{ env.REGISTRY }}",
        username: "${{ github.actor }}",
        password: "${{ secrets.GITHUB_TOKEN }}",
      },
    };
    expect(
      await scan(
        {
          ".avrea/workflows/ci.yml": workflow({
            env: { REGISTRY: "ghcr.io" },
            steps: [ghcrLogin],
          }),
        },
        "avrea-missing-github-token",
      ),
    ).toHaveLength(1);
    expect(
      await scan(
        {
          ".avrea/workflows/ci.yml": workflow({
            env: { REGISTRY: "ghcr.io" },
            steps: [
              {
                ...ghcrLogin,
                with: { ...ghcrLogin.with, password: "${{ secrets.PAT }}" },
              },
            ],
          }),
        },
        "avrea-missing-github-token",
      ),
    ).toHaveLength(0);
  });

  test("flags GitHub run URLs built from Avrea run IDs", async () => {
    expect(
      await scan(
        {
          ".avrea/workflows/ci.yml": workflow({
            steps: [
              {
                run: 'echo "https://github.com/${{ github.repository }}/actions/runs/${{ github.run_id }}"',
              },
            ],
          }),
        },
        "avrea-run-id-as-github-id",
      ),
    ).toHaveLength(1);
    expect(
      await scan(
        {
          ".avrea/workflows/ci.yml": workflow({
            steps: [{ run: 'echo "run ${{ github.run_id }}"' }],
          }),
        },
        "avrea-run-id-as-github-id",
      ),
    ).toHaveLength(0);
    expect(
      await scan(
        {
          ".avrea/workflows/ci.yml": workflow({
            steps: [{ run: "echo deploy" }],
            job: {
              environment: {
                name: "production",
                url: "${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}",
              },
            },
          }),
        },
        "avrea-run-id-as-github-id",
      ),
    ).toHaveLength(1);
  });
});
