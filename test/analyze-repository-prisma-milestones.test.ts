import { test, expect } from "bun:test";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";
import { analyzeRepository } from "../src/repo.ts";

const tempDirs = createTempDirTracker();

const workflow = `name: CI\non: pull_request\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/setup-node@v4\n        with:\n          node-version: 20\n      - run: npm ci\n      - run: npx prisma generate\n`;

function packageJson(dependencies: Record<string, string>): string {
  return JSON.stringify({ name: "app", dependencies }, null, 2);
}

async function analyze(files: Record<string, string>) {
  const root = await tempDirs.create("prisma-milestone-");
  await writeRepositoryFiles(root, files);
  return analyzeRepository({ cwd: root, targetPath: ".", topCount: 20, mode: "strict" });
}

test("flags Prisma 4 below 4.8", async () => {
  const report = await analyze({
    ".github/workflows/ci.yml": workflow,
    "package.json": packageJson({ prisma: "4.7.0", "@prisma/client": "4.7.0" }),
  });
  expect(
    report.findings.some((f) => f.ruleId === "prefer-prisma-4-minor-performance-milestone"),
  ).toBe(true);
});

test("does not flag Prisma 4.8 or later", async () => {
  const report = await analyze({
    ".github/workflows/ci.yml": workflow,
    "package.json": packageJson({ prisma: "4.16.2", "@prisma/client": "4.16.2" }),
  });
  expect(
    report.findings.some((f) => f.ruleId === "prefer-prisma-4-minor-performance-milestone"),
  ).toBe(false);
});

test("does not flag Prisma 5", async () => {
  const report = await analyze({
    ".github/workflows/ci.yml": workflow,
    "package.json": packageJson({ prisma: "5.22.0", "@prisma/client": "5.22.0" }),
  });
  expect(
    report.findings.some((f) => f.ruleId === "prefer-prisma-4-minor-performance-milestone"),
  ).toBe(false);
});

test("does not flag an open 4.x range without a lockfile", async () => {
  const report = await analyze({
    ".github/workflows/ci.yml": workflow,
    "package.json": packageJson({ "@prisma/client": "^4.0.0" }),
  });
  expect(
    report.findings.some((f) => f.ruleId === "prefer-prisma-4-minor-performance-milestone"),
  ).toBe(false);
});

test("flags Prisma 5 below 5.17", async () => {
  const report = await analyze({
    ".github/workflows/ci.yml": workflow,
    "package.json": packageJson({ prisma: "5.16.2", "@prisma/client": "5.16.2" }),
  });
  const finding = report.findings.find(
    (f) => f.ruleId === "prefer-prisma-5-minor-performance-milestone",
  );
  expect(finding).toBeDefined();
  expect(finding?.severity).toBe("warning");
});

test("flags a closed comparator range that cannot reach 5.17", async () => {
  const report = await analyze({
    ".github/workflows/ci.yml": workflow,
    "package.json": packageJson({ prisma: ">=5.0.0 <5.17.0", "@prisma/client": "5.17.0" }),
  });
  expect(
    report.findings.some((f) => f.ruleId === "prefer-prisma-5-minor-performance-milestone"),
  ).toBe(true);
});

test("does not flag a comparator range that can reach 5.17", async () => {
  const report = await analyze({
    ".github/workflows/ci.yml": workflow,
    "package.json": packageJson({ prisma: ">=5.0.0 <6.0.0", "@prisma/client": "5.17.0" }),
  });
  expect(
    report.findings.some((f) => f.ruleId === "prefer-prisma-5-minor-performance-milestone"),
  ).toBe(false);
});

test("does not flag Prisma 5.17 or later", async () => {
  const report = await analyze({
    ".github/workflows/ci.yml": workflow,
    "package.json": packageJson({ prisma: "5.22.0", "@prisma/client": "5.22.0" }),
  });
  expect(
    report.findings.some((f) => f.ruleId === "prefer-prisma-5-minor-performance-milestone"),
  ).toBe(false);
});

test("flags Prisma 6 below 6.16", async () => {
  const report = await analyze({
    ".github/workflows/ci.yml": workflow,
    "package.json": packageJson({ prisma: "6.12.0", "@prisma/client": "6.12.0" }),
  });
  expect(
    report.findings.some((f) => f.ruleId === "prefer-prisma-6-minor-performance-milestone"),
  ).toBe(true);
});

test("does not flag Prisma 6.16 or later", async () => {
  const report = await analyze({
    ".github/workflows/ci.yml": workflow,
    "package.json": packageJson({ prisma: "6.19.3", "@prisma/client": "6.19.3" }),
  });
  expect(
    report.findings.some((f) => f.ruleId === "prefer-prisma-6-minor-performance-milestone"),
  ).toBe(false);
});

test("mixed Prisma majors report only the newest major", async () => {
  const report = await analyze({
    ".github/workflows/ci.yml": workflow,
    "package.json": packageJson({ prisma: "5.16.2", "@prisma/client": "6.12.0" }),
  });
  expect(
    report.findings.some((f) => f.ruleId === "prefer-prisma-5-minor-performance-milestone"),
  ).toBe(false);
  expect(
    report.findings.some((f) => f.ruleId === "prefer-prisma-6-minor-performance-milestone"),
  ).toBe(true);
});

test("mixed majors stay quiet when the newest major is current", async () => {
  const report = await analyze({
    ".github/workflows/ci.yml": workflow,
    "package.json": packageJson({ prisma: "5.16.2", "@prisma/client": "6.19.3" }),
  });
  expect(
    report.findings.some(
      (f) =>
        f.ruleId === "prefer-prisma-5-minor-performance-milestone" ||
        f.ruleId === "prefer-prisma-6-minor-performance-milestone",
    ),
  ).toBe(false);
});

test("flags Prisma 7 below 7.10", async () => {
  const report = await analyze({
    ".github/workflows/ci.yml": workflow,
    "package.json": packageJson({ prisma: "7.3.0", "@prisma/client": "7.3.0" }),
  });
  expect(
    report.findings.some((f) => f.ruleId === "prefer-prisma-7-minor-performance-milestone"),
  ).toBe(true);
});

test("flags Prisma 7.4 through 7.9", async () => {
  const report = await analyze({
    ".github/workflows/ci.yml": workflow,
    "package.json": packageJson({ prisma: "7.5.0", "@prisma/client": "7.5.0" }),
  });
  expect(
    report.findings.some((f) => f.ruleId === "prefer-prisma-7-minor-performance-milestone"),
  ).toBe(true);
});

test("does not flag Prisma 7.10 or later", async () => {
  const report = await analyze({
    ".github/workflows/ci.yml": workflow,
    "package.json": packageJson({ prisma: "7.10.1", "@prisma/client": "7.10.1" }),
  });
  expect(
    report.findings.some((f) => f.ruleId === "prefer-prisma-7-minor-performance-milestone"),
  ).toBe(false);
});
