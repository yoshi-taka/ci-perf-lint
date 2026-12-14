import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { CIDocument } from "./shared/any-step.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { extractSemanticSteps } from "./shared/semantic-adapter.ts";
import { shellNonDisplayInvocations } from "./shared/shell-invocations.ts";

const meta = {
  id: "prefer-buildx-build-over-docker-build",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/prefer-buildx-build-over-docker-build.md",
  scope: "all",
} satisfies RuleMeta;

const sudoValueOptions = new Set([
  "-u",
  "--user",
  "-g",
  "--group",
  "-p",
  "--prompt",
  "-C",
  "--close-from",
  "-h",
  "--host",
  "-r",
  "--role",
  "-t",
  "--type",
  "-U",
  "--other-user",
  "-T",
  "--command-timeout",
]);

function dockerIndex(words: readonly string[]): number {
  let index = 0;
  for (;;) {
    while (/^[A-Za-z_]\w*=/.test(words[index] ?? "")) {
      index++;
    }
    const wrapper = words[index];
    if (wrapper === "sudo") {
      index++;
      while (words[index]?.startsWith("-")) {
        const option = words[index++]!;
        if (sudoValueOptions.has(option)) {
          index++;
        }
      }
      continue;
    }
    if (wrapper === "env") {
      index++;
      while (words[index]?.startsWith("-")) {
        index++;
      }
      continue;
    }
    if (["command", "exec", "nohup", "time"].includes(wrapper ?? "")) {
      index++;
      continue;
    }
    return index;
  }
}

function runsLegacyDockerBuild(text: string): boolean {
  return shellNonDisplayInvocations(text, false).some((words) => {
    const index = dockerIndex(words);
    return words[index] === "docker" && words[index + 1] === "build";
  });
}

export const preferBuildxBuildOverDockerBuildRule = {
  meta,
  check(doc: CIDocument, _context: RuleContext): Diagnostic[] {
    const findings: Diagnostic[] = [];
    const steps = extractSemanticSteps(doc);

    for (const step of steps) {
      if (!runsLegacyDockerBuild(step.text)) {
        continue;
      }

      findings.push(
        buildDiagnostic(doc, meta, step.node, {
          message: `Step "${step.stepName}" runs \`docker build\` instead of \`docker buildx build\`.`,
          why: "buildx uses BuildKit and gives Docker builds better parallelism, cache features, build-and-push flows, and multi-architecture support. In many CI paths it is a direct speed upgrade from legacy docker build.",
          suggestion:
            "Use `docker buildx build` or docker/build-push-action for this image build, then enable BuildKit cache mounts or remote cache where appropriate.",
          measurementHint:
            "Compare Docker build wall-clock time and cache behavior before and after switching from docker build to docker buildx build.",
          aiHandoff: `Review ${doc.relativePath} step "${step.stepName}" and replace \`docker build\` with \`docker buildx build\` if the build output and push/load behavior can stay equivalent.`,
          score: 68,
        }),
      );
    }

    return findings;
  },
};
