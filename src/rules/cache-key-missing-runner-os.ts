import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import {
  getScalarValue,
  type WorkflowDocument,
  type WorkflowJob,
  type WorkflowStep,
} from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { runsOnForms } from "./shared/runs-on-forms.ts";
import {
  isManualCacheStep,
  jobAllowsActionsCacheRestore,
  jobAllowsActionsCacheSave,
} from "./shared/workflow-caches.ts";
import { jobIsStaticallyDisabled, stepIsStaticallyDisabled } from "./shared/workflow-jobs.ts";
import { shouldFlagCacheKey, type OutputKeyResolution } from "./shared/cache-key-decision.ts";

const meta = {
  id: "cache-key-missing-runner-os",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/cache-key-missing-runner-os.md",
} satisfies RuleMeta;

type RunnerOs = "ubuntu" | "windows" | "macos";

const osLabelPattern = /(?:^|[-_])(ubuntu|macos|windows)(?:[-_]|$)/i;
const matrixReferencePattern = /\bmatrix\.([A-Za-z_][\w-]*)/g;
const osAxisNamePattern = /(?:^|[-_])(?:os|platform|image|runner|target|triple)(?:$|[-_])/i;
const runnerOsTypoPattern = /\brunner\.OS\b/;
const runnerOsPattern = /\brunner\.os\b/;
const jobIndexPattern = /\bstrategy\.job-index\b/;
const stepOutputPattern = /\bsteps\.([A-Za-z_][\w-]*)\.outputs\.([A-Za-z_][\w-]*)/g;
const hasStepOutputReference = /\bsteps\.[A-Za-z_][\w-]*\.outputs\./;

function osFromLabels(labels: readonly string[]): RunnerOs | undefined {
  for (const label of labels) {
    const match = osLabelPattern.exec(label);
    if (match) {
      return match[1]!.toLowerCase() as RunnerOs;
    }
  }
  return undefined;
}

function jobOsVariants(job: WorkflowJob): Set<RunnerOs> {
  const variants = new Set<RunnerOs>();
  for (const form of runsOnForms(job)) {
    const os = osFromLabels(form.labels);
    if (os) {
      variants.add(os);
    }
  }
  return variants;
}

function matrixAxesInText(text: string | undefined): Set<string> {
  if (!text) {
    return new Set();
  }
  return new Set([...text.matchAll(matrixReferencePattern)].map((match) => match[1]!));
}

function runsOnAxes(job: WorkflowJob): Set<string> {
  return matrixAxesInText(JSON.stringify(job.raw["runs-on"] ?? ""));
}

function conditionMayPinOs(
  text: string | undefined,
  axesThatSelectRunner: ReadonlySet<string>,
): boolean {
  if (!text) {
    return false;
  }
  if (runnerOsPattern.test(text)) {
    return true;
  }
  for (const axis of matrixAxesInText(text)) {
    if (axis === "os" || axesThatSelectRunner.has(axis)) {
      return true;
    }
  }
  return false;
}

function cacheKey(step: WorkflowStep): string | undefined {
  const key = step.with?.key;
  return typeof key === "string" ? key : undefined;
}

function cachePaths(step: WorkflowStep): string {
  const value = step.with?.path;
  if (typeof value === "string") {
    return value.replaceAll("\n", ", ");
  }
  if (Array.isArray(value)) {
    return value.filter((entry): entry is string => typeof entry === "string").join(", ");
  }
  return "a dependency cache";
}

function hasCrossOsArchive(step: WorkflowStep): boolean {
  return Object.entries(step.with ?? {}).some(
    ([name, value]) =>
      name.toLowerCase() === "enablecrossosarchive" && (value === true || value === "true"),
  );
}

interface KeyFacts {
  osDiscriminating: boolean;
  runnerOsTypo: boolean;
}

function keyFacts(key: string, axesThatSelectRunner: ReadonlySet<string>): KeyFacts {
  const referencedAxes = matrixAxesInText(key);
  const referencesRunnerAxis = [...referencedAxes].some(
    (axis) => axesThatSelectRunner.has(axis) || osAxisNamePattern.test(axis),
  );
  return {
    osDiscriminating:
      runnerOsPattern.test(key) ||
      jobIndexPattern.test(key) ||
      referencedAxes.has("os") ||
      referencesRunnerAxis,
    runnerOsTypo: runnerOsTypoPattern.test(key),
  };
}

function stepId(step: WorkflowStep): string | undefined {
  const id = getScalarValue(step.node, "id");
  return typeof id === "string" ? id : undefined;
}

/**
 * A save step often reuses `steps.<id>.outputs.cache-primary-key` from a
 * restore step. Resolve that indirection so an OS-aware restore key is not
 * reported again, and abstain when the producing key is not visible.
 */
