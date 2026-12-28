/** Z3 model for the runner-provider classification used by
 * consider-faster-ci-provider.
 *
 * The model is a finite Boolean abstraction of the documented decision order:
 * vendor evidence (workflow path or action namespace) precedes `runs-on`, and
 * within `runs-on` provider identification precedes the self-hosted label,
 * standard GitHub labels, larger-runner estimates and unresolved holds.
 *
 * Each verdict is checked against a separately written specification, and a
 * deliberately broken variant must be detected, so a passing run is not
 * vacuous. Analyzer tests connect the model to the YAML parser and the real
 * rule module; this file alone is not a proof about arbitrary YAML.
 *
 * Run from a temporary directory with `z3-solver` installed:
 *   bun add z3-solver
 *   bun /path/to/formal/runner-provider-rule.ts
 */
import assert from "node:assert/strict";
import { init, killThreads } from "z3-solver";

const api = await init();
try {
  // oxlint-disable typescript/unbound-method -- z3 context methods are pure
  const ctx = new api.Context("runner_provider_rule");
  const { Bool, And, Or, Not, Solver, Implies } = ctx;
  type Expr = ReturnType<typeof Bool.const>;

  async function check(name: string, formula: Expr, expected: "sat" | "unsat") {
    const solver = new Solver();
    solver.set("timeout", 10_000);
    solver.add(formula);
    const actual = await solver.check();
    assert.equal(actual, expected, `${name}: expected ${expected}, got ${actual}`);
  }

  async function equivalent(
    name: string,
    implementation: Expr,
    specification: Expr,
    broken: Expr,
    constraints?: Expr,
  ) {
    const constrained = (expr: Expr) => (constraints ? And(constraints, expr) : expr);
    await check(`${name}: equivalence`, constrained(implementation.neq(specification)), "unsat");
    await check(`${name}: broken detected`, constrained(broken.neq(specification)), "sat");
  }

  /* Independently observed facts about one job. */
  const workflowVendor = Bool.const("workflow_vendor");
  const actionVendor = Bool.const("action_vendor");
  const vendorIsCircleCi = Bool.const("vendor_is_circleci");
  const labelProvider = Bool.const("label_provider");
  const selfHosted = Bool.const("self_hosted");
  const allStandard = Bool.const("all_standard");
  const larger = Bool.const("larger");
  const unresolved = Bool.const("unresolved");
  const fixedLarger = Bool.const("fixed_larger");

  const vendor = Or(workflowVendor, actionVendor, labelProvider);
  /* Realizable inputs: a provider label implies a vendor was found. */
  const realizable = Implies(labelProvider, vendor);
  /* Larger and standard labels are disjoint by construction. */
  const labelFacts = And(realizable, Implies(larger, Not(allStandard)));

  /* Specification, written from the documented rules rather than the code:
     - a non-CircleCI vendor excludes the job, CircleCI is always a target;
     - self-hosted and standard GitHub runners are excluded;
     - larger runners are targets;
     - unresolved labels are targets only when the fixed part estimates a
       larger runner, otherwise they are held;
     - every remaining label is a target as a possible larger runner. */
  const specTarget = Or(
    And(vendor, vendorIsCircleCi),
    And(Not(vendor), Not(selfHosted), Not(allStandard), larger),
    And(
      Not(vendor),
      Not(selfHosted),
      Not(allStandard),
      Not(larger),
      unresolved,
      fixedLarger,
    ),
    And(Not(vendor), Not(selfHosted), Not(allStandard), Not(larger), Not(unresolved)),
  );
  const specExcluded = Or(
    And(vendor, Not(vendorIsCircleCi)),
    And(Not(vendor), selfHosted),
    And(Not(vendor), Not(selfHosted), allStandard),
  );
  const specHeld = And(
    Not(vendor),
    Not(selfHosted),
    Not(allStandard),
    Not(larger),
    unresolved,
    Not(fixedLarger),
  );

  /* Transcribed implementation: githubFindings' vendor pre-check plus
     classifyRunnerLabels, where provider identification wins over
     self-hosted. */
  const providerFirst = Or(labelProvider, Not(selfHosted));
  const implTarget = Or(
    And(vendor, vendorIsCircleCi),
    And(Not(vendor), providerFirst, Not(allStandard), larger),
    And(Not(vendor), providerFirst, Not(allStandard), Not(larger), unresolved, fixedLarger),
    And(Not(vendor), providerFirst, Not(allStandard), Not(larger), Not(unresolved)),
  );
  const implExcluded = Or(
    And(vendor, Not(vendorIsCircleCi)),
    And(Not(vendor), Not(labelProvider), selfHosted),
    And(Not(vendor), Not(labelProvider), Not(selfHosted), allStandard),
  );
  const implHeld = And(
    Not(vendor),
    Not(labelProvider),
    Not(selfHosted),
    Not(allStandard),
    Not(larger),
    unresolved,
    Not(fixedLarger),
  );

  /* Broken variants written on purpose:
     - excluded forgets the self-hosted exclusion;
     - target forgets the larger-runner case;
     - held ignores whether the fixed part estimates a larger runner. */
  const brokenExcluded = Or(selfHosted, And(Not(selfHosted), allStandard));
  const brokenTarget = Or(
    And(vendor, vendorIsCircleCi),
    And(Not(vendor), providerFirst, Not(allStandard), Not(larger), unresolved, fixedLarger),
    And(Not(vendor), providerFirst, Not(allStandard), Not(larger), Not(unresolved)),
  );
  const brokenHeld = And(
    Not(vendor),
    Not(labelProvider),
    Not(selfHosted),
    Not(allStandard),
    Not(larger),
    unresolved,
  );

  await equivalent("excluded", implExcluded, specExcluded, brokenExcluded, labelFacts);
  await equivalent("target", implTarget, specTarget, brokenTarget, labelFacts);
  await equivalent("held", implHeld, specHeld, brokenHeld, labelFacts);

  /* Verdicts are mutually exclusive and exhaustive. */
  await check("target and excluded disjoint", And(implTarget, implExcluded), "unsat");
  await check("target and held disjoint", And(implTarget, implHeld), "unsat");
  await check("excluded and held disjoint", And(implExcluded, implHeld), "unsat");
  await check("at least one verdict", Not(Or(implTarget, implExcluded, implHeld)), "unsat");

  /* Decision-order properties. */
  await check(
    "non-CircleCI vendor is never a target",
    And(vendor, Not(vendorIsCircleCi), implTarget),
    "unsat",
  );
  await check(
    "CircleCI is always a target",
    And(vendor, vendorIsCircleCi, Not(implTarget)),
    "unsat",
  );
  await check(
    "provider label wins over self-hosted",
    Or(
      And(labelProvider, selfHosted, Not(vendorIsCircleCi), Not(implExcluded)),
      And(labelProvider, selfHosted, vendorIsCircleCi, Not(implTarget)),
    ),
    "unsat",
  );
  /* The self-hosted-first variant would wrongly exclude a CircleCI vendor
     runner that is registered as self-hosted. */
  await check(
    "self-hosted-first variant is distinguishable",
    And(vendor, vendorIsCircleCi, selfHosted, brokenExcluded, Not(specExcluded)),
    "sat",
  );

  /* Non-vacuity: each verdict is reachable. */
  await check("target reachable", implTarget, "sat");
  await check("excluded reachable", implExcluded, "sat");
  await check("held reachable", implHeld, "sat");
} finally {
  await killThreads(api.em);
}
console.log("Runner-provider Z3 model checked.");
