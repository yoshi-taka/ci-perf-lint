import { expect, test } from "bun:test";
import { apply, generate } from "./mutants.ts";
import { classify } from "./run.ts";

test("comments, quoted operators, interpolations and type syntax stay intact", () => {
  const code = [
    "// if flag { true && false }",
    'let message = "日本 ${call("a != b", true)} && \\"false\\""',
    "let ch = '!' /* true /* false */ == */",
    "fn test_value(a: Vec<str>) -> bool {",
    "    while i < 10 { i += 1 }",
    "    !a.is_empty() && a.len() >= 2",
    "}",
  ].join("\r\n");
  const sites = generate("probe.blood", code);
  expect(sites.map((s) => [s.line, s.column, s.from, s.to])).toEqual([
    [6, 5, "!", ""],
    [6, 19, "&&", "||"],
    [6, 30, ">=", ">"],
  ]);
  expect(apply(code, sites[1])).toBe(code.replace("() &&", "() ||"));
  expect(() => apply("bad", sites[0])).toThrow("Stale");
});

test("guards keep literal arguments and each edit starts from the baseline", () => {
  const code = 'if job.contains("true") { return false }';
  const sites = generate("probe.blood", code);
  expect(sites.map((s) => apply(code, s))).toEqual([
    'if !job.contains("true") { return false }',
    'if job.contains("true") { return true }',
  ]);
});

const ok = {
  picked: 1,
  passed: 1,
  failed: 0,
  ok: true,
  refused: 0,
  skipped: 0,
  refusals: [],
  choices: [{ name: "rule", observation: { stop: "Complete", detail: "" } }],
};
test("rejects incomplete or mismatched baselines and compiler failures", () => {
  expect(classify(ok, 0).status).toBe("passed");
  expect(classify(ok, 0, ["another"]).status).toBe("error");
  expect(classify({ ...ok, picked: 0, choices: [] }, 0).status).toBe("error");
  expect(
    classify(
      { ...ok, refused: 1, refusals: [{ why: "[load] rejected syntax_error missing_timeout_minutes" }] },
      2,
    ).status,
  ).toBe("invalid");
  expect(classify({ ...ok, refused: 1, refusals: [{ why: "superseded" }] }, 2).status).toBe("error");
});
test("only test assertions and known bounds traps count as kills", () => {
  const failed = (detail: string, stop = "Failed") =>
    classify(
      { ...ok, passed: 0, failed: 1, ok: false, choices: [{ name: "rule", observation: { stop, detail } }] },
      1,
      ["rule"],
    );
  expect(failed("blood failure: assert failed in test").tests).toEqual(["rule"]);
  expect(failed("blood trap: bounds_check").traps).toEqual(["rule"]);
  expect(failed("runner crashed").status).toBe("error");
  expect(failed("", "TimedOut").status).toBe("timeout");
});