function resolveStepOutputKey(
  key: string,
  visibleKeys: ReadonlyMap<string, string>,
  axesThatSelectRunner: ReadonlySet<string>,
  visited: ReadonlySet<string>,
): OutputKeyResolution {
  const referencedIds = [...key.matchAll(stepOutputPattern)].map((match) => match[1]!);
  if (referencedIds.length === 0) {
    return "unknown";
  }

  let sawMissingOs = false;
  for (const id of referencedIds) {
    if (visited.has(id)) {
      return "unknown";
    }
    const producerKey = visibleKeys.get(id);
    if (!producerKey) {
      return "unknown";
    }

    const facts = keyFacts(producerKey, axesThatSelectRunner);
    if (facts.osDiscriminating) {
      continue;
    }
    if (!hasStepOutputReference.test(producerKey)) {
      sawMissingOs = true;
      continue;
    }

    const nested = resolveStepOutputKey(
      producerKey,
      visibleKeys,
      axesThatSelectRunner,
      new Set([...visited, id]),
    );
    if (nested === "unknown") {
      return "unknown";
    }
    if (nested === "missing-os") {
      sawMissingOs = true;
    }
  }

  return sawMissingOs ? "missing-os" : "os-discriminating";
}

interface Offender {
  step: WorkflowStep;
  key: string;
  path: string;
  runnerOsTypo: boolean;
}

export const cacheKeyMissingRunnerOsRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    const findings: Diagnostic[] = [];

    for (const job of workflow.jobs) {
      if (jobIsStaticallyDisabled(job)) {
        continue;
      }

      const osVariants = jobOsVariants(job);
      const axesThatSelectRunner = runsOnAxes(job);
      const jobIf = typeof job.raw.if === "string" ? job.raw.if : undefined;
      const jobGated = conditionMayPinOs(jobIf, axesThatSelectRunner);
      const cacheAllowed =
        jobAllowsActionsCacheRestore(workflow, job) || jobAllowsActionsCacheSave(workflow, job);

      const visibleKeys = new Map<string, string>();
      for (const step of job.steps) {
        const id = stepId(step);
        const key = cacheKey(step);
        if (id && key) {
          visibleKeys.set(id, key);
        }
      }

      const offenders: Offender[] = [];
      for (const step of job.steps) {
        if (!isManualCacheStep(step) || stepIsStaticallyDisabled(step)) {
          continue;
        }

        const key = cacheKey(step);
        if (!key) {
          continue;
        }

        const facts = keyFacts(key, axesThatSelectRunner);
        const hasStepOutput = hasStepOutputReference.test(key);
        const outputResolution = hasStepOutput
          ? resolveStepOutputKey(key, visibleKeys, axesThatSelectRunner, new Set())
          : "unknown";

        const flagged = shouldFlagCacheKey({
          multiOs: osVariants.size >= 2,
          cacheAllowed,
          gated: jobGated || conditionMayPinOs(step.if, axesThatSelectRunner),
          osDiscriminating: facts.osDiscriminating || hasCrossOsArchive(step),
          hasStepOutputReference: hasStepOutput,
          outputResolution,
        });
        if (!flagged) {
          continue;
        }

        offenders.push({
          step,
          key,
          path: cachePaths(step),
          runnerOsTypo: facts.runnerOsTypo,
        });
      }

      if (offenders.length === 0) {
        continue;
      }

      const anchor = offenders[0]!;
      const osList = [...osVariants].sort().join(", ");
      const actions = [...new Set(offenders.map((offender) => offender.step.uses))].join(", ");
      const paths = [...new Set(offenders.map((offender) => offender.path))].join("; ");
      const typoNote = offenders.some((offender) => offender.runnerOsTypo)
        ? " The key uses `runner.OS`, which is not a valid context property; use `runner.os`."
        : "";

      findings.push(
        buildDiagnostic(
          workflow,
          meta,
          anchor.step.withNode ?? anchor.step.usesNode ?? anchor.step.node,
          {
            message: `Job "${job.id}" caches ${paths} on ${osList} runners without an OS-specific cache key (${actions}).${typoNote}`,
            why: "GitHub Actions caches are OS-scoped and use OS-specific archive formats, so a key shared by Linux, macOS and Windows only restores on the OS that saved it. Every other leg re-downloads dependencies, uploads a duplicate entry, and can evict useful branch caches.",
            suggestion:
              "Prefix cache keys with `${{ runner.os }}` (or the matrix OS axis) and scope restore-keys the same way, unless the cache is intentionally shared with `enableCrossOsArchive: true`.",
            measurementHint:
              "Compare cache hit rate and upload volume per OS leg before and after; a shared key shows hits on at most one OS.",
            aiHandoff: `Review ${workflow.relativePath} job "${job.id}" cache steps (${actions}). Add runner.os or matrix.os to key and restore-keys, or gate the cache to one OS. Do not change cache paths while fixing the key.`,
            score: 50,
            confidence: offenders.some((offender) => offender.runnerOsTypo) ? "high" : "medium",
          },
        ),
      );
    }

    return findings;
  },
};
