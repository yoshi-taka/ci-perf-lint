import { afterEach, expect, test } from "bun:test";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const dirs = createTempDirTracker();
afterEach(async () => dirs.cleanup());

const ruleId = "elixir-otp-version-performance";

async function findingsFor(image: string) {
  const root = await dirs.create("apl-elixir-erlang-tag-");
  await writeRepositoryFiles(root, {
    "mix.exs": "defmodule App.MixProject do\n  use Mix.Project\nend\n",
    Dockerfile: [`FROM ${image}`, "WORKDIR /app", "COPY . .", "RUN mix deps.get", ""].join("\n"),
    ".github/workflows/ci.yml": [
      "name: ci",
      "on: push",
      "jobs:",
      "  test:",
      "    runs-on: ubuntu-latest",
      "    container:",
      `      image: ${image}`,
      "    steps:",
      "      - uses: actions/checkout@v4",
      "      - run: mix test",
      "",
    ].join("\n"),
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
  "elixir:1.15.7-erlang-25.3.2.8-debian-bookworm-20240101-slim",
  "elixir:1.15.7-otp-25.3.2",
])("reads OTP 25 from %s in workflows and Dockerfiles", async (image) => {
  const findings = await findingsFor(image);
  const workflow = findings.filter((finding) => finding.scope !== "repository");
  const repository = findings.filter((finding) => finding.scope === "repository");

  expect(workflow.some((finding) => finding.message.includes("OTP 25"))).toBe(true);
  expect(workflow.some((finding) => finding.message.includes("1.15.7"))).toBe(true);
  expect(repository.some((finding) => finding.message.includes("OTP 25"))).toBe(true);
  expect(repository.some((finding) => finding.message.includes("1.15.7"))).toBe(true);
});
