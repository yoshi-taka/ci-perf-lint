import type { RuleContext } from "../rule-engine.ts";
import type { RuleMeta } from "../types.ts";
import type { WorkflowDocument } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import {
  requiredToolchains,
  setupToolchains,
  usesNamespaceCacheAction,
  type Toolchain,
} from "./shared/namespace-cache-order.ts";
import { jobRunsOnNamespaceRunner } from "./shared/namespace-runs-on.ts";

const meta = {
  id: "namespace-cache-before-toolchain",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/namespace-cache-before-toolchain.md",
} satisfies RuleMeta;

const labels: Record<Toolchain, string> = {
  node: "Node.js",
  pnpm: "pnpm",
  yarn: "Yarn",
  bun: "Bun",
  go: "Go",
  rust: "Rust",
  python: "Python",
  poetry: "Poetry",
  uv: "uv",
  java: "Java/Gradle",
  ruby: "Ruby",
  php: "PHP/Composer",
  deno: "Deno",
  "golangci-lint": "golangci-lint",
};

export const namespaceCacheBeforeToolchainRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    return workflow.jobs.flatMap((job) => {
      if (job.usesReusableWorkflow || !jobRunsOnNamespaceRunner(job)) {
        return [];
      }
      const offenders = job.steps.flatMap((cacheStep, cacheIndex) => {
        if (!usesNamespaceCacheAction(cacheStep)) {
          return [];
        }
        const required = requiredToolchains(cacheStep);
        if (required.length === 0) {
          return [];
        }
        const alreadySetup = new Set<Toolchain>();
        for (const step of job.steps.slice(0, cacheIndex)) {
          for (const toolchain of setupToolchains(step)) {
            alreadySetup.add(toolchain);
          }
        }
        const later = new Set<Toolchain>();
        for (const step of job.steps.slice(cacheIndex + 1)) {
          for (const toolchain of setupToolchains(step)) {
            later.add(toolchain);
          }
        }
        const missing = required.filter(
          (toolchain) => !alreadySetup.has(toolchain) && later.has(toolchain),
        );
        return missing.length > 0 ? [{ cacheStep, missing }] : [];
      });
      if (offenders.length === 0) {
        return [];
      }
      const first = offenders[0]!;
      const tools = [...new Set(offenders.flatMap((entry) => entry.missing))];
      const names = tools.map((toolchain) => labels[toolchain]).join(", ");
      return [
        buildDiagnostic(workflow, meta, first.cacheStep.usesNode ?? first.cacheStep.node, {
          message: `Job "${job.id}" sets up the Namespace cache before ${names} is available.`,
          why: `Namespace documents that a package-manager or toolchain cache mode requires the executable to be installed before nscloud-cache-action runs; otherwise the step fails. This job sets up ${names} only after the cache step.`,
          suggestion: `Move the ${names} setup before the Namespace cache action. Keep the cache modes, versions and all other steps unchanged.`,
          measurementHint:
            "Confirm the cache step no longer fails on a fresh run and that the setup, install, build and test steps still succeed in the same order.",
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}" and move only the ${names} setup step(s) before the Namespace cache action. Preserve cache modes, paths, versions, publication and any intentionally cache-first setup such as Nix or Mise.`,
          score: 62,
        }),
      ];
    });
  },
};
