import type { RuleContext } from "../rule-engine.ts";
import type { RuleMeta } from "../types.ts";
import type { WorkflowDocument, WorkflowJob } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { stepHasRubyWorkflowEvidence } from "./shared/rails-commands.ts";

const meta = {
  id: "prefer-ruby-3-yjit",
  severity: "warning",
  confidence: "high",
  docsPath: "docs/rules/prefer-ruby-3-yjit.md",
} satisfies RuleMeta;

function parseRubyVersion(value: string): { major: number; minor: number } | undefined {
  const match = value.match(/(\d+)\.(\d+)/);
  if (!match) {
    return undefined;
  }
  return { major: Number(match[1]), minor: Number(match[2]) };
}

interface JobRubyRuntime {
  spec: string;
  major: number;
  minor: number;
}

/** setup-ruby's own version wins per job; dynamic values stay unknown instead of guessed. */
function jobRubyRuntime(job: WorkflowJob): JobRubyRuntime | "unknown" | undefined {
  for (const step of job.steps) {
    const uses = step.uses?.toLowerCase() ?? "";
    if (!uses.startsWith("ruby/setup-ruby@")) {
      continue;
    }
    const raw = step.with?.["ruby-version"];
    if (raw === undefined || raw === null || raw === "") {
      return undefined;
    }
    if (typeof raw !== "string" && typeof raw !== "number") {
      return "unknown";
    }
    const spec = String(raw);
    if (spec.includes("${{") || spec.includes("$")) {
      return "unknown";
    }
    const parsed = parseRubyVersion(spec);
    return parsed ? { spec, ...parsed } : undefined;
  }
  return undefined;
}

export const preferRuby3YjitRule = {
  meta,
  check(workflow: WorkflowDocument, context: RuleContext) {
    const { rubyVersionSpec, rubyMajor, rubyMinor } = context.repository.frameworks;

    if (!rubyVersionSpec || rubyMajor === undefined || rubyMinor === undefined) {
      return [];
    }

    return workflow.jobs
      .filter((job) => !job.usesReusableWorkflow && job.steps.some(stepHasRubyWorkflowEvidence))
      .flatMap((job) => {
        const override = jobRubyRuntime(job);
        if (override === "unknown") {
          return [];
        }
        const runtime = override ?? {
          spec: rubyVersionSpec,
          major: rubyMajor,
          minor: rubyMinor,
        };

        if (runtime.major > 3 || (runtime.major === 3 && runtime.minor >= 3)) {
          return [];
        }

        if (runtime.major < 3 || (runtime.major === 3 && runtime.minor < 2)) {
          return [];
        }

        return [
          buildDiagnostic(workflow, meta, job.idNode ?? job.node, {
            message: `Job "${job.id}" runs on Ruby ${runtime.spec}, below the 3.4 YJIT milestone.`,
            why: "YJIT became production-ready in Ruby 3.2. Ruby 3.3's YJIT is roughly 13% faster than 3.2's, and Ruby 3.4 is another 5-7% faster with lower memory use. With YJIT enabled, Ruby code in CI typically runs 30-60% faster. YJIT is opt-in at the Ruby level (`--yjit` or `RUBY_YJIT_ENABLE=1`), but Rails 7.2+ enables it by default on Ruby 3.3+.",
            suggestion:
              "Upgrade Ruby from the current version to at least 3.4.x and enable YJIT (`--yjit` or `RUBY_YJIT_ENABLE=1`); Rails 7.2+ enables it automatically on Ruby 3.3+.",
            measurementHint:
              "Compare test suite wall-clock time on Ruby 3.2 vs 3.4 with YJIT enabled.",
            aiHandoff: `Review ${workflow.relativePath} job "${job.id}" and the repository Ruby version. If compatibility allows, upgrade Ruby from ${runtime.spec} to at least 3.4.x and enable YJIT for a significant CI performance improvement. If the app uses Rails 7.2+ on Ruby 3.3+, YJIT is already enabled by default.`,
            score: 60,
          }),
        ];
      });
  },
};
