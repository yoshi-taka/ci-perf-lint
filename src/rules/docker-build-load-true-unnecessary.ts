import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { AnyWorkflowDocument } from "../ci-types.ts";
import type { WorkflowDocument, WorkflowJob, WorkflowStep } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { collectCommandEntries } from "./shared/any-step.ts";
import { shouldFlagUnusedLoadedImage } from "./shared/docker-load-decision.ts";
import { shellInvocations, shellNonDisplayInvocations } from "./shared/shell-invocations.ts";
import { invocationHasNativeOrOpaqueWork } from "./shared/tooling-command-evidence.ts";
import { stepHasKnownRunnerShell } from "./shared/runner-execution-context.ts";
import { jobIsStaticallyDisabled, stepIsStaticallyDisabled } from "./shared/workflow-jobs.ts";

const meta = {
  id: "docker-build-load-true-unnecessary",
  severity: "warning",
  confidence: "high",
  docsPath: "docs/rules/docker-build-load-true-unnecessary.md",
  scope: "all",
} satisfies RuleMeta;

function stepHasLoadTrue(step: WorkflowStep): boolean {
  const uses = step.uses?.toLowerCase() ?? "";
  if (!/^(?:docker|depot|useblacksmith)\/build-push-action@/.test(uses)) {
    return false;
  }
  const load = step.with?.load;
  return load === true || (typeof load === "string" && load.trim().toLowerCase() === "true");
}

function getStaticTagsOrSkip(step: WorkflowStep): string[] | undefined {
  const tags = step.with?.tags;
  if (typeof tags !== "string" || tags.includes("${{")) {
    return undefined;
  }
  return tags
    .split(/[,\r\n]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
}

function imageUsedAfterStep(
  workflow: WorkflowDocument,
  job: WorkflowJob,
  stepIndex: number,
  tags: string[],
): boolean {
  return job.steps.slice(stepIndex + 1).some((step) => {
    if (step.uses) {
      return !/^(?:actions\/(?:checkout|cache(?:\/restore|\/save)?|upload-artifact|download-artifact|setup-node|setup-python|setup-go|setup-java)|ruby\/setup-ruby)@/i.test(
        step.uses,
      );
    }
    const runText = step.run ?? "";
    if (runText.length === 0) {
      return false;
    }

    if (!stepHasKnownRunnerShell(workflow, job, step)) {
      return true;
    }
    const allCommands = shellInvocations(runText, false);
    if (
      allCommands.length === 0 &&
      !runText.split(/\r?\n/).every((line) => !line.trim() || line.trim().startsWith("#"))
    ) {
      return true;
    }
    return shellNonDisplayInvocations(runText).some((words) => {
      const [tool, action] = words;
      if (["grep", "egrep", "fgrep", "test", "[", "[["].includes(tool ?? "")) {
        return false;
      }
      if (tool === "docker" && ["run", "compose", "tag", "save", "push"].includes(action ?? "")) {
        return true;
      }
      if (
        invocationHasNativeOrOpaqueWork(words) ||
        ["make", "just", "task", "zsh"].includes(tool ?? "")
      ) {
        return true;
      }
      if (
        (["pixi", "uv", "poetry", "hatch", "pdm", "npm", "pnpm", "yarn", "bun"].includes(
          tool ?? "",
        ) &&
          action === "run") ||
        (["npm", "pnpm", "yarn", "bun"].includes(tool ?? "") &&
          ["test", "build", "exec"].includes(action ?? ""))
      ) {
        return true;
      }
      if (/\$\{\{\s*steps\.[^}]+\.outputs\.(?:imageid|digest)\s*\}\}/i.test(words.join(" "))) {
        return true;
      }
      return words.some((word) => tags.some((tag) => word.includes(tag)));
    });
  });
}

interface DockerLoadCommand {
  tags: string[] | undefined;
}

/** `type=docker` loads into the daemon only when no `dest` tarball is set. */
function outputLoadsDocker(value: string): boolean {
  return value.split(/\r?\n|;/).some((entry) => {
    const parameters = new Map<string, string>();
    for (const part of entry.split(",")) {
      const equal = part.indexOf("=");
      if (equal > 0) {
        parameters.set(part.slice(0, equal).trim(), part.slice(equal + 1).trim());
      }
    }
    return parameters.get("type") === "docker" && !parameters.has("dest");
  });
}

function dockerLoadCommand(text: string): DockerLoadCommand | undefined {
  for (const words of shellNonDisplayInvocations(text)) {
    if (
      words[0] !== "docker" ||
      (words[1] !== "build" && !(words[1] === "buildx" && words[2] === "build"))
    ) {
      continue;
    }

    const args = words.slice((words[1] === "build" ? 1 : 2) + 1);
    let loads = false;
    const tags: string[] = [];
    let tagsUnresolved = false;

    for (let index = 0; index < args.length; index++) {
      const arg = args[index]!;
      if (arg === "--load") {
        loads = true;
      } else if (arg === "--output" || arg === "-o") {
        if (outputLoadsDocker(args[++index] ?? "")) {
          loads = true;
        }
      } else if (arg.startsWith("--output=")) {
        if (outputLoadsDocker(arg.slice("--output=".length))) {
          loads = true;
        }
      } else if (/^-o./.test(arg)) {
        if (outputLoadsDocker(arg.slice(2).replace(/^=/, ""))) {
          loads = true;
        }
      } else if (arg === "--tag" || arg === "-t") {
        const value = args[++index] ?? "";
        if (value.includes("$")) {
          tagsUnresolved = true;
        } else if (value) {
          tags.push(value);
        }
      } else if (arg.startsWith("--tag=") || /^-t./.test(arg)) {
        const value = arg.startsWith("--tag=") ? arg.slice(6) : arg.slice(2);
        if (value.includes("$")) {
          tagsUnresolved = true;
        } else if (value) {
          tags.push(value);
        }
      }
    }

    if (loads) {
      return { tags: tagsUnresolved ? undefined : tags };
    }
  }
  return undefined;
}

