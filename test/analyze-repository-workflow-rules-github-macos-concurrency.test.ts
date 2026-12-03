import { afterEach, expect, test } from "bun:test";
import { stringify } from "yaml";
import type { Diagnostic, ReportData } from "../src/types.ts";
import { analyzeRepositoryForRule, createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";
import { fixtures } from "./fixtures.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());

const ruleId = "github-macos-concurrency-bottleneck";

async function reportForFixture(fixture: string): Promise<ReportData> {
  return analyzeRepositoryForRule(
    { cwd: fixture, targetPath: ".", mode: "exploratory", topCount: 1000 },
    { id: ruleId, severity: "suggestion" },
  );
}

async function scan(
  runsOn: unknown,
  strategy: Record<string, unknown> = {},
): Promise<Diagnostic[]> {
  const cwd = await tempDirs.create("apl-github-macos-concurrency-");
  await writeRepositoryFiles(cwd, {
    ".github/workflows/ci.yml": stringify({
      name: "GitHub macOS concurrency",
      on: "push",
      jobs: { build: { "runs-on": runsOn, strategy, steps: [{ run: "echo test" }] } },
    }),
  });
  const report = await analyzeRepositoryForRule(
    { cwd, targetPath: ".", mode: "exploratory", topCount: 1000 },
    { id: ruleId, severity: "suggestion" },
  );
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

test("fixture flags the matrix job once", async () => {
  const report = await reportForFixture(fixtures.githubMacosConcurrencyBottleneckLike);
  const findings = report.findings.filter((finding) => finding.ruleId === ruleId);
  expect(findings).toHaveLength(1);
  expect(findings[0]).toMatchObject({ severity: "suggestion", confidence: "medium" });
  expect(findings[0]?.message).toContain('Job "matrix"');
  expect(findings[0]?.message).toContain("8");
  expect(findings[0]?.suggestion).toContain("max-parallel: 5");
  expect(findings[0]?.aiHandoff).toContain("max-parallel: 5");
});

test("fixture with capped, Linux, single and self-hosted jobs is clean", async () => {
  const report = await reportForFixture(fixtures.githubMacosConcurrencyBottleneckOk);
  expect(report.findings.some((finding) => finding.ruleId === ruleId)).toBe(false);
});

test.each([
  {
    name: "os matrix",
    runsOn: "${{ matrix.os }}",
    strategy: {
      matrix: { os: ["macos-15", "macos-26"], python: ["3.11", "3.12", "3.13", "3.14"] },
    },
  },
  {
    name: "include list",
    runsOn: "${{ matrix.os }}",
    strategy: {
      matrix: {
        os: ["macos-15", "macos-26"],
        python: ["3.11", "3.12", "3.13"],
        include: [{ os: "macos-26", python: "3.14" }],
      },
    },
  },
])("$name fires when it exceeds 5 macOS jobs", async ({ runsOn, strategy }) => {
  expect(await scan(runsOn, strategy)).toHaveLength(1);
});

test.each([
  {
    name: "capped",
    runsOn: "${{ matrix.os }}",
    strategy: {
      "max-parallel": 5,
      matrix: { os: ["macos-15", "macos-26"], python: ["3.11", "3.12"] },
    },
  },
  {
    name: "Linux",
    runsOn: "${{ matrix.os }}",
    strategy: { matrix: { os: ["ubuntu-latest", "ubuntu-24.04"], node: [20, 22] } },
  },
  { name: "single macOS", runsOn: "macos-latest", strategy: {} },
  {
    name: "self-hosted",
    runsOn: ["self-hosted", "macos"],
    strategy: { matrix: { os: ["macos-15", "macos-26"], python: ["3.11", "3.12"] } },
  },
  {
    name: "exclude reduces below 6",
    runsOn: "${{ matrix.os }}",
    strategy: {
      matrix: {
        os: ["macos-15", "macos-26"],
        python: ["3.11", "3.12"],
        exclude: [{ os: "macos-26", python: "3.12" }],
      },
    },
  },
])("$name is not flagged", async ({ runsOn, strategy }) => {
  expect(await scan(runsOn, strategy)).toHaveLength(0);
});

test("include that adds a new key fans out to every matching combination", async () => {
  const findings = await scan("${{ matrix.os }}", {
    matrix: {
      python: ["3.9", "3.10", "3.11", "3.12", "3.13", "3.14"],
      include: [{ os: "macos-15" }],
    },
  });
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain("6");
});

test("a conflicting include becomes a standalone combination without rewriting the base", async () => {
  // macos-15 base plus the macos-26 standalone entry: two macOS legs, below the ceiling.
  // If the include overwrote the Linux base instead, the count would still be two, so
  // keep this as a no-finding lock rather than a count assertion.
  const findings = await scan("${{ matrix.os }}", {
    matrix: {
      os: ["ubuntu-latest", "macos-15"],
      python: ["3.12"],
      include: [{ os: "macos-26" }],
    },
  });
  expect(findings).toHaveLength(0);
});

test("message reports the macOS leg count", async () => {
  const findings = await scan("${{ matrix.os }}", {
    matrix: { os: ["macos-15", "macos-26"], python: ["3.11", "3.12", "3.13", "3.14"] },
  });
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain("8");
});

test("six includes enriching one macOS combination still produce one job", async () => {
  expect(
    await scan("${{ matrix.os }}", {
      matrix: {
        os: ["macos-15"],
        include: Array.from({ length: 6 }, (_, index) => ({ [`extra${index}`]: index })),
      },
    }),
  ).toHaveLength(0);
});

test("overlapping includes count each base only once and retain earlier additions", async () => {
  const findings = await scan("${{ matrix.runner }}", {
    matrix: {
      version: [1, 2, 3, 4, 5, 6],
      include: [{ runner: "macos-15" }, { extra: true }, { version: 1, extra: false }],
    },
  });
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain("6 macOS jobs");
});

test.each([
  ["macos-15", "ubuntu-latest", 0],
  ["ubuntu-latest", "macos-15", 1],
] as const)(
  "include-only runner value %s can be overwritten with %s",
  async (first, last, count) => {
    const findings = await scan("${{ matrix.runner }}", {
      matrix: {
        version: [1, 2, 3, 4, 5, 6],
        include: [{ runner: first }, { runner: last }],
      },
    });
    expect(findings).toHaveLength(count);
    if (count) {
      expect(findings[0]?.message).toContain("6 macOS jobs");
    }
  },
);

test("include-only matrices keep each entry as a separate job", async () => {
  const findings = await scan("${{ matrix.os }}", {
    matrix: { include: Array.from({ length: 6 }, () => ({ os: "macos-15" })) },
  });
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain("6 macOS jobs");
});

test("standalone includes are not merged into each other", async () => {
  const findings = await scan("${{ matrix.os }}", {
    matrix: {
      os: ["ubuntu-latest"],
      include: Array.from({ length: 6 }, () => ({ os: "macos-15" })),
    },
  });
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain("6 macOS jobs");
});
