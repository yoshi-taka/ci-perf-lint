import { afterEach, expect, test } from "bun:test";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const dirs = createTempDirTracker();
afterEach(async () => dirs.cleanup());

const ruleId = "tox-without-tox-uv";

async function findingsFor(install: string) {
  const root = await dirs.create("apl-tox-uv-install-");
  await writeRepositoryFiles(root, {
    ".github/workflows/ci.yml": [
      "name: ci",
      "on: push",
      "jobs:",
      "  test:",
      "    runs-on: ubuntu-latest",
      "    steps:",
      "      - uses: actions/checkout@v4",
      `      - run: ${install}`,
      "      - run: tox run",
      "",
    ].join("\n"),
    "tox.ini": "[tox]\nenvlist = py312\n",
  });
  const report = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    mode: "strict",
    topCount: 1000,
  });
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

test.each([
  "uv tool install tox --with tox-uv",
  "uv tool install --with tox-uv tox",
  "uv tool install tox --with=tox-uv",
  "pipx inject tox tox-uv",
  "uv tool install tox --with tox-uv==0.1.4",
  "pip install tox tox-uv",
])("recognizes tox-uv installation form: %s", async (install) => {
  expect(await findingsFor(install)).toEqual([]);
});

test.each(["uv tool install tox", "pipx install tox"])(
  "does not treat a tox-only install as tox-uv: %s",
  async (install) => {
    const findings = await findingsFor(install);
    expect(findings.length).toBeGreaterThan(0);
  },
);
