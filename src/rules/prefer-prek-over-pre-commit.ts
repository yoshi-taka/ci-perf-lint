import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { WorkflowDocument, WorkflowJob, WorkflowStep } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { shouldPreferPrek } from "./shared/prek-decision.ts";
import { shellInvocations } from "./shared/shell-invocations.ts";
import { jobIsStaticallyDisabled } from "./shared/workflow-jobs.ts";

const meta = {
  id: "prefer-prek-over-pre-commit",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/prefer-prek-over-pre-commit.md",
} satisfies RuleMeta;

const nonRunArguments = new Set(["--help", "-h", "--version", "-V"]);

function usesAction(step: WorkflowStep, action: string): boolean {
  return (step.uses ?? "").toLowerCase().startsWith(`${action}@`);
}

/** Tool at command position, unwrapping `pipx run`. */
function invokedTool(words: readonly string[]): string | undefined {
  if (words[0] === "pipx" && words[1] === "run") {
    return words[2];
  }
  return words[0];
}

function runsTool(
  step: WorkflowStep,
  tools: ReadonlySet<string>,
  requiredSubcommand?: string,
): boolean {
  return shellInvocations(step.run ?? "", true).some((words) => {
    const tool = invokedTool(words);
    if (!tool || !tools.has(tool)) {
      return false;
    }
    const firstArgument = words[0] === "pipx" ? words[3] : words[1];
    if (requiredSubcommand) {
      return firstArgument === requiredSubcommand;
    }
    return !nonRunArguments.has(firstArgument ?? "");
  });
}

const preCommitTools = new Set(["pre-commit", "pre_commit"]);
const prekTools = new Set(["prek"]);

interface JobEvidence {
  usesPreCommitAction: boolean;
  runsPreCommit: boolean;
  usesPrekAction: boolean;
  runsPrek: boolean;
  firstPreCommitStep?: WorkflowStep;
  labels: string[];
}

function collectJobEvidence(job: WorkflowJob): JobEvidence {
  const evidence: JobEvidence = {
    usesPreCommitAction: false,
    runsPreCommit: false,
    usesPrekAction: false,
    runsPrek: false,
    labels: [],
  };

  for (const step of job.steps) {
    if (usesAction(step, "pre-commit/action")) {
      evidence.usesPreCommitAction = true;
      evidence.firstPreCommitStep ??= step;
      evidence.labels.push("pre-commit/action");
    }
    if (usesAction(step, "j178/prek-action")) {
      evidence.usesPrekAction = true;
    }
    if (runsTool(step, preCommitTools, "run")) {
      evidence.runsPreCommit = true;
      evidence.firstPreCommitStep ??= step;
      evidence.labels.push("pre-commit");
    }
    if (runsTool(step, prekTools)) {
      evidence.runsPrek = true;
    }
  }

  return evidence;
}

export const preferPrekOverPreCommitRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    const findings: Diagnostic[] = [];

    for (const job of workflow.jobs) {
      if (jobIsStaticallyDisabled(job)) {
        continue;
      }

      const evidence = collectJobEvidence(job);
      if (!shouldPreferPrek(evidence)) {
        continue;
      }

      const anchor = evidence.firstPreCommitStep;
      if (!anchor) {
        continue;
      }

      findings.push(
        buildDiagnostic(workflow, meta, anchor.usesNode ?? anchor.runNode ?? anchor.node, {
          message: `Job "${job.id}" uses pre-commit instead of prek (${[...new Set(evidence.labels)].join(", ")}).`,
          why: "prek is a drop-in replacement for pre-commit that reads the same .pre-commit-config.yaml. It is a single Rust binary, runs hooks in parallel by priority, and shares toolchains between hooks instead of preparing a Python environment per hook.",
          suggestion:
            "Replace pre-commit with prek. Use `j178/prek-action` for the GitHub Action form, or install prek and run `prek run --all-files`; keep the existing .pre-commit-config.yaml.",
          measurementHint:
            "Compare hook setup time and total lint job duration on the same configuration before and after.",
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}". Replace pre-commit/action with j178/prek-action, or pre-commit run with prek run. Keep .pre-commit-config.yaml and hook revisions unchanged.`,
          score: 45,
        }),
      );
    }

    return findings;
  },
};
