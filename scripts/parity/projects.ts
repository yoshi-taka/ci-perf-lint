// Download immutable source archives only. Never install or run the projects.
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
if (!process.argv[2]) throw Error("Supply a corpus directory");
const root = resolve(process.argv[2]);
mkdirSync(root, { recursive: true });
const lines = (await Bun.file(join(import.meta.dir, "projects.txt")).text()).trim().split("\n");
async function run(cmd: string[]) {
  const p = Bun.spawn(cmd, { stderr: "inherit", stdout: "ignore" });
  if ((await p.exited) !== 0 || p.signalCode) throw Error(cmd.join(" "));
}
await Promise.all(
  Array.from({ length: 3 }, async () => {
    for (let line; (line = lines.shift());) {
      if (!/^[\w.-]+\/[\w.-]+ [a-f0-9]{40}$/.test(line)) throw Error(line);
      const [repo, rev] = line.split(" ");
      const target = join(root, repo.replace("/", "-") + "-" + rev);
      if (existsSync(target)) continue;
      const tmp = mkdtempSync(join(root, ".download-"));
      try {
        const file = join(tmp, "source.tgz");
        const dir = join(tmp, "repo");
        mkdirSync(dir);
        await run([
          "curl",
          "--disable",
          "-fsSL",
          "--retry",
          "2",
          "--max-time",
          "120",
          `https://codeload.github.com/${repo}/tar.gz/${rev}`,
          "-o",
          file,
        ]);
        await run(["tar", "-xzf", file, "--strip-components=1", "-C", dir]);
        renameSync(dir, target);
        console.log(repo);
      } catch (e) {
        console.error(e);
        process.exitCode = 1;
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    }
  }),
);
