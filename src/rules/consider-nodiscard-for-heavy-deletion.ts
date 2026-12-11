import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { WorkflowDocument, WorkflowStep } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { shellInvocations } from "./shared/shell-invocations.ts";
import {
  jobRunsOnHostedUbuntu,
  jobRunsOnStandardHostedRunner,
  jobUsesContainer,
  stepIsStaticallyDisabled,
} from "./shared/workflow-jobs.ts";

const meta = {
  id: "consider-nodiscard-for-heavy-deletion",
  severity: "suggestion",
  confidence: "medium",
  docsPath: "docs/rules/consider-nodiscard-for-heavy-deletion.md",
} satisfies RuleMeta;

const diskFreeingActionPattern = /(?:free-disk-space|maximize-build-space)/i;

const heavyPathSegments = new Set([
  ".bun",
  ".cache",
  ".cargo",
  ".gradle",
  ".m2",
  ".next",
  ".npm",
  ".nuget",
  ".parcel-cache",
  ".pnpm-store",
  ".rustup",
  ".turbo",
  ".yarn",
  "hostedtoolcache",
  "node_modules",
]);

const dockerPruneScopes = new Set(["builder", "container", "image", "system", "volume"]);

const heavyCleanPrefixes = [
  "apt clean",
  "apt-get autoclean",
  "apt-get clean",
  "bun pm cache rm",
  "cargo clean",
  "go clean -cache",
  "npm cache clean",
  "pip cache purge",
  "pip3 cache purge",
  "pnpm store prune",
  "yarn cache clean",
];

function pathLooksHeavy(argument: string): boolean {
  return argument.split(/[\\/]+/).some((segment) => heavyPathSegments.has(segment.toLowerCase()));
}

function rmDeletesHeavyPath(words: string[]): boolean {
  if (words[0] !== "rm") {
    return false;
  }
  let recursive = false;
  let endOfOptions = false;
  const operands: string[] = [];
  for (const argument of words.slice(1)) {
    if (endOfOptions) {
      operands.push(argument);
      continue;
    }
    if (argument === "--") {
      endOfOptions = true;
      continue;
    }
    if (argument.startsWith("--")) {
      recursive ||= argument === "--recursive";
      continue;
    }
    if (argument.startsWith("-") && argument.length > 1) {
      recursive ||= /[rR]/.test(argument.slice(1));
      continue;
    }
    operands.push(argument);
  }
  return recursive && operands.some(pathLooksHeavy);
}

function dockerPrunesData(words: string[]): boolean {
  if (words[0] !== "docker") {
    return false;
  }
  const pruneIndex = words.indexOf("prune");
  return pruneIndex > 0 && dockerPruneScopes.has(words[pruneIndex - 1]!);
}

function commandDeletesHeavyData(words: string[]): boolean {
  if (rmDeletesHeavyPath(words) || dockerPrunesData(words)) {
    return true;
  }
  const joined = words.join(" ");
  return heavyCleanPrefixes.some((prefix) => joined === prefix || joined.startsWith(`${prefix} `));
}

function stepHeavyDeletion(step: WorkflowStep): boolean {
  if (stepIsStaticallyDisabled(step)) {
    return false;
  }
  if (step.uses && diskFreeingActionPattern.test(step.uses)) {
    return true;
  }
  return shellInvocations(step.run ?? "", false).some(commandDeletesHeavyData);
}

function stepConfiguresNodiscard(step: WorkflowStep): boolean {
  const uses = step.uses ?? "";
  if (/github-actions-hacks/i.test(uses)) {
    const flag = step.with?.nodiscard;
    return flag !== false && flag !== "false";
  }
  if (/nodiscard/i.test(uses)) {
    return true;
  }
  return shellInvocations(step.run ?? "", false).some(
    (words) =>
      words[0] === "mount" &&
      words.some((word) => word.includes("remount")) &&
      words.some((word) => word.includes("nodiscard")),
  );
}

function stepLabel(step: WorkflowStep, index: number): string {
  return step.name ? `"${step.name}"` : `#${index + 1}`;
}

export const considerNodiscardForHeavyDeletionRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext): Diagnostic[] {
    const findings: Diagnostic[] = [];

    for (const job of workflow.jobs) {
      if (job.usesReusableWorkflow) {
        continue;
      }
      if (
        !jobRunsOnHostedUbuntu(job) ||
        !jobRunsOnStandardHostedRunner(job) ||
        jobUsesContainer(job)
      ) {
        continue;
      }

      const firstDeletionIndex = job.steps.findIndex(stepHeavyDeletion);
      if (firstDeletionIndex < 0) {
        continue;
      }
      if (job.steps.slice(0, firstDeletionIndex).some(stepConfiguresNodiscard)) {
        continue;
      }

      const deletingSteps = job.steps
        .map((step, index) => ({ step, index }))
        .filter(({ step }) => stepHeavyDeletion(step));
      const firstStep = deletingSteps[0]!;
      const labels = deletingSteps.map(({ step, index }) => stepLabel(step, index)).join(", ");

      findings.push(
        buildDiagnostic(
          workflow,
          meta,
          firstStep.step.runNode ?? firstStep.step.usesNode ?? firstStep.step.node,
          {
            message: `Job "${job.id}" deletes large caches or build output at steps ${labels} on a GitHub-hosted Ubuntu runner without disabling filesystem discard.`,
            why: "GitHub-hosted runners mount the filesystem with discard, so every deleted file sends a TRIM request to the disk. The runner is thrown away after the job, so TRIM has no value there, and network-backed runner disks handle it slowly. The same ubuntu label can land on different hardware, so the cost varies between runs.",
            suggestion:
              "Before the steps that delete large caches or build output, run `lockyer-labs/github-actions-hacks/nodiscard` (or `mount -o remount,nodiscard <mount>`) on GitHub-hosted Linux runners. Skip it for self-hosted runners or small deletions.",
            measurementHint:
              "Compare the deletion steps' wall-clock time and total job duration before and after disabling discard. Expect little change on local-NVMe runners and the largest change on network-disk runners.",
            aiHandoff: `Add a nodiscard setup step at the start of job "${job.id}" in ${workflow.relativePath}, before steps ${labels}, unless the job targets a self-hosted runner or the deletion is small. Keep the existing cleanup steps unchanged.`,
            score: 45,
          },
        ),
      );
    }

    return findings;
  },
};
