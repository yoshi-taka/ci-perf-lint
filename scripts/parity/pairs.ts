import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  realpathSync,
  truncateSync,
  readdirSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { compare, oracle, cli, results, ts } from "./compare";

const cases = JSON.parse(await Bun.file(join(import.meta.dir, "pairs.json")).text());
const ids = new Set(
  readdirSync(join(ts, "docs/rules"))
    .filter((f) => f.endsWith(".md"))
    .map((f) => f.slice(0, -3)),
);
for (const id of [
  "README",
  "missing-blood-cache",
  "prefer-reftable-checkout-for-many-refs",
  "prefer-submodule-filter-propagation",
  "prefer-inner-loop-checks",
  "npm-ci-over-npm-install",
])
  ids.delete(id);
ids.add("prefer-npm-ci");
const rows = [];
const { parseDocument } = await import(import.meta.resolve("yaml", join(ts, "src/main.ts")));
const { parseSync } = await import(import.meta.resolve("oxc-parser", join(ts, "src/main.ts")));
function invalidSyntax(path: string, text: string) {
  if (/\.ya?ml$/.test(path)) return parseDocument(text, { uniqueKeys: true }).errors.length > 0;
  if (/\.[mc]?[jt]sx?$/.test(path)) return parseSync(path, text).errors.length > 0;
  try {
    if (path.endsWith(".json")) JSON.parse(text);
    if (path.endsWith(".toml")) Bun.TOML.parse(text);
    return false;
  } catch {
    return true;
  }
}
const seen = new Set<string>();
for (const test of cases) {
  const { id, files, change, args, dirs = [] } = test;
  if (seen.has(id) || !ids.has(id) || !/^[\w-]+$/.test(id)) throw Error(id);
  seen.add(id);
  if (process.env.RULE && !id.includes(process.env.RULE)) continue;
  const root = realpathSync(mkdtempSync(join(results, "case-")));
  const local = (p: string) => {
    if (!p || p.startsWith("/") || p.split(/[/\\]/).includes("..")) throw Error(p);
    return join(root, p);
  };
  try {
    for (const dir of dirs) mkdirSync(local(dir), { recursive: true });
    for (const [p, text] of Object.entries(files)) {
      mkdirSync(dirname(local(p)), { recursive: true });
      writeFileSync(local(p), String(text));
    }
    if (test.bytes) {
      writeFileSync(local("data.parquet"), "");
      truncateSync(local("data.parquet"), test.bytes);
    }
    for (let i = 0; i < (test.count ?? 0); i++) writeFileSync(local(`sample-${i}.txt`), "");
    for (const state of ["on", "strict", "workflow-only", "repository-only", "off"]) {
      const texts = { ...files };
      if (state === "off") {
        if (test.bytes) truncateSync(local("data.parquet"), test.bytes - 1);
        else if (test.count) rmSync(local("sample-0.txt"));
        else {
          const { path, from, to } = change;
          if (!files[path].includes(from) || from === to) throw Error(id);
          texts[path] = files[path].replaceAll(from, () => to);
          writeFileSync(local(path), texts[path]);
        }
      }
      const syntax = Object.keys(texts).filter((p) => invalidSyntax(p, texts[p]));
      const flags = [...cli, ...args];
      if (state === "strict") flags[flags.indexOf("exploratory")] = "strict";
      if (state.endsWith("-only")) {
        const scope = flags.findIndex((arg) => ["--workflow-only", "--repository-only"].includes(arg));
        if (scope !== -1) flags.splice(scope, 1);
        flags.push("--" + state);
      }
      const base = await oracle(root, flags);
      const active = base.report.findings.some((f: any) => f.ruleId === id);
      const row = await compare(root, id + "-" + state, flags, base);
      const invalid =
        (state === "on" && !active) || (state === "off" && active) || !!syntax.length || base.exit > 1;
      if (invalid || row.diff.length)
        console.log(id, state, invalid, syntax, row.diff.join(","), row.missing, row.extra);
      rows.push({ ...row, id, state, invalid, syntax, active });
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
await Bun.write(join(results, "pairs-summary.json"), JSON.stringify(rows, null, 2));
const failed = rows.filter((x) => x.invalid || x.diff.length).length;
console.log({ runs: rows.length, failed });
if (failed || !rows.length || seen.size !== 358 || ids.size !== seen.size) process.exitCode = 1;
