import { test, expect } from "bun:test";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";
import { analyzeRepository } from "../src/repo.ts";

const tempDirs = createTempDirTracker();

test("flags prisma migrate dev in CI", async () => {
  const root = await tempDirs.create("prisma-");
  await writeRepositoryFiles(root, {
    ".github/workflows/ci.yml": `name: CI\non: pull_request\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm ci\n      - run: npx prisma migrate dev\n`,
  });
  const result = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    topCount: 20,
    mode: "strict",
  });
  const finding = result.findings.find((f) => f.ruleId === "avoid-prisma-migrate-dev-in-ci");
  expect(finding).toBeDefined();
  expect(finding?.suggestion).toContain("If no migrations are committed");
  expect(finding?.suggestion).toContain("prisma db push");
  expect(finding?.aiHandoff).toContain("check whether migrations are committed");
  expect(finding?.aiHandoff).toContain("not as a production migration substitute");
  expect(finding?.measurementHint).toContain("expected schema exists");
  await tempDirs.cleanup();
});

test("flags a versioned prisma CLI invocation", async () => {
  const root = await tempDirs.create("prisma-versioned-");
  await writeRepositoryFiles(root, {
    ".github/workflows/ci.yml": `name: CI\non: pull_request\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npx prisma@5.20.0 migrate dev\n`,
  });
  const result = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    topCount: 20,
    mode: "strict",
  });
  expect(result.findings.some((f) => f.ruleId === "avoid-prisma-migrate-dev-in-ci")).toBe(true);
  await tempDirs.cleanup();
});

test("does not flag prisma migrate dev --create-only", async () => {
  const root = await tempDirs.create("prisma2-");
  await writeRepositoryFiles(root, {
    ".github/workflows/ci.yml": `name: CI\non: pull_request\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npx prisma migrate dev --create-only\n`,
  });
  const result = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    topCount: 20,
    mode: "strict",
  });
  expect(result.findings.some((f) => f.ruleId === "avoid-prisma-migrate-dev-in-ci")).toBe(false);
  await tempDirs.cleanup();
});

test("does not flag printed examples", async () => {
  const root = await tempDirs.create("prisma3-");
  await writeRepositoryFiles(root, {
    ".github/workflows/ci.yml": `name: CI\non: pull_request\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo "prisma migrate dev"\n`,
  });
  const result = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    topCount: 20,
    mode: "strict",
  });
  expect(result.findings.some((f) => f.ruleId === "avoid-prisma-migrate-dev-in-ci")).toBe(false);
  await tempDirs.cleanup();
});
