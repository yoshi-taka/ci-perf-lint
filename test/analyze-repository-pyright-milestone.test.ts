import { afterAll, describe, expect, test } from "bun:test";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const tempDirs = createTempDirTracker();
afterAll(() => tempDirs.cleanup());
const ruleId = "prefer-pyright-performance-milestone";

async function analyze(file: string, text: string, commands?: string) {
  const cwd = await tempDirs.create("apl-pyright-milestone-");
  await writeRepositoryFiles(cwd, {
    [file]: text,
    ".github/workflows/ci.yml":
      commands ??
      [
        "on: push",
        "jobs:",
        "  check:",
        "    runs-on: ubuntu-latest",
        "    steps:",
        "      - uses: actions/setup-python@v5",
        "      - run: pip install pyright",
        "      - run: pyright",
      ].join("\n"),
  });
  const report = await analyzeRepository({ cwd, targetPath: ".", mode: "strict", topCount: 100 });
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

describe(ruleId, () => {
  test.each([
    ["requirements-dev-3_14.txt", "pyright==1.1.361"],
    ["py/requirements-dev.lock", "pyright==1.1.365"],
    ["requirements/dev.txt", "pyright==1.1.371 \\\n    --hash=sha256:abcd"],
    ["requirements.txt", 'pyright[nodejs]==1.1.370.post0 ; python_version >= "3.10"'],
    ["pyproject.toml", '[dependency-groups]\ndev = [\n "pyright==1.1.371",\n]'],
    ["pyproject.toml", '[tool.poetry.group.dev.dependencies]\npyright = "1.1.371"'],
    ["pyproject.toml", '[project]\ndependencies = ["pyright==1.1.371"]'],
    ["pyproject.toml", '[project.optional-dependencies]\ncheck = ["pyright==1.1.371"]'],
    ["pyproject.toml", '[dependency-groups]\ndev = [\n "pyright[nodejs]==1.1.371",\n]'],
    [
      "uv.lock",
      '[[package]]\nname = "pyright"\nversion = "1.1.371"\n[[package]]\nname = "ruff"\nversion = "0.1.0"',
    ],
    [
      "poetry.lock",
      '[[package]]\nversion = "1.1.371"\nname = "pyright"\n[package.dependencies]\npython = ">=3.9"',
    ],
  ])("detects exact old pin in %s: %s", async (file, text) => {
    const findings = await analyze(file, text);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.location.path).toBe(file);
    expect(findings[0]?.scope).toBe("repository");
    expect(findings[0]?.why).toContain("12%");
    expect(findings[0]?.aiHandoff).toContain("do not suppress");
  });

  test.each([
    "pyright==1.1.372",
    "pyright==1.1.372.post0",
    "pyright==1.1.414",
    "pyright==1.2.0",
    "pyright==2.0.0",
    "pyright>=1.1.300",
    "pyright~=1.1.300",
    "pyright==1.1.*",
    "pyright==1.1.371rc1",
    "pyright==1.1.371.dev0",
    "# pyright==1.1.300",
    "basedpyright==1.1.300",
    "not-pyright==1.1.300",
  ])("ignores modern or non-exact requirement %s", async (text) => {
    expect(await analyze("requirements.txt", text)).toHaveLength(0);
  });

  test.each([
    ["pyproject.toml", '[tool.poetry.dependencies]\npyright = "^1.1.300"'],
    ["pyproject.toml", '[dependency-groups]\ndev = ["pyright>=1.1.300"]'],
    ["pyproject.toml", '[tool.example]\nexample = ["pyright==1.1.300"]'],
    ["pyproject.toml", '[dependency-groups]\ndev = [ "ruff", # "pyright==1.1.300"\n]'],
    ["pyproject.toml", '[dependency-groups]\ndev = ["ruff"]\n# "pyright==1.1.300"'],
    ["uv.lock", '[[package]]\nname = "basedpyright"\nversion = "1.1.300"'],
    ["uv.lock", '[metadata]\nname = "pyright"\nversion = "1.1.300"'],
    [
      "uv.lock",
      '[[package]]\nname = "pyright"\nversion = "1.1.414"\n[[package]]\nname = "other"\nversion = "1.1.300"',
    ],
  ])("ignores ranges and unrelated records in %s: %s", async (file, text) => {
    expect(await analyze(file, text)).toHaveLength(0);
  });

  test("reports the pin line, not the package header", async () => {
    const findings = await analyze(
      "uv.lock",
      'version = 1\n\n[[package]]\nname = "pyright"\nversion = "1.1.370"\n',
    );
    expect(findings[0]?.location.line).toBe(5);
  });

  test("covers the milestone boundary with generated exact pins", async () => {
    for (let patch = 368; patch <= 375; patch++) {
      expect(await analyze("requirements.txt", `pyright==1.1.${patch}`)).toHaveLength(
        patch < 372 ? 1 : 0,
      );
    }
  });

  test("recognizes Rye sync before opaque scripts without setup-python", async () => {
    const findings = await analyze(
      "requirements-dev.lock",
      "pyright==1.1.364",
      [
        "on: push",
        "jobs:",
        "  lint:",
        "    runs-on: ubuntu-latest",
        "    steps:",
        "      - name: Install Rye",
        "        run: curl -sSf https://rye.astral.sh/get | bash",
        "      - run: rye sync --all-features",
        "      - run: ./scripts/lint",
      ].join("\n"),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]?.message).toContain("1.1.364");
  });

  test.each([
    'echo "rye sync --all-features"',
    'printf "%s\\n" "rye sync"',
    "# rye sync",
    "curl -sSf https://rye.astral.sh/get | bash",
    "rye --version",
    "rye sync-extra",
    "not-rye sync",
    "rye syncer",
    "cat <<'EOF'\nrye sync\nEOF",
  ])("does not open the Python gate for %s", async (run) => {
    expect(
      await analyze(
        "requirements-dev.lock",
        "pyright==1.1.364",
        [
          "on: push",
          "jobs:",
          "  lint:",
          "    runs-on: ubuntu-latest",
          "    steps:",
          "      - name: rye sync",
          `        run: ${JSON.stringify(run)}`,
        ].join("\n"),
      ),
    ).toHaveLength(0);
  });

  test.each([
    ["rye sync", "bash", "ubuntu-latest", 1],
    ["env RYE_NO_AUTO_INSTALL=1 rye sync --all-features", "sh", "ubuntu-latest", 1],
    ["rye sync", "pwsh", "ubuntu-latest", 0],
    ["rye sync", "bash", "windows-latest", 1],
  ] as const)("handles %s in %s on %s", async (run, shell, runner, count) => {
    expect(
      await analyze(
        "requirements-dev.lock",
        "pyright==1.1.364",
        [
          "on: push",
          "jobs:",
          "  lint:",
          `    runs-on: ${runner}`,
          "    steps:",
          `      - run: ${JSON.stringify(run)}`,
          `        shell: ${shell}`,
        ].join("\n"),
      ),
    ).toHaveLength(count);
  });

  test.each([
    [".buildkite/pipeline.yml", 'steps:\n  - command: "rye sync --all-features"\n'],
    [
      ".circleci/config.yml",
      [
        "version: 2.1",
        "jobs:",
        "  check:",
        "    docker:",
        "      - image: cimg/base:stable",
        "    steps:",
        "      - run: rye sync --all-features",
        "workflows:",
        "  ci:",
        "    jobs: [check]",
      ].join("\n"),
    ],
    [".gitlab-ci.yml", "check:\n  script:\n    - rye sync --all-features\n"],
  ])("recognizes Rye sync in %s", async (file, source) => {
    const cwd = await tempDirs.create("apl-rye-gate-");
    await writeRepositoryFiles(cwd, {
      [file]: source,
      "requirements-dev.lock": "pyright==1.1.364\n",
    });
    const report = await analyzeRepository({ cwd, targetPath: ".", mode: "strict", topCount: 100 });
    expect(report.findings.filter((finding) => finding.ruleId === ruleId)).toHaveLength(1);
  });
});
