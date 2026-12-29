// Test a neighborhood of each positive example through both CLI entry points.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync, truncateSync } from "node:fs";
import { dirname, join } from "node:path";
import { cli, compare, results, ts, oracle } from "./compare";

const { mutate, Rng } = await import(join(ts, "src/fuzz/mutator.ts"));
const { parseDocument } = await import(import.meta.resolve("yaml", join(ts, "src/main.ts")));
const examples = await Bun.file(join(import.meta.dir, "pairs.json")).json();
const rows = [];
for (const { id, files, change, dirs = [], args, bytes, count } of examples) {
  if (process.env.RULE && !id.includes(process.env.RULE)) continue;
  const root = realpathSync(mkdtempSync(join(results, "mutate-")));
  const rng = new Rng(Bun.hash.crc32(id));
  const paths = Object.keys(files);
  const target = change?.path ?? paths[0];
  const source = files[target];
  const variants = new Map<string, [string, string]>();
  function add(name: string, path: string, text: string) {
    if (text === files[path] || [...variants.values()].some(([p, s]) => p === path && s === text))
      return false;
    if (/\.ya?ml$/.test(path) && parseDocument(text).errors.length) return false;
    if (path.endsWith(".json")) {
      try {
        JSON.parse(text);
      } catch {
        return false;
      }
    }
    variants.set(name, [path, text]);
    return true;
  }
  if (change) {
    const { from, to } = change;
    if (source.split(from).length > 2)
      add(
        "first",
        target,
        source.replace(from, () => to),
      );
    const tokens = [...from.matchAll(/\d+/g)];
    for (const [i, match] of tokens.slice(0, 3).entries()) {
      const value = Number(match[0]);
      if (value > 10000) continue;
      for (const step of [-1, 1]) {
        if (value + step < 0) continue;
        const replacement =
          from.slice(0, match.index) + (value + step) + from.slice(match.index! + match[0].length);
        add(
          `number-${i}-${step}`,
          target,
          source.replaceAll(from, () => replacement),
        );
      }
    }
  }
  const wf = paths.find((p) => p.startsWith(".github/workflows/"));
  if (wf) {
    const text = files[wf];
    add("job-disabled", wf, text.replace(/^( +)runs-on:/m, "$1if: false\n$1runs-on:"));
    add("self-hosted", wf, text.replace(/^( +)runs-on: .+$/m, "$1runs-on: self-hosted"));
    add("step-disabled", wf, text.replace(/^( +)- (run|uses|name):/m, "$1- if: false\n$1  $2:"));
  }
  const input = Buffer.from(source);
  for (let i = 0, n = 0; i < 50 && n < 3; i++) {
    const text = mutate(input, rng, [input]).toString();
    if (!text.includes("\uFFFD") && !text.includes("\0") && add(`fuzz-${n}`, target, text)) n++;
  }
  add("crlf", target, source.replace(/\r?\n/g, "\r\n"));
  try {
    for (const dir of dirs) mkdirSync(join(root, dir), { recursive: true });
    for (const p of paths) {
      mkdirSync(dirname(join(root, p)), { recursive: true });
      writeFileSync(join(root, p), files[p]);
    }
    if (bytes) {
      writeFileSync(join(root, "data.parquet"), "");
      truncateSync(join(root, "data.parquet"), bytes);
    }
    for (let i = 0; i < (count ?? 0); i++) writeFileSync(join(root, `sample-${i}.txt`), "");
    for (const [name, [path, text]] of variants) {
      const label = `${id}-${name}`;
      writeFileSync(join(root, path), text);
      const flags = [...cli, ...args];
      const base = await oracle(root, flags);
      const row = await compare(root, label, flags, base);
      rows.push({ ...row, id, name, active: base.report.findings.some((f: any) => f.ruleId === id) });
      if (row.diff.length) {
        await Bun.write(join(results, label + ".input.json"), JSON.stringify({ id, path, text }));
        console.log(label, row.diff.join(","), row.missing, row.extra);
      }
      writeFileSync(join(root, path), files[path]);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
await Bun.write(join(results, "mutations.json"), JSON.stringify(rows, null, 2));
const failed = rows.filter((x) => x.diff.length).length;
console.log({ runs: rows.length, rules: new Set(rows.map((x) => x.id)).size, failed });
if (failed || !rows.length) process.exitCode = 1;
