import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { parseDocument } from "yaml";
import { testTempRoot } from "./temp-root";

interface DocsJob {
  needs: string;
  if: string;
  permissions: { contents: string };
  concurrency: { group: string; "cancel-in-progress": boolean };
  steps: {
    uses?: string;
    with?: Record<string, unknown>;
    run?: string;
    env?: Record<string, string>;
  }[];
}

async function docsJob(): Promise<DocsJob> {
  const text = await Bun.file(
    path.join(import.meta.dir, "../.github/workflows/publish.yml"),
  ).text();
  const workflow = parseDocument(text).toJS() as { jobs: { docs: DocsJob } };
  return workflow.jobs.docs;
}

test("only successful stable tag releases advance docs-main, with no Cloudflare deploy in Actions", async () => {
  const job = await docsJob();
  expect(job.needs).toBe("publish");
  expect(job.if).toBe("github.event_name == 'push' && !contains(github.ref_name, '-')");
  expect(job.permissions.contents).toBe("write");
  expect(job.concurrency).toEqual({ group: "docs-main", "cancel-in-progress": false });
  const checkout = job.steps.find((step) => step.uses?.startsWith("actions/checkout@"));
  expect(checkout?.with).toEqual({ ref: "${{ github.sha }}", "fetch-depth": 0 });
  const advance = job.steps.find((step) => step.run?.startsWith("git push"));
  expect(advance?.env).toEqual({ DOCS_COMMIT: "${{ github.sha }}" });
  expect(advance?.run).toBe('git push origin "${DOCS_COMMIT}:refs/heads/docs-main"');
  expect(job.steps.some((step) => step.run?.includes("checkout.workers"))).toBe(true);
  expect(job.steps).toHaveLength(3);
});

test("Workers serves the existing static output with directory URLs and real 404s", async () => {
  const config = Bun.TOML.parse(
    await Bun.file(path.join(import.meta.dir, "../wrangler.toml")).text(),
  ) as Record<string, unknown>;
  expect(config.name).toBe("ci-perf-lint-site");
  expect(config.compatibility_date).toBe("2026-05-03");
  expect(config.assets).toEqual({
    directory: "site/dist",
    html_handling: "force-trailing-slash",
    not_found_handling: "404-page",
  });
  expect(config.pages_build_output_dir).toBeUndefined();
  expect(config.main).toBeUndefined();
  expect(config.vars).toBeUndefined();
  expect(config.routes).toBeUndefined(); // Cutover requires separate approval.
});

test("the real workflow command pushes the release, not newer main, and refuses rollback", async () => {
  const root = await mkdtemp(path.join(testTempRoot(), "docs-release-"));
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_COUNT: "0",
    GIT_AUTHOR_NAME: "Docs test",
    GIT_AUTHOR_EMAIL: "docs@example.invalid",
    GIT_COMMITTER_NAME: "Docs test",
    GIT_COMMITTER_EMAIL: "docs@example.invalid",
  };
  const git = (...args: string[]) => {
    const result = Bun.spawnSync(["git", ...args], { cwd: root, env });
    if (result.exitCode !== 0) {
      throw new Error(result.stderr.toString());
    }
    return result.stdout.toString().trim();
  };
  const commit = (message: string) => {
    git(
      "-c",
      "commit.gpgsign=false",
      "-c",
      "core.hooksPath=/dev/null",
      "commit",
      "--allow-empty",
      "-m",
      message,
    );
    return git("rev-parse", "HEAD");
  };
  try {
    git("init", "--bare", "remote.git");
    git("init", "--initial-branch=main");
    git("remote", "add", "origin", path.join(root, "remote.git"));
    const first = commit("first release");
    const command = (await docsJob()).steps.find((step) => step.run?.startsWith("git push"))?.run;
    if (!command) {
      throw new Error("Missing docs push command");
    }
    const advance = (sha: string) =>
      Bun.spawnSync(["bash", "-eu", "-c", command], {
        cwd: root,
        env: { ...env, DOCS_COMMIT: sha },
      });
    const deployed = () => git("--git-dir=remote.git", "rev-parse", "refs/heads/docs-main");
    expect(advance(first).exitCode).toBe(0); // Bootstrap.
    expect(deployed()).toBe(first);
    const release = commit("next release");
    const newerMain = commit("unreleased work");
    git("push", "origin", "main");
    expect(advance(release).exitCode).toBe(0);
    expect(deployed()).toBe(release);
    expect(deployed()).not.toBe(newerMain);
    expect(advance(release).exitCode).toBe(0); // Retry is idempotent.
    expect(advance(first).exitCode).not.toBe(0); // Old rerun cannot roll back.
    expect(deployed()).toBe(release);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
