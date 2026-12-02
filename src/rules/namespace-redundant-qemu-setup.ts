import type { RuleContext } from "../rule-engine.ts";
import type { RuleMeta } from "../types.ts";
import type { WorkflowDocument } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import {
  jobOptsOutOfNamespaceRemoteBuilders,
  jobRunsOnNamespaceRunner,
} from "./shared/namespace-runs-on.ts";
import { shellInvocations } from "./shared/shell-invocations.ts";

const meta = {
  id: "namespace-redundant-qemu-setup",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/namespace-redundant-qemu-setup.md",
} satisfies RuleMeta;

function usesQemuSetup(step: { uses?: string }): boolean {
  return /^docker\/setup-qemu-action@/i.test(step.uses ?? "");
}

function usesSetupBuildx(step: { uses?: string }): boolean {
  return /^docker\/setup-buildx-action@/i.test(step.uses ?? "");
}

function selectsDefaultBuilder(step: { run?: string }): boolean {
  return shellInvocations(step.run ?? "").some(
    ([tool, action, subcommand, name]) =>
      tool === "docker" && action === "buildx" && subcommand === "use" && name === "default",
  );
}

function buildsImages(job: WorkflowDocument["jobs"][number]): boolean {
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

/** QEMU used outside a Docker build means the setup step may be required. */
function usesQemuOutsideBuild(job: WorkflowDocument["jobs"][number]): boolean {
  return job.steps.some((step) => {
    if (usesQemuSetup(step)) {
      return false;
    }
    const run = step.run ?? "";
    return (
      /\b(?:qemu-system-[a-z0-9]+|qemu-img|qemu-ga|\.qcow2\b)/i.test(run) ||
      /\bdocker\s+run\b[^\n]*--platform\b/i.test(run) ||
      shellInvocations(run).some(([tool]) => /^qemu-/i.test(tool ?? ""))
    );
  });
}

export const namespaceRedundantQemuSetupRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    return workflow.jobs.flatMap((job) => {
      if (
        job.usesReusableWorkflow ||
        !jobRunsOnNamespaceRunner(job) ||
        jobOptsOutOfNamespaceRemoteBuilders(job) ||
        job.steps.some((step) => usesSetupBuildx(step) || selectsDefaultBuilder(step)) ||
        usesQemuOutsideBuild(job) ||
        !buildsImages(job)
      ) {
        return [];
      }
      const step = job.steps.find(usesQemuSetup);
      if (!step) {
        return [];
      }
      return [
        buildDiagnostic(workflow, meta, step.usesNode ?? step.node, {
          message: `Job "${job.id}" sets up QEMU although its Docker builds use Namespace Remote Builders.`,
          why: "Namespace Remote Builders build requested platforms natively. When every Docker build in the job goes through those builders, the QEMU setup step is unnecessary and adds executable installation time before the real build work.",
          suggestion:
            "Remove docker/setup-qemu-action from jobs whose Docker builds all use Namespace Remote Builders. Keep it when a build or test step genuinely needs emulation or runs on a local builder.",
          measurementHint:
            "Compare setup time and warm multi-platform build time after removal. Confirm the same platforms are published and that any non-Docker QEMU consumer still runs.",
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}" and remove only docker/setup-qemu-action if every build uses Namespace Remote Builders and no other step needs QEMU. Preserve build platforms, tags, push settings and any local-builder path.`,
          score: 66,
        }),
      ];
    });
  },
};
