import type { RuleContext } from "../rule-engine.ts";
import type { Diagnostic, RuleMeta } from "../types.ts";
import type { WorkflowDocument, WorkflowJob, WorkflowStep } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import {
  jobOptsOutOfNamespaceRemoteBuilders,
  jobRunsOnNamespaceRunner,
} from "./shared/namespace-runs-on.ts";
import { shellInvocations } from "./shared/shell-invocations.ts";

const meta = {
  id: "namespace-setup-buildx-overrides-remote-builder",
  severity: "warning",
  confidence: "high",
  docsPath: "docs/rules/namespace-setup-buildx-overrides-remote-builder.md",
} satisfies RuleMeta;

function usesSetupBuildx(step: WorkflowStep): boolean {
  return /^docker\/setup-buildx-action@/i.test(step.uses ?? "");
}

function buildsImages(job: WorkflowJob): boolean {
  return job.steps.some(
    (step) =>
      /^docker\/(?:build-push|bake)-action@/i.test(step.uses ?? "") ||
      shellInvocations(step.run ?? "").some(
        ([tool, action, subcommand]) =>
          tool === "docker" &&
          (action === "build" ||
            (action === "buildx" && (subcommand === "build" || subcommand === "bake"))),
      ),
  );
}

function selectsDefaultBuilder(job: WorkflowJob): boolean {
  return job.steps.some((step) =>
    shellInvocations(step.run ?? "").some(
      ([tool, action, subcommand, name]) =>
        tool === "docker" && action === "buildx" && subcommand === "use" && name === "default",
    ),
  );
}

export const namespaceSetupBuildxOverridesRemoteBuilderRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext): Diagnostic[] {
    return workflow.jobs.flatMap((job) => {
      if (job.usesReusableWorkflow || !jobRunsOnNamespaceRunner(job)) {
        return [];
      }
      if (
        jobOptsOutOfNamespaceRemoteBuilders(job) ||
        selectsDefaultBuilder(job) ||
        !buildsImages(job)
      ) {
        return [];
      }
      const step = job.steps.find(usesSetupBuildx);
      if (!step) {
        return [];
      }
      return [
        buildDiagnostic(workflow, meta, step.usesNode ?? step.node, {
          message: `Job "${job.id}" sets up a local buildx builder on a Namespace runner while also building Docker images.`,
          why: "Namespace runners configure Remote Builders by default and document that docker/setup-buildx-action overwrites that configuration. The build then loses distributed compute and the shared layer cache that the runner provides automatically.",
          suggestion:
            "Remove docker/setup-buildx-action from Namespace runner jobs that build images, or keep it only when a local builder is explicitly intended.",
          measurementHint:
            "Compare warm build duration, cache-hit output and push time after removal. Confirm image tags, platforms, publication and any intentionally local build path are unchanged.",
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}" and remove only the docker/setup-buildx-action step. Preserve the Docker build steps, platforms, tags, push settings and any explicit default-builder switch. Keep the step if Remote Builders are disabled for this job.`,
          score: 72,
        }),
      ];
    });
  },
};