function commandConsumesImage(text: string, tags: readonly string[]): boolean {
  const invocations = shellNonDisplayInvocations(text);
  if (invocations.length === 0) {
    // Display-only commands (echo/printf) never consume the image; text the
    // parser cannot split at all is treated as opaque.
    if (shellInvocations(text, false).length > 0) {
      return false;
    }
    return text.split(/\r?\n/).some((line) => line.trim() !== "" && !line.trim().startsWith("#"));
  }

  return invocations.some((words) => {
    const [tool, action] = words;
    if (["grep", "egrep", "fgrep", "test", "[", "[["].includes(tool ?? "")) {
      return false;
    }
    if (tool === "docker" && ["run", "compose", "tag", "save", "push"].includes(action ?? "")) {
      return true;
    }
    if (
      invocationHasNativeOrOpaqueWork(words) ||
      ["make", "just", "task", "zsh"].includes(tool ?? "")
    ) {
      return true;
    }
    return tags.some((tag) => words.some((word) => word.includes(tag)));
  });
}

function checkCommandBased(workflow: AnyWorkflowDocument): Diagnostic[] {
  const groups = new Map<string, ReturnType<typeof collectCommandEntries>>();
  for (const entry of collectCommandEntries(workflow)) {
    const group = groups.get(entry.jobIdentity) ?? [];
    group.push(entry);
    groups.set(entry.jobIdentity, group);
  }

  const findings: Diagnostic[] = [];
  for (const [identity, entries] of groups) {
    const jobName = entries[0]?.jobName ?? identity;
    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]!;
      const load = dockerLoadCommand(entry.text);
      if (!load) {
        continue;
      }

      const usedLater = entries
        .slice(index + 1)
        .some((later) => commandConsumesImage(later.text, load.tags ?? []));
      if (
        !shouldFlagUnusedLoadedImage({
          loadsImage: true,
          resolvedTags: load.tags !== undefined,
          usedLater,
        })
      ) {
        continue;
      }

      const tagsHint =
        load.tags && load.tags.length > 0 ? `tags: ${load.tags.join(", ")}` : "no tags set";
      findings.push(
        buildDiagnostic(workflow, meta, entry.node, {
          message: `Job "${jobName}" builds with --load (${tagsHint}) but the image is not used by any subsequent command.`,
          why: "`--load` serializes the built image into the Docker daemon, adding overhead. If no later command runs the image via `docker run`, `docker compose`, `docker tag`, or `docker save`, the load step is unnecessary.",
          suggestion:
            "Remove `--load` from the build command unless a subsequent command in the same job needs the image in the local Docker daemon.",
          measurementHint:
            "Compare Docker build wall-clock time before and after removing `--load`. The savings grow with image size.",
          aiHandoff: `Review job "${jobName}" in ${workflow.relativePath} and remove --load from the Docker build since the loaded image is not used afterward.`,
          score: 50,
        }),
      );
      break;
    }
  }
  return findings;
}

export const dockerBuildLoadTrueUnnecessaryRule = {
  meta,
  check(workflow: AnyWorkflowDocument, _context: RuleContext) {
    if (workflow.kind !== "github-actions") {
      return checkCommandBased(workflow);
    }

    const findings: Diagnostic[] = [];
    for (const job of workflow.jobs) {
      if (job.usesReusableWorkflow || jobIsStaticallyDisabled(job)) {
        continue;
      }

      for (const [index, step] of job.steps.entries()) {
        if (stepIsStaticallyDisabled(step) || !stepHasLoadTrue(step)) {
          continue;
        }

        const tags = getStaticTagsOrSkip(step);
        if (tags === undefined) {
          continue;
        }

        if (
          !shouldFlagUnusedLoadedImage({
            loadsImage: true,
            resolvedTags: true,
            usedLater: imageUsedAfterStep(workflow, job, index, tags),
          })
        ) {
          continue;
        }

        const tagsHint = tags.length > 0 ? `tags: ${tags.join(", ")}` : "no tags set";
        const uses = step.uses?.toLowerCase() ?? "";
        const action = uses.startsWith("depot/")
          ? "depot/build-push-action"
          : uses.startsWith("useblacksmith/")
            ? "useblacksmith/build-push-action"
            : "docker/build-push-action";

        findings.push(
          buildDiagnostic(workflow, meta, step.withNode ?? step.usesNode ?? step.node, {
            message: `Job "${job.id}" sets load: true on ${action} (${tagsHint}) but the image is not used by any subsequent step.`,
            why: "`load: true` serializes the built image into the Docker daemon, adding overhead. If no later step runs the image via `docker run`, `docker compose`, `docker tag`, or `docker save`, the load step is unnecessary.",
            suggestion: `Remove \`load: true\` from the ${action} step unless a subsequent step in the same job needs the image in the local Docker daemon.`,
            measurementHint:
              "Compare Docker build wall-clock time before and after removing `load: true`. The savings grow with image size.",
            aiHandoff: `Review job "${job.id}" in ${workflow.relativePath} and remove \`load: true\` from the ${action} step since the loaded image is not used afterward.`,
            score: 50,
          }),
        );
        break;
      }
    }
    return findings;
  },
};
