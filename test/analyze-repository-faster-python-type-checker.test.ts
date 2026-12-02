import { afterAll, describe, expect, test } from "bun:test";
import { stringify } from "yaml";
import { analyzeRepository } from "../src/repo.ts";
import { assertRuleTestReport, createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const tempDirs = createTempDirTracker();
afterAll(() => tempDirs.cleanup());
const ruleId = "consider-faster-python-type-checker";

async function analyze(
  run: string,
  files: Record<string, string> = {},
  stepOptions: Record<string, unknown> = {},
) {
  const cwd = await tempDirs.create("apl-faster-python-checker-");
  await writeRepositoryFiles(cwd, {
    ".github/workflows/ci.yml": stringify({
      on: "push",
      jobs: {
        check: { "runs-on": "ubuntu-latest", steps: [{ name: "Type check", run, ...stepOptions }] },
      },
    }),
    ...files,
  });
  const report = await analyzeRepository({ cwd, targetPath: ".", mode: "strict", topCount: 1000 });
  assertRuleTestReport(report, { id: ruleId, severity: "warning" });
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

describe(ruleId, () => {
  test.each([
    "mypy src",
    "python -m mypy src",
    "python3.12 -m mypy --strict src",
    "uv run mypy src",
    "uv run --frozen mypy src",
    "uv run --locked --offline python -m mypy src",
    "poetry run mypy src",
    "pipenv run mypy src",
    ".venv/bin/mypy src",
    "env MYPYPATH=src mypy src",
    "mypy src && mypy tests",
  ])("warns for an executable check: %s", async (run) => {
    const findings = await analyze(run);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.severity).toBe("warning");
    expect(findings[0]?.scope).toBe("repository");
    expect(findings[0]?.location.path).toBe(".github/workflows/ci.yml");
    expect(findings[0]?.suggestion).toContain("ty");
    expect(findings[0]?.suggestion).toContain("Pyright");
    expect(findings[0]?.suggestion).toContain("Pyrefly");
    expect(findings[0]?.aiHandoff).toContain("Do not remove mypy");
    expect(findings[0]?.why).toContain("does not establish");
  });

  test.each([
    'echo "mypy src"',
    'printf "%s\\n" "mypy src"',
    "# mypy src",
    "mypy --help",
    "mypy --version",
    "uv run mypy -h",
    "pip install mypy",
    "tox -e mypy",
    "nox -s mypy",
    "make mypy",
    "./scripts/check-types",
    "python scripts/mypy.py",
    "uv run --unknown mypy src",
    "poetry run --frozen mypy src",
    "cat <<'EOF'\nmypy src\nEOF",
    "cd project && mypy src",
  ])("ignores metadata, indirect or unknown execution: %s", async (run) => {
    expect(await analyze(run, { "requirements-dev.txt": "mypy==2.4.1\n" })).toHaveLength(0);
  });

  test("ignores mypy in a step label", async () => {
    expect(await analyze("true", {}, { name: "mypy src" })).toHaveLength(0);
  });
  test("ignores an unmodeled shell", async () => {
    expect(await analyze("mypy src", {}, { shell: "pwsh" })).toHaveLength(0);
  });

  test.each([
    ["mypy.ini", "[mypy]\nplugins = pydantic.mypy\n"],
    [".mypy.ini", "[mypy]\nplugins =\n    my_custom_plugin\n"],
    ["setup.cfg", "[mypy]\nplugins = django_stubs_ext\n"],
    ["pyproject.toml", '[tool.mypy]\nplugins = ["pydantic.mypy"]\n'],
    ["nested/pyproject.toml", '[tool.mypy]\nplugins = [\n  "mypy_django_plugin.main",\n]\n'],
  ])("suppresses repositories with plugins in %s", async (file, source) => {
    expect(await analyze("mypy src", { [file]: source })).toHaveLength(0);
  });

  test.each([
    "[mypy]\n# plugins = pydantic.mypy\n",
    "[mypy]\nplugins =\nignore_missing_imports = True\n",
    "[tool.mypy]\nplugins = []\n",
    '[tool.mypy]\nplugins = [\n # "plugin"\n]\n',
    "[other]\nplugins = something_else\n",
  ])("does not confuse empty/unrelated plugins with mypy plugins: %s", async (source) => {
    const file = source.includes("[tool.") ? "pyproject.toml" : "mypy.ini";
    expect(await analyze("mypy src", { [file]: source })).toHaveLength(1);
  });

  test.each(["--config-file config/types.cfg", "--config-file=config/types.cfg"])(
    "reads explicit config %s",
    async (flag) => {
      expect(
        await analyze(`mypy ${flag} src`, {
          "config/types.cfg": "[mypy]\nplugins = custom_plugin\n",
        }),
      ).toHaveLength(0);
      expect(
        await analyze(`mypy ${flag} src`, {
          "config/types.cfg": "[mypy]\nstrict = True\n",
        }),
      ).toHaveLength(1);
    },
  );
  test.each([
    "--config-file missing.ini",
    '--config-file "$MYPY_CONFIG"',
    "--config-file /dev/null",
  ])("does not claim compatibility for unresolved config %s", async (flag) =>
    expect(await analyze(`mypy ${flag} src`)).toHaveLength(0),
  );
  test("resolves custom configs from the step working directory", async () => {
    expect(
      await analyze(
        "mypy --config-file types.ini src",
        {
          "backend/types.ini": "[mypy]\nplugins = custom_plugin\n",
        },
        { "working-directory": "backend" },
      ),
    ).toHaveLength(0);
  });
  test("a custom plugin elsewhere in CI suppresses the repository-wide advice", async () => {
    expect(
      await analyze("mypy src\nmypy --config-file custom.ini tests", {
        "custom.ini": "[mypy]\nplugins = custom_plugin\n",
      }),
    ).toHaveLength(0);
  });

  test.each(["ty", "pyright", "pyrefly", "zuban", "basedpyright"])(
    "suppresses an adopted alternative %s",
    async (tool) => {
      for (const [file, text] of [
        ["requirements-dev.txt", `${tool}>=1.0\n`],
        ["pyproject.toml", `[dependency-groups]\ndev = ["${tool}"]\n`],
        ["pyproject.toml", `[tool.poetry.group.dev.dependencies]\n${tool} = "*"\n`],
        ["pyproject.toml", `[tool.${tool}]\n`],
        ["uv.lock", `[[package]]\nname = "${tool}"\nversion = "1.0.0"\n`],
        ["package.json", JSON.stringify({ devDependencies: { [tool]: "^1.0" } })],
        ["Pipfile", `[dev-packages]\n${tool} = "*"\n`],
      ]) {
        expect(await analyze("mypy src", { [file!]: text! })).toHaveLength(0);
      }
      expect(await analyze(`mypy src\n${tool} check src`)).toHaveLength(0);
      expect(await analyze(`mypy src\npip install ${tool}`)).toHaveLength(0);
    },
  );
  test.each([
    "ty.toml",
    "pyrightconfig.json",
    "pyrefly.toml",
    "basedpyrightconfig.json",
    "zuban.toml",
  ])("recognizes alternative config %s", async (file) =>
    expect(await analyze("mypy src", { [file]: "" })).toHaveLength(0),
  );
  test("does not treat printed alternatives and dependency comments as adoption", async () => {
    expect(
      await analyze('mypy src\necho "ty check"\nprintf "%s\\n" "pip install pyright"', {
        "requirements-dev.txt": "# pyrefly>=1\nmypy==2.4.1\n",
        "pyproject.toml": '[project]\nname = "example"\ndescription = "ty"\n',
      }),
    ).toHaveLength(1);
  });
  test.each([
    "python -m pip install ty",
    "uv pip install pyrefly",
    "uv tool install ty",
    "uv add --dev pyright",
    "poetry add --group dev pyrefly",
    "pipenv install --dev pyright",
    "uvx pyright",
  ])("recognizes explicit alternative installation/use: %s", async (command) => {
    expect(await analyze(`mypy src\n${command}`)).toHaveLength(0);
  });
  test("does not interpret an install option value as an alternative dependency", async () => {
    expect(await analyze("mypy src\npip install --target ty mypy")).toHaveLength(1);
  });
  test("mypy dependency declaration alone is insufficient", async () => {
    expect(await analyze("true", { "requirements.txt": "mypy==2.4.1" })).toHaveLength(0);
  });

  test("matches the compatibility decision on all Boolean input combinations", async () => {
    for (let bits = 0; bits < 16; bits++) {
      const executes = Boolean(bits & 1);
      const plugin = Boolean(bits & 2);
      const alternative = Boolean(bits & 4);
      const unknown = Boolean(bits & 8);
      const command = `mypy ${unknown ? "--config-file missing.ini " : ""}src`;
      expect(
        await analyze(executes ? command : `echo "${command}"`, {
          "mypy.ini": plugin ? "[mypy]\nplugins = custom_plugin\n" : "[mypy]\n",
          "requirements-dev.txt": alternative ? "pyright>=1.1.414\n" : "mypy==2.4.1\n",
        }),
      ).toHaveLength(executes && !plugin && !alternative && !unknown ? 1 : 0);
    }
  });

  test.each([
    [".buildkite/pipeline.yml", 'steps:\n  - command: "mypy src"\n'],
    [".gitlab-ci.yml", "check:\n  script:\n    - poetry run mypy src\n"],
    [
      ".circleci/config.yml",
      stringify({
        version: 2.1,
        jobs: {
          check: {
            docker: [{ image: "cimg/base:stable" }],
            steps: [{ run: "pipenv run mypy src" }],
          },
        },
        workflows: { ci: { jobs: ["check"] } },
      }),
    ],
  ])("supports direct checker execution in %s", async (file, source) => {
    const cwd = await tempDirs.create("apl-mypy-alternative-ci-");
    await writeRepositoryFiles(cwd, { [file]: source });
    const report = await analyzeRepository({
      cwd,
      targetPath: ".",
      mode: "strict",
      topCount: 1000,
    });
    assertRuleTestReport(report, { id: ruleId, severity: "warning" });
    const findings = report.findings.filter((finding) => finding.ruleId === ruleId);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.workflow).toBe(file);
    expect(findings[0]?.location.path).toBe(file);
  });
});
