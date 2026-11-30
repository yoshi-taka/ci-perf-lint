import type { RuleContext } from "../rule-engine.ts";
import type { Diagnostic, RuleMeta } from "../types.ts";
import type { WorkflowDocument, WorkflowStep } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { dockerBuildOptionValues } from "./shared/docker-build-commands.ts";
import {
  jobOptsOutOfNamespaceRemoteBuilders,
  jobRunsOnNamespaceRunner,
} from "./shared/namespace-runs-on.ts";
import { shellInvocations } from "./shared/shell-invocations.ts";

const meta = {
  id: "namespace-build-gha-cache-export",
  severity: "warning",
  confidence: "high",
  docsPath: "docs/rules/namespace-build-gha-cache-export.md",
} satisfies RuleMeta;

/** The backend token must be literal; other parameters such as a dynamic scope are irrelevant. */
function hasGhaBackend(value: unknown): value is string {
  if (typeof value !== "string") {
    return false;
  }
  return value.split(/[\r\n,]/).some((part) => /^type=gha$/i.test(part.trim()));
}

function usesNamespaceBuildAction(step: WorkflowStep): boolean {
  return /^docker\/(?:build-push|bake)-action@/i.test(step.uses ?? "");
}

function actionGhaValues(step: WorkflowStep): string[] {
  if (!usesNamespaceBuildAction(step)) {
    return [];
  }
  return ["cache-from", "cache-to"].map((name) => step.with?.[name]).filter(hasGhaBackend);
}

function commandGhaValues(step: WorkflowStep): string[] {
  return shellInvocations(step.run ?? "")
    .flatMap((words) => {
      const [tool, action, subcommand] = words;
      if (tool !== "docker") {
        return [];
      }
      if (action === "build") {
        return [words.slice(2)];
      }
      if (action === "buildx" && subcommand === "build") {
        return [words.slice(3)];
      }
      return [];
    })
    .flatMap((args) =>
      ["--cache-from", "--cache-to"].flatMap((name) =>
        dockerBuildOptionValues(args, name).filter(hasGhaBackend),
      ),
    );
}

function selectsDefaultBuilder(step: WorkflowStep): boolean {
  return shellInvocations(step.run ?? "").some(
    ([tool, action, subcommand, name]) =>
      tool === "docker" && action === "buildx" && subcommand === "use" && name === "default",
  );
}

export const namespaceBuildGhaCacheExportRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext): Diagnostic[] {
    return workflow.jobs.flatMap((job) => {
      if (
        job.usesReusableWorkflow ||
        !jobRunsOnNamespaceRunner(job) ||
        jobOptsOutOfNamespaceRemoteBuilders(job) ||
        job.steps.some(selectsDefaultBuilder)
      ) {
        return [];
      }
      const offenders = job.steps.filter(
        (step) => actionGhaValues(step).length > 0 || commandGhaValues(step).length > 0,
      );
      if (offenders.length === 0) {
        return [];
      }
      const first = offenders[0]!;
      const steps = offenders
        .map((step, index) => step.name ?? step.uses ?? (step.run ? `step ${index + 1}` : "step"))
        .join(", ");
      return [
        buildDiagnostic(
          workflow,
          meta,
          first.withNode ?? first.usesNode ?? first.runNode ?? first.node,
          {
            message: `Job "${job.id}" exports the GitHub Actions Docker cache from a Namespace build (${steps}).`,
            why: "Namespace Remote Builders persist layer cache automatically. A type=gha export adds cache preparation and remote transfer on every build, and PR-scoped GHA cache entries can evict branch entries that push builds restore. Registry exports may still be intentional for consumers outside Namespace.",
            suggestion:
              "Remove literal type=gha cache-from and cache-to entries from Docker builds on Namespace runners. Keep conditional writes, registry caches and any cache consumed outside Namespace.",
            measurementHint:
              "Rebuild after warm runs and compare build time, cache-hit output and export duration. Confirm image publication, required checks and any external cache consumers are unchanged.",
            aiHandoff: `Review ${workflow.relativePath} job "${job.id}" and remove only the literal type=gha cache entries from the Namespace build steps. Preserve push settings, tags, platforms, conditional cache writes, registry caches and any cache consumed outside Namespace.`,
            score: 66,
          },
        ),
      ];
    });
  },
};
