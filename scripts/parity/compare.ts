import { isDeepStrictEqual as equal } from "node:util";
import { resolve, join } from "node:path";
import { mkdirSync } from "node:fs";

const [source, executable, output] = process.argv.slice(2);
if (!source || !executable || !output) throw Error("Expected: TS_ROOT BLOOD_BINARY RESULTS_DIR");
export const ts = resolve(source),
  binary = resolve(executable),
  results = resolve(output);
mkdirSync(results, { recursive: true });
for (const key of [
  "GH_TOKEN",
  "GITHUB_TOKEN",
  "GITHUB_ACTIONS",
  "CI_PERF_LINT_DUMP_STATE",
  "CI_PERF_LINT_TIMING",
])
  delete process.env[key];
const { runCli } = await import(join(ts, "src/main.ts"));
const only = new Set([
  "prefer-reftable-checkout-for-many-refs",
  "prefer-submodule-filter-propagation",
  "missing-blood-cache",
]);
export const cli = [".", "--format", "json", "--mode", "exploratory"];
export async function oracle(root: string, args = cli) {
  let stdout = "",
    stderr = "";
  const exit = await runCli(args, root, {
    log: (s: string) => (stdout += s + "\n"),
    error: (s: string) => (stderr += s + "\n"),
  });
  if (!stdout) throw Error(`TS ${root}: ${exit}: ${stderr.slice(0, 150)}`);
  return { report: JSON.parse(stdout), stderr, exit };
}

function evidence(s: string) {
  return s
    .replace(
      /(does not exclude |add ignore entries for )(`[^`\n]+`(?:, `[^`\n]+`)+)/g,
      (_, prefix, list) => prefix + list.split(", ").sort().join(", "),
    )
    .replace(
      /(likely non-runtime directories: )([a-z_]+(?:, [a-z_]+)+)/g,
      (_, prefix, list) => prefix + list.split(", ").sort().join(", "),
    );
}
function normalized(report: any) {
  const r = JSON.parse(JSON.stringify(report, (_, v) => (typeof v === "string" ? evidence(v) : v)));
  delete r.scannedAt;
  for (const [k, v] of Object.entries(r.measureCompleteness ?? {})) {
    if (Array.isArray(v)) r.measureCompleteness[k] = v.filter((i) => !only.has(i.ruleId ?? i));
  }
  if (r.measureCompleteness?.abstentions)
    r.measureCompleteness.abstentions = r.measureCompleteness.abstentions.map(JSON.stringify).sort();
  r.analysisWarnings = (r.analysisWarnings ?? [])
    .filter((w: any) => !(w.kind === "max-findings-hit" && only.has(w.message.split(" ")[1])))
    .map(JSON.stringify)
    .sort();
  const excluded = r.findings.filter((f: any) => only.has(f.ruleId));
  const shared = (f: any) => !only.has(f.ruleId);
  if (excluded.length) {
    for (const group of r.topAggregatedFindings) {
      group.firstIndex -= r.findings.slice(0, group.firstIndex).filter((f: any) => only.has(f.ruleId)).length;
    }
    for (const k of ["findings", "topFindings", "topAggregatedFindings", "propagationClusters"])
      if (r[k]) r[k] = r[k].filter(shared);
    for (const wf of r.workflows) wf.findings = wf.findings.filter(shared);
    r.fixFirst = r.fixFirst.filter((s: string) => !excluded.some((f: any) => f.suggestion === s));
    r.aiHandoff = r.aiHandoff.filter(
      (s: string) =>
        !excluded.some((f: any) => f.aiHandoff === s || s.includes(` repeated ${f.ruleId} findings`)),
    );
  }
  return r;
}
export async function compare(
  root: string,
  label: string,
  args = cli,
  a?: Awaited<ReturnType<typeof oracle>>,
) {
  const p = Bun.spawn([binary, ...args], { cwd: root, stdout: "pipe", stderr: "pipe", timeout: 60000 });
  const [x, stdout, stderr, exit] = await Promise.all([
    a ?? oracle(root, args),
    new Response(p.stdout).text(),
    new Response(p.stderr).text(),
    p.exited,
  ]);
  let report;
  try {
    report = JSON.parse(stdout);
  } catch {}
  const diff: string[] = [];
  const left = normalized(x.report);
  const right = report ? normalized(report) : null;
  if (!right || p.signalCode) diff.push("execution");
  if (x.exit !== exit) diff.push("exit");
  if (x.stderr !== stderr) diff.push("stderr");
  if (right) {
    for (const k of new Set([...Object.keys(left), ...Object.keys(right)])) {
      if (!equal(left[k], right[k])) diff.push(k);
    }
  }
  const ids = (r: any): string[] => r?.findings.map((f: any) => f.ruleId).sort() ?? [];
  const sub = (a: string[], b: string[]) =>
    a.filter((i) => {
      if (!b.includes(i)) return true;
      b.splice(b.indexOf(i), 1);
      return false;
    });
  const missing = sub(ids(left), ids(right)),
    extra = sub(ids(right), ids(left));
  const exclusive = report?.findings.filter((f: any) => only.has(f.ruleId)).map((f: any) => f.ruleId) ?? [];
  if (diff.length) {
    await Bun.write(
      join(results, label + ".json"),
      JSON.stringify(
        {
          root,
          args,
          diff,
          missing,
          extra,
          exclusive,
          ts: x,
          blood: { exit, stderr, report, signal: p.signalCode },
        },
        null,
        2,
      ),
    );
  }
  return {
    label,
    diff,
    missing,
    extra,
    exclusive,
    tsCount: left.findings.length,
    bloodCount: right?.findings.length,
  };
}
