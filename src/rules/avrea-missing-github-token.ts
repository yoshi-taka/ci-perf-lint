import type { RuleContext } from "../rule-engine.ts";
import type { RuleMeta } from "../types.ts";
import type { WorkflowDocument, WorkflowJob, WorkflowStep } from "../workflow.ts";
import { isAvreaCiWorkflow } from "./shared/avrea.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { repositoryCommandHead } from "./shared/repository-command-evidence.ts";
import { toolInvocations } from "./shared/tool-command-evidence.ts";
import { effectiveStepEnvironment } from "./shared/workflow-env.ts";

const meta = {
  id: "avrea-missing-github-token",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/avrea-missing-github-token.md",
} satisfies RuleMeta;

const writeAction =
  /^(?:softprops\/action-gh-release|ncipollo\/release-action|actions\/upload-release-asset|actions\/create-release|peter-evans\/create-pull-request|peter-evans\/create-or-update-comment|peter-evans\/commit-comment|stefanzweifel\/git-auto-commit-action|EndBug\/add-and-commit|actions\/stale|actions\/labeler|github\/codeql-action\/upload-sarif|actions\/deploy-pages)@/i;

function commandWritesGithub(text: string): boolean {
  return toolInvocations(text).some((words) => {
    const [tool, action, sub] = repositoryCommandHead(words);
    if (tool !== "gh") {
      return false;
    }
    if (action === "release") {
      return ["create", "upload", "edit"].includes(sub ?? "");
    }
    if (action === "pr" || action === "issue") {
      return sub === "comment";
    }
    if (action === "workflow") {
      return sub === "run";
    }
    if (action === "api") {
      return (
        words.includes("--method") &&
        words.some((word) => /^(?:POST|PATCH|PUT|DELETE)$/i.test(word))
      );
    }
    return false;
  });
}

function customToken(value: unknown): boolean {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    !/secrets\.GITHUB_TOKEN|github\.token/i.test(value)
  );
}

function stepSuppliesToken(
  workflow: WorkflowDocument,
  job: WorkflowJob,
  step: WorkflowStep,
): boolean {
  const env = effectiveStepEnvironment(workflow, job, step);
  return ["GH_TOKEN", "GITHUB_TOKEN"].some((name) => customToken(env[name]));
}

function resolveEnvReference(value: unknown, env: Record<string, unknown>): string {
  if (typeof value !== "string") {
    return "";
  }
  return value.replace(/\$\{\{\s*env\.([A-Za-z_][\w-]*)\s*\}\}/g, (_match, name: string) =>
    typeof env[name] === "string" ? env[name] : "",
  );
}

function stepLogsIntoGhcr(
  workflow: WorkflowDocument,
  job: WorkflowJob,
  step: WorkflowStep,
): boolean {
  if (!/^docker\/login-action@/i.test(step.uses ?? "")) {
    return false;
  }
  const env = effectiveStepEnvironment(workflow, job, step);
  const registry = resolveEnvReference(step.with?.registry, env);
  if (!/^ghcr\.io(?:\/|$)/i.test(registry)) {
    return false;
  }
  const password = step.with?.password;
  return (
    typeof password === "string" &&
    /secrets\.GITHUB_TOKEN|github\.token/i.test(password) &&
    !customToken(password)
  );
}

function stepNeedsWrite(workflow: WorkflowDocument, job: WorkflowJob, step: WorkflowStep): boolean {
  if (stepLogsIntoGhcr(workflow, job, step)) {
    return true;
  }
  if (writeAction.test(step.uses ?? "")) {
    if (customToken(step.with?.token) || customToken(step.with?.["github-token"])) {
      return false;
    }
    return !stepSuppliesToken(workflow, job, step);
  }
  if (stepSuppliesToken(workflow, job, step)) {
    return false;
  }
  return commandWritesGithub(step.run ?? "");
}

export const avreaMissingGithubTokenRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    if (!isAvreaCiWorkflow(workflow)) {
      return [];
    }

    return workflow.jobs.flatMap((job) => {
      const offenders = job.steps.filter((step) => stepNeedsWrite(workflow, job, step));
      if (offenders.length === 0) {
        return [];
      }
      const labels = offenders.map((step) => step.name ?? step.uses ?? "a run step");
      return [
        buildDiagnostic(workflow, meta, job.idNode ?? job.node, {
          message: `Job "${job.id}" needs GitHub write access for ${labels.map((label) => `\`${label}\``).join(", ")}, but Avrea CI provides no writable GitHub token by default.`,
          why: "Avrea CI does not import GitHub secrets and its optional GitHub token is read-only. Release, comment, pull-request, and GitHub API write steps therefore fail even when the YAML declares a `permissions` block.",
          suggestion:
            "Keep GitHub-writing workflows on GitHub Actions, or provide an explicit GitHub App or fine-grained token in Avrea secrets and pass it to the step.",
          measurementHint:
            "Run the workflow and confirm the GitHub write succeeds without relying on an empty `GITHUB_TOKEN`.",
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}" and either keep the GitHub-writing step on GitHub Actions or wire an explicit token from Avrea secrets. Preserve least-privilege permissions and do not expose long-lived tokens to fork pull requests.`,
          score: 85,
        }),
      ];
    });
  },
};
