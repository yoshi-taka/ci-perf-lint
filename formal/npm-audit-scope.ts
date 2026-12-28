/** Optional Bun + Z3/WASM check for the npm-audit-in-ci scope decision.
 * Model scope: Boolean per-document/per-command facts after YAML parsing.
 */
import assert from "node:assert/strict";
import { init, killThreads, type Bool as Z3Bool } from "z3-solver";
import {
  shouldFlagNpmAudit,
  type NpmAuditDecisionInput,
} from "../src/rules/shared/npm-audit-decision.ts";

const api = await init();
try {
  const context = new api.Context("npmAudit");
  const { Bool, Solver } = context;
  const And = context.And.bind(context),
    Or = context.Or.bind(context),
    Not = context.Not.bind(context);
  const solver = new Solver();
  solver.set("timeout", 10_000);

  async function check(formula: Z3Bool<"npmAudit">, expected: "sat" | "unsat") {
    solver.reset();
    solver.add(formula);
    const actual = await solver.check();
    assert.equal(
      actual,
      expected,
      `Expected ${expected}; got ${actual}${actual === "unknown" ? ` (${solver.reasonUnknown()})` : ""}: ${formula.sexpr()}`,
    );
  }

  const v = {
    isGithub: Bool.const("isGithub"),
    hasGithubPushOrPullRequest: Bool.const("hasGithubPushOrPullRequest"),
    workflowIsSecurityNamed: Bool.const("workflowIsSecurityNamed"),
    entryIsSecurityNamed: Bool.const("entryIsSecurityNamed"),
    hasAuditCommand: Bool.const("hasAuditCommand"),
  };

  const decision = And(
    v.hasAuditCommand,
    Not(v.entryIsSecurityNamed),
    Or(
      Not(v.isGithub),
      And(v.hasGithubPushOrPullRequest, Not(v.workflowIsSecurityNamed)),
    ),
  );

  await check(decision, "sat");

  // Every finding has an audit command and no entry-level security exemption.
  await check(And(decision, Not(v.hasAuditCommand)), "unsat");
  await check(And(decision, v.entryIsSecurityNamed), "unsat");

  // GitHub documents additionally require the trigger and not a security name.
  await check(And(decision, v.isGithub, Not(v.hasGithubPushOrPullRequest)), "unsat");
  await check(And(decision, v.isGithub, v.workflowIsSecurityNamed), "unsat");

  // Non-GitHub documents flag an audit command without a security name.
  await check(
    And(
      Not(v.isGithub),
      v.hasAuditCommand,
      Not(v.entryIsSecurityNamed),
      Not(decision),
    ),
    "unsat",
  );

  // Broken model 1: ignoring the GitHub trigger must be detectable.
  const ignoresTrigger = And(
    v.hasAuditCommand,
    Not(v.entryIsSecurityNamed),
    Or(Not(v.isGithub), Not(v.workflowIsSecurityNamed)),
  );
  await check(And(ignoresTrigger, v.isGithub, Not(v.hasGithubPushOrPullRequest)), "sat");

  // Broken model 2: applying the GitHub trigger requirement everywhere.
  const requiresTriggerEverywhere = And(
    v.hasAuditCommand,
    Not(v.entryIsSecurityNamed),
    v.hasGithubPushOrPullRequest,
    Not(v.workflowIsSecurityNamed),
  );
  await check(
    And(
      Not(requiresTriggerEverywhere),
      Not(v.isGithub),
      v.hasAuditCommand,
      Not(v.entryIsSecurityNamed),
      Not(v.hasGithubPushOrPullRequest),
    ),
    "sat",
  );

  // Differential check: all 32 Boolean inputs.
  let compared = 0;
  for (let bits = 0; bits < 32; bits += 1) {
    const input: NpmAuditDecisionInput = {
      isGithub: Boolean(bits & 1),
      hasGithubPushOrPullRequest: Boolean(bits & 2),
      workflowIsSecurityNamed: Boolean(bits & 4),
      entryIsSecurityNamed: Boolean(bits & 8),
      hasAuditCommand: Boolean(bits & 16),
    };
    const expected = shouldFlagNpmAudit(input);

    solver.reset();
    solver.add(v.isGithub.eq(input.isGithub));
    solver.add(v.hasGithubPushOrPullRequest.eq(input.hasGithubPushOrPullRequest));
    solver.add(v.workflowIsSecurityNamed.eq(input.workflowIsSecurityNamed));
    solver.add(v.entryIsSecurityNamed.eq(input.entryIsSecurityNamed));
    solver.add(v.hasAuditCommand.eq(input.hasAuditCommand));
    solver.add(decision.eq(expected));
    assert.equal(await solver.check(), "sat", `Z3 and TS disagree on ${JSON.stringify(input)}`);
    compared += 1;
  }

  console.log(
    `Z3 npm audit scope properties + 2 broken-model controls passed; TS matches all ${compared} inputs.`,
  );
} finally {
  await killThreads(api.em);
}
