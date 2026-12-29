import { join, resolve } from "node:path";
import { realpathSync } from "node:fs";
import { compare, results, ts } from "./compare";
const corpus = resolve(process.argv[5]);
const rows = [];
for (const line of (await Bun.file(join(import.meta.dir, "projects.txt")).text()).trim().split("\n")) {
  const [repo, rev] = line.split(" ");
  const name = repo.replace("/", "-");
  if (process.env.PROJECT && !repo.includes(process.env.PROJECT)) continue;
  const root = realpathSync(join(corpus, name + "-" + rev));
  for (const mode of ["exploratory", "strict"]) {
    // The old CLI expands composite actions in place on cached workflows.
    // Reusing the same process for both modes changes the second report.
    // Keep a Blood-only rule from displacing a shared group at the default cutoff.
    const args = [".", "--format", "json", "--mode", mode, "--top", "1000"];
    const p = Bun.spawn([process.execPath, join(import.meta.dir, "oracle.ts"), ts, root, ...args], {
      stdout: "pipe",
      stderr: "pipe",
      timeout: 60000,
    });
    const [stdout, stderr, exit] = await Promise.all([
      new Response(p.stdout).text(),
      new Response(p.stderr).text(),
      p.exited,
    ]);
    if (exit || stderr) throw Error(`${repo} ${mode}: ${exit} ${stderr}`);
    const row = await compare(root, `${name}-${mode}`, args, JSON.parse(stdout));
    rows.push(row);
    if (row.diff.length) console.log(JSON.stringify(row));
  }
}
await Bun.write(join(results, "summary.json"), JSON.stringify(rows, null, 2));
console.log({ runs: rows.length, different: rows.filter((r) => r.diff.length).length });
if (!rows.length || rows.some((r) => r.diff.length)) process.exitCode = 1;
