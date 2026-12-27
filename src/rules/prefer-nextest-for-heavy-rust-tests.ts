import type { RuleContext } from "../rule-engine.ts";
import type { Diagnostic, RuleMeta } from "../types.ts";
import type { WorkflowDocument, WorkflowJob, WorkflowStep } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { jobHasMatrix } from "./shared/workflow-jobs.ts";
import { shellInvocations } from "./shared/shell-invocations.ts";
import { collectStepMakefileRecipeGroups } from "./shared/makefile-recipes.ts";
import { createRustTestProjectReader, stepUsesNextest } from "./shared/rust-test-project.ts";
import { cargoCommandWords } from "./shared/cargo-command.ts";
import type { RepositorySignals } from "../repository-signals/types.ts";

const meta = {
  id: "prefer-nextest-for-heavy-rust-tests",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/prefer-nextest-for-heavy-rust-tests.md",
} satisfies RuleMeta;

interface CargoTestInvocation {
  args: string[];
  testArgs: string[];
}

function cargoTestInvocationsFromText(text: string): CargoTestInvocation[] {
  return shellInvocations(text).flatMap((invocation) => {
    const words = cargoCommandWords(invocation);
    if (words?.[0] !== "test") {
      return [];
    }
    const end = words.indexOf("--", 1);
    const args = words.slice(1, end < 0 ? undefined : end);
    const testArgs = end < 0 ? [] : words.slice(end + 1);
    const filtered = args.some((arg) => ["--doc", "--help", "-h", "--no-run"].includes(arg));
    return filtered ? [] : [{ args, testArgs }];
  });
}

function cargoTestInvocations(step: WorkflowStep): CargoTestInvocation[] {
  return cargoTestInvocationsFromText(step.run ?? "");
}

function recipeChangesDirectory(recipe: string): boolean {
  return shellInvocations(recipe).some(([tool]) =>
    ["cd", "pushd", "popd", "source", ".", "eval"].includes(tool ?? ""),
  );
}

function cargoTestCommandLooksHeavy(args: string[]): boolean {
  return args.some((arg) =>
    ["--workspace", "--all", "--all-features", "--tests", "--benches"].includes(arg),
  );
}

function cargoTestCommandLooksPackageScoped(args: string[]): boolean {
  return args.some(
    (arg, index) =>
      /^(?:--package|--manifest-path)=.+/.test(arg) ||
      (["-p", "--package", "--manifest-path"].includes(arg) && Boolean(args[index + 1])),
  );
}

/** Cargo test options that consume the following word. */
const cargoTestValueOptions = new Set([
  "--features",
  "-F",
  "--target",
  "--package",
  "-p",
  "--manifest-path",
  "--profile",
  "--bin",
  "--test",
  "--example",
  "--bench",
  "--exclude",
  "-j",
  "--jobs",
  "--color",
  "--config",
  "-Z",
  "--target-dir",
  "--message-format",
]);

/** Positional arguments before `--` are Cargo's TESTNAME filter, not flags. */
function cargoTestPositionalArguments(args: string[]): string[] {
  const positional: string[] = [];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]!;
    if (arg.startsWith("-")) {
      if (cargoTestValueOptions.has(arg)) {
        index++;
      }
      continue;
    }
    positional.push(arg);
  }
  return positional;
}

/** A single target plus a test-name filter runs a narrow subset, not a suite. */
function cargoTestCommandLooksFocused(args: string[], testArgs: string[]): boolean {
  const targetScoped = args.some(
    (arg, index) =>
      ["--lib", "--bins"].includes(arg) ||
      /^--(?:bin|test)=.+/.test(arg) ||
      (["--bin", "--test"].includes(arg) && Boolean(args[index + 1])),
  );
  return (
    targetScoped &&
    (cargoTestPositionalArguments(args).length > 0 || testArgs.some((arg) => !arg.startsWith("-")))
  );
}

function jobHasServices(job: WorkflowJob): boolean {
  const services = job.raw.services;
  return Boolean(services && typeof services === "object" && !Array.isArray(services));
}

function jobNameLooksIntegrationHeavy(job: WorkflowJob): boolean {
  return /\b(?:integration|e2e|end-to-end|slow|full)\b/i.test(job.id);
}

