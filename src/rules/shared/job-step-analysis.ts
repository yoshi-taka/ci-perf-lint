import type { WorkflowJob } from "../../workflow.ts";
import { collectGoBuildCommands } from "./go-build-commands.ts";
import { collectGoTestCommands } from "./go-test-commands.ts";
import { shellInvocations } from "./shell-invocations.ts";

function stepRunsGoVet(run: string): boolean {
  return shellInvocations(run, false).some(([tool, action]) => tool === "go" && action === "vet");
}

function stepRunsBroadGoBuild(run: string): boolean {
  return collectGoBuildCommands(run).some(
    (command) => !command.race && command.targets.includes("./..."),
  );
}

function stepRunsGoTestWithoutVetOff(run: string): boolean {
  return collectGoTestCommands(run).some((command) => command.flags.get("-vet") !== "off");
}

function stepRunsBroadRaceGoTest(run: string): boolean {
  return collectGoTestCommands(run).some(
    (command) => command.flags.get("-race") === "true" && command.targets.includes("./..."),
  );
}

function stepRunsBroadSerialGoTest(run: string): boolean {
  return collectGoTestCommands(run).some(
    (command) => command.flags.get("-p") === "1" && command.targets.includes("./..."),
  );
}

function goBuildOccurrenceCountInRun(run: string): number {
  return collectGoBuildCommands(run).length;
}

interface JobStepAnalysis {
  readonly stepCount: number;
  readonly goVetStepIndex: number;
  readonly firstGoTestAfterVetIndex: number;
  readonly broadGoBuildStepIndex: number;
  readonly firstRaceGoTestAfterBuildIndex: number;
  readonly hasBroadSerialGoTest: boolean;
  readonly broadSerialGoTestStepIndex: number;
  readonly goBuildOccurrenceTotal: number;
  readonly isGoVetStep: readonly boolean[];
  readonly isGoTestStep: readonly boolean[];
  readonly isGoBuildStep: readonly boolean[];
}

const analysisCache = new WeakMap<WorkflowJob, JobStepAnalysis>();

export function getJobStepAnalysis(job: WorkflowJob): JobStepAnalysis {
  const cached = analysisCache.get(job);
  if (cached) {
    return cached;
  }
  const analysis = buildJobStepAnalysis(job);
  analysisCache.set(job, analysis);
  return analysis;
}

function buildJobStepAnalysis(job: WorkflowJob): JobStepAnalysis {
  const steps = job.steps;
  const count = steps.length;

  const isGoVetStep = new Array<boolean>(count);
  const isGoTestStep = new Array<boolean>(count);
  const isGoBuildStep = new Array<boolean>(count);

  let goVetStepIndex = -1;
  let firstGoTestAfterVetIndex = -1;
  let broadGoBuildStepIndex = -1;
  let firstRaceGoTestAfterBuildIndex = -1;
  let hasBroadSerialGoTest = false;
  let broadSerialGoTestStepIndex = -1;
  let goBuildOccurrenceTotal = 0;

  for (let i = 0; i < count; i++) {
    const step = steps[i]!;
    const run = step.run ?? "";

    const vet = stepRunsGoVet(run);
    isGoVetStep[i] = vet;
    if (vet && goVetStepIndex === -1) {
      goVetStepIndex = i;
    }

    const test = collectGoTestCommands(run).length > 0;
    isGoTestStep[i] = test;

    const build = collectGoBuildCommands(run).length > 0;
    isGoBuildStep[i] = build;

    goBuildOccurrenceTotal += goBuildOccurrenceCountInRun(run);

    if (build && stepRunsBroadGoBuild(run) && broadGoBuildStepIndex === -1) {
      broadGoBuildStepIndex = i;
    }
  }

  if (goVetStepIndex !== -1) {
    for (let i = goVetStepIndex + 1; i < count; i++) {
      if (stepRunsGoTestWithoutVetOff(steps[i]!.run ?? "")) {
        firstGoTestAfterVetIndex = i;
        break;
      }
    }
  }

  if (broadGoBuildStepIndex !== -1) {
    for (let i = broadGoBuildStepIndex + 1; i < count; i++) {
      if (stepRunsBroadRaceGoTest(steps[i]!.run ?? "")) {
        firstRaceGoTestAfterBuildIndex = i;
        break;
      }
    }
  }

  for (let i = 0; i < count; i++) {
    if (stepRunsBroadSerialGoTest(steps[i]!.run ?? "")) {
      hasBroadSerialGoTest = true;
      broadSerialGoTestStepIndex = i;
      break;
    }
  }

  return {
    stepCount: count,
    goVetStepIndex,
    firstGoTestAfterVetIndex,
    broadGoBuildStepIndex,
    firstRaceGoTestAfterBuildIndex,
    hasBroadSerialGoTest,
    broadSerialGoTestStepIndex,
    goBuildOccurrenceTotal,
    isGoVetStep,
    isGoTestStep,
    isGoBuildStep,
  };
}
