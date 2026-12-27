import { expect, test } from "bun:test";
import { stringify } from "yaml";
import { parseWorkflow } from "../src/workflow.ts";
import { getRunsOnLabelSpec } from "../src/rules/shared/runs-on-facts.ts";

function spec(runsOn: unknown) {
  const workflow = parseWorkflow(
    "/repo/.github/workflows/ci.yml",
    "/repo",
    stringify({ on: "push", jobs: { test: { "runs-on": runsOn, steps: [] } } }),
  );
  return getRunsOnLabelSpec(workflow.jobs[0]!);
}

test("parses slash-joined RunsOn constraints", () => {
  expect(
    spec("runs-on=${{ github.run_id }}/runner=2cpu-linux-x64/sticky=build-cache:30gb"),
  ).toMatchObject({
    isRunsOn: true,
    fleet: false,
    pool: false,
    runner: "2cpu-linux-x64",
    sticky: true,
    hasMatrixReference: false,
    unknownKeys: [],
    repeatedKeys: [],
  });
});

test("parses comma-separated RunsOn constraints", () => {
  expect(spec("runs-on=${{ github.run_id }},cpu=4,family=m8")).toMatchObject({ isRunsOn: true });
});

test("parses array-form RunsOn labels", () => {
  expect(spec(["runs-on=${{ github.run_id }}", "runner=2cpu-linux-x64"])).toMatchObject({
    isRunsOn: true,
    runner: "2cpu-linux-x64",
  });
});

test("recognizes Fleet and pool routing labels", () => {
  expect(spec("runs-on/fleet=linux-small/env=production")).toMatchObject({
    isRunsOn: true,
    fleet: true,
    pool: false,
  });
  expect(spec("runs-on/pool=small-x64")).toMatchObject({
    isRunsOn: true,
    fleet: false,
    pool: true,
  });
});

test("detects matrix and job-index references", () => {
  expect(spec("runs-on=${{ github.run_id }}-${{ matrix.shard }}/cpu=4").hasMatrixReference).toBe(
    true,
  );
  expect(
    spec("runs-on=${{ github.run_id }}-${{ strategy.job-index }}/cpu=4").hasMatrixReference,
  ).toBe(true);
  expect(spec("runs-on=${{ github.run_id }}/cpu=4").hasMatrixReference).toBe(false);
  expect(spec("runs-on=${{ github.run_id }}-${{ matrix['shard'] }}/cpu=4").hasMatrixReference).toBe(
    true,
  );
  expect(spec('runs-on=${{ github.run_id }}-${{ matrix["shard"] }}/cpu=4').hasMatrixReference).toBe(
    true,
  );
});

test("distinguishes runtime-dynamic label expressions from fixed run identifiers", () => {
  expect(spec("runs-on=${{ github.run_id }}/runner=2cpu-linux-x64").runtimeDynamic).toBe(false);
  expect(spec("runs-on=${{ github.run_id }}/runner=${{ inputs.runner }}").runtimeDynamic).toBe(
    true,
  );
  expect(spec("runs-on=${{ github.run_id }}/${{ inputs.label }}").runtimeDynamic).toBe(true);
});

test("does not split separators inside expressions", () => {
  expect(
    spec("runs-on=${{ github.run_id }}/image=${{ format('ubuntu24-full-{0}', matrix.arch) }}"),
  ).toMatchObject({ isRunsOn: true, hasMatrixReference: true });
});

test("reports unknown and repeated labels", () => {
  expect(
    spec(["runs-on=${{ github.run_id }}", "self-hosted", "family=m8", "family=c8"]),
  ).toMatchObject({
    unknownKeys: ["self-hosted"],
    repeatedKeys: ["family"],
  });
});

test("does not treat other runners as RunsOn", () => {
  expect(spec("ubuntu-latest")).toMatchObject({ isRunsOn: false });
  expect(spec("${{ matrix.runner }}")).toMatchObject({ isRunsOn: false });
});
