import type { RuleContext } from "../rule-engine.ts";
import type { RuleMeta } from "../types.ts";
import type { WorkflowDocument, WorkflowStep } from "../workflow.ts";
import { isAvreaCiWorkflow } from "./shared/avrea.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { repositoryCommandHead } from "./shared/repository-command-evidence.ts";
import { toolInvocations } from "./shared/tool-command-evidence.ts";

const meta = {
  id: "avrea-duplicate-deploy-workflow",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/avrea-duplicate-deploy-workflow.md",
} satisfies RuleMeta;

const deployAction =
  /^(?:softprops\/action-gh-release|ncipollo\/release-action|actions\/upload-release-asset|actions\/create-release|aws-actions\/amazon-ecs-deploy-task-definition|google-github-actions\/deploy-cloudrun|azure\/webapps-deploy)@/i;

const deployHeads = new Set([
  "git push",
  "gh release create",
  "gh release upload",
  "gh release edit",
  "npm publish",
  "pnpm publish",
  "yarn publish",
  "cargo publish",
  "twine upload",
  "docker push",
  "kubectl apply",
  "kubectl rollout",
  "helm upgrade",
  "helm install",
  "terraform apply",
  "wrangler deploy",
  "wrangler publish",
  "serverless deploy",
  "sam deploy",
  "fly deploy",
  "netlify deploy",
  "firebase deploy",
  "cdk deploy",
]);

function commandDeploys(text: string): boolean {
  return toolInvocations(text).some((words) => {
    const head = repositoryCommandHead(words);
    if (deployHeads.has(head.join(" "))) {
      return true;
    }
    const [tool, action, task] = head;
    if (
      ["npm", "pnpm", "yarn", "bun"].includes(tool ?? "") &&
      action === "run" &&
      ["deploy", "release", "publish"].includes(task ?? "")
    ) {
      return true;
    }
    return Boolean(tool && /(?:^|[./_-])(?:deploy|release|publish)(?:[./_-]|$)/i.test(tool));
  });
}

function stepDeploys(step: WorkflowStep): boolean {
  if (deployAction.test(step.uses ?? "")) {
    return true;
  }
  const push = step.with?.push;
  if (/^docker\/build-push-action@/i.test(step.uses ?? "") && (push === true || push === "true")) {
    return true;
  }
  return commandDeploys(step.run ?? "");
}

function looksLikeDeployWorkflow(workflow: WorkflowDocument): boolean {
  return workflow.jobs.some((job) => job.steps.some(stepDeploys));
}

function counterpart(
  workflow: WorkflowDocument,
  context: RuleContext,
): WorkflowDocument | undefined {
  const normalized = workflow.relativePath.replace(/\\/g, "/");
  const match = /(?:^|\/)\.avrea\/workflows\/([^/]+)\.ya?ml$/i.exec(normalized);
  if (!match) {
    return undefined;
  }
  const base = match[1];
  return (context.allWorkflows ?? []).find((candidate) => {
    const other = candidate.relativePath.replace(/\\/g, "/");
    return other === `.github/workflows/${base}.yml` || other === `.github/workflows/${base}.yaml`;
  });
}

export const avreaDuplicateDeployWorkflowRule = {
  meta,
  check(workflow: WorkflowDocument, context: RuleContext) {
    if (!isAvreaCiWorkflow(workflow) || !looksLikeDeployWorkflow(workflow)) {
      return [];
    }
    const other = counterpart(workflow, context);
    if (!other || !looksLikeDeployWorkflow(other)) {
      return [];
    }

    return [
      buildDiagnostic(workflow, meta, workflow.nameNode, {
        message: `Both ${workflow.relativePath} and ${other.relativePath} look like deploy or publish workflows for the same event.`,
        why: "GitHub Actions and Avrea CI schedule runs independently, and identically named concurrency groups do not coordinate across the two systems. During migration, the same push can deploy or publish twice.",
        suggestion:
          "Keep deployment and publishing active in only one system while both workflow copies exist; disable the other copy or narrow its trigger.",
        measurementHint:
          "Trigger the shared event and confirm only one system deploys or publishes, with no duplicate release or deployment.",
        aiHandoff: `Review ${workflow.relativePath} and ${other.relativePath} together. Disable deployment or publishing in one copy without removing build and test coverage, and preserve secrets, concurrency, and environment safeguards.`,
        score: 84,
      }),
    ];
  },
};
