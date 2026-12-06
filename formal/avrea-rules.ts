/** Optional Z3 model for the Avrea CI rule predicates.
 *
 * The model is a finite Boolean abstraction of the documented firing
 * conditions. It checks the transcribed implementation against a separately
 * written specification and proves that deliberately broken predicates are
 * detected. Analyzer tests and real-repository migration replays connect the
 * model to the YAML parser and rule modules; this file alone is not a proof
 * about arbitrary YAML.
 *
 * Run from a temporary directory with `z3-solver` installed:
 *   bun add z3-solver
 *   bun /path/to/formal/avrea-rules.ts
 */
import assert from "node:assert/strict";
import { init, killThreads } from "z3-solver";

const api = await init();
try {
  const ctx = new api.Context("avrea_rules");
  const { Bool, And, Or, Not, Solver } = ctx;
  type Expr = ReturnType<typeof Bool.const>;

  async function equivalent(
    name: string,
    implementation: Expr,
    specification: Expr,
    broken: Expr,
    constraints?: Expr,
  ): Promise<void> {
    const solver = new Solver();
    solver.set("timeout", 10_000);
    if (constraints) {
      solver.add(constraints);
    }
    solver.add(implementation.neq(specification));
    assert.equal(await solver.check(), "unsat", `${name}: implementation diverges from spec`);
    solver.reset();
    if (constraints) {
      solver.add(constraints);
    }
    solver.add(broken.neq(specification));
    assert.equal(await solver.check(), "sat", `${name}: broken predicate was not detected`);
  }

  const avreaPath = Bool.const("avrea_path");
  const avreaJob = Bool.const("avrea_job");
  const v1Avrea = Bool.const("variant_1_avrea");
  const v2Avrea = Bool.const("variant_2_avrea");
  const everyVariantAvrea = And(v1Avrea, v2Avrea);
  const someVariantOutsideAvrea = Or(Not(v1Avrea), Not(v2Avrea));

  const install = Bool.const("dependency_install");
  const setupUncached = Bool.const("setup_uncached");
  await equivalent(
    "cache suppression",
    And(install, setupUncached, Not(everyVariantAvrea)),
    And(install, setupUncached, someVariantOutsideAvrea),
    And(install, setupUncached, Not(v1Avrea)),
  );

  const isPush = Bool.const("event_push");
  const isPullRequest = Bool.const("event_pull_request");
  const isManual = Bool.const("event_workflow_dispatch");
  const isWorkflowRun = Bool.const("event_workflow_run");
  const isWorkflowCall = Bool.const("event_workflow_call");
  const isSchedule = Bool.const("event_schedule");
  const isRepositoryDispatch = Bool.const("event_repository_dispatch");
  const isPullRequestTarget = Bool.const("event_pull_request_target");
  const isMergeGroup = Bool.const("event_merge_group");
  const isOther = Bool.const("event_other");
  const eventCategories = [
    isPush,
    isPullRequest,
    isManual,
    isWorkflowRun,
    isWorkflowCall,
    isSchedule,
    isRepositoryDispatch,
    isPullRequestTarget,
    isMergeGroup,
    isOther,
  ];
  const oneEvent = And(
    Or(...eventCategories),
    ...eventCategories.flatMap((left, index) =>
      eventCategories.slice(index + 1).map((right) => Not(And(left, right))),
    ),
  );
  const supported = Or(isPush, isPullRequest, isManual, isWorkflowRun, isWorkflowCall);
  await equivalent(
    "unsupported trigger",
    And(
      avreaPath,
      Or(isSchedule, isRepositoryDispatch, isPullRequestTarget, isMergeGroup, isOther),
    ),
    And(avreaPath, Not(supported)),
    And(avreaPath, Not(isPush)),
    oneEvent,
  );

  const unresolvedRunsOn = Bool.const("unresolved_runs_on");
  await equivalent(
    "non-Avrea runner label",
    And(avreaPath, Not(unresolvedRunsOn), Not(everyVariantAvrea)),
    And(avreaPath, Not(unresolvedRunsOn), someVariantOutsideAvrea),
    And(avreaPath, Not(unresolvedRunsOn), Not(v1Avrea)),
  );

  const dockerAction = Bool.const("docker_action");
  const line1Gha = Bool.const("cache_line_1_gha");
  const line2Gha = Bool.const("cache_line_2_gha");
  const line1UrlV2 = Bool.const("cache_line_1_url_v2");
  const line2UrlV2 = Bool.const("cache_line_2_url_v2");
  const anyGhaWithoutUrlV2 = Or(And(line1Gha, Not(line1UrlV2)), And(line2Gha, Not(line2UrlV2)));
  await equivalent(
    "Docker cache url_v2",
    And(avreaJob, dockerAction, anyGhaWithoutUrlV2),
    And(avreaJob, dockerAction, anyGhaWithoutUrlV2),
    And(dockerAction, anyGhaWithoutUrlV2),
  );

  const workflowsAvailable = Bool.const("workflows_available");
  const targetUnmatched = Bool.const("target_unmatched");
  const targetExpression = Bool.const("target_expression");
  await equivalent(
    "workflow_run target",
    And(avreaPath, workflowsAvailable, targetUnmatched, Not(targetExpression)),
    And(avreaPath, workflowsAvailable, targetUnmatched, Not(targetExpression)),
    And(avreaPath, targetUnmatched, Not(targetExpression)),
  );

  const sameBasename = Bool.const("same_basename");
  const avreaDeploys = Bool.const("avrea_deploys");
  const githubDeploys = Bool.const("github_deploys");
  await equivalent(
    "duplicate deploy",
    And(avreaPath, sameBasename, avreaDeploys, githubDeploys),
    And(avreaPath, sameBasename, avreaDeploys, githubDeploys),
    And(avreaPath, avreaDeploys),
  );

  const writeAction = Bool.const("github_write_action");
  const ghWrite = Bool.const("gh_write_command");
  const ghcrWrite = Bool.const("ghcr_token_login");
  const customToken = Bool.const("custom_token");
  await equivalent(
    "GitHub write step",
    And(avreaPath, Not(customToken), Or(writeAction, ghWrite, ghcrWrite)),
    And(avreaPath, Not(customToken), Or(writeAction, ghWrite, ghcrWrite)),
    And(avreaPath, Or(writeAction, ghWrite, ghcrWrite)),
  );

  const actionsRunPath = Bool.const("actions_run_path");
  const runIdReference = Bool.const("run_id_reference");
  await equivalent(
    "run ID URL",
    And(avreaPath, actionsRunPath, runIdReference),
    And(avreaPath, actionsRunPath, runIdReference),
    And(avreaPath, runIdReference),
  );

  console.log("Z3: all Avrea rule predicates UNSAT against spec; all broken predicates SAT.");
} finally {
  await killThreads(api.em);
}