function jobLooksHeavyRustTest(
  job: WorkflowJob,
  args: string[],
  testArgs: string[],
  rust: RepositorySignals["rust"],
): boolean {
  const workspaceMemberCount = rust.workspaceMemberCount ?? 0;
  const focused = cargoTestCommandLooksFocused(args, testArgs);

  return (
    cargoTestCommandLooksHeavy(args) ||
    jobHasServices(job) ||
    jobNameLooksIntegrationHeavy(job) ||
    (!focused &&
      (jobHasMatrix(job) ||
        (rust.hasWorkspace &&
          workspaceMemberCount !== 1 &&
          !cargoTestCommandLooksPackageScoped(args))))
  );
}

export const preferNextestForHeavyRustTestsRule = {
  meta,
  async check(workflow: WorkflowDocument, context: RuleContext) {
    if (!context.scanContext) {
      return [];
    }
    if (
      !workflow.jobs.some((job) =>
        job.steps.some(
          (step) =>
            cargoTestInvocations(step).length > 0 || /\b(?:make|gmake)\b/.test(step.run ?? ""),
        ),
      )
    ) {
      return [];
    }

    const findings: Diagnostic[] = [];
    const readProject = createRustTestProjectReader(context.scanContext);
    for (const job of workflow.jobs) {
      if (job.usesReusableWorkflow || job.steps.some((step) => stepUsesNextest(step))) {
        continue;
      }

      let candidate: { step: WorkflowStep; directory: string; viaMakefile: boolean } | undefined;
      for (const step of job.steps) {
        const invocations: {
          invocation: CargoTestInvocation;
          projectStep: WorkflowStep;
          viaMakefile: boolean;
        }[] = cargoTestInvocations(step).map((invocation) => ({
          invocation,
          projectStep: step,
          viaMakefile: false,
        }));
        if (/\b(?:make|gmake)\b/.test(step.run ?? "")) {
          const groups = await collectStepMakefileRecipeGroups(
            workflow,
            job,
            step,
            context.scanContext,
          );
          for (const group of groups) {
            if (group.directory === undefined || group.recipes.some(recipeChangesDirectory)) {
              continue;
            }
            const projectStep = { ...step, workingDirectory: group.directory };
            for (const recipe of group.recipes) {
              for (const invocation of cargoTestInvocationsFromText(recipe)) {
                invocations.push({ invocation, projectStep, viaMakefile: true });
              }
            }
          }
        }
        for (const { invocation, projectStep, viaMakefile } of invocations) {
          const { args, testArgs } = invocation;
          const project = await readProject(workflow, job, projectStep, args);
          if (
            project &&
            !project.signals.usesNextest &&
            jobLooksHeavyRustTest(job, args, testArgs, project.signals)
          ) {
            candidate = { step, directory: project.directory, viaMakefile };
            break;
          }
        }
        if (candidate) {
          break;
        }
      }
      if (!candidate) {
        continue;
      }
      const cargoTestStep = candidate.step;
      const via = candidate.viaMakefile ? " through a Makefile recipe" : "";
      findings.push(
        buildDiagnostic(workflow, meta, cargoTestStep.runNode ?? cargoTestStep.node, {
          message: `Job "${job.id}" runs a heavy-looking Rust test path${via} in project "${candidate.directory}" with cargo test instead of cargo-nextest.`,
          why: "cargo-nextest can reduce Rust test wall-clock time on larger workspaces and multi-binary test suites by running tests with a CI-oriented execution model. It does not replace doctests, so doctest coverage may need a separate cargo test --doc step.",
          suggestion:
            "Trial cargo-nextest for this Rust test path, for example by installing cargo-nextest and replacing the heavy cargo test command with cargo nextest run while keeping cargo test --doc if doctests matter.",
          measurementHint:
            "Compare cargo test versus cargo nextest run wall-clock time on the same runner, target set, and feature set before changing the default CI path.",
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}", project "${candidate.directory}". Confirm whether this Rust test path is slow enough to justify nextest, preserve intentional cargo test usage, trial cargo nextest run with equivalent feature/workspace flags, and keep a separate cargo test --doc step if doctests are required. Do not change root/sibling configuration to clear this warning.`,
          score: 43,
        }),
      );
    }
    return findings;
  },
};
