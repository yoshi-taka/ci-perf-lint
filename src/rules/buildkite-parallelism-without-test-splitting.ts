import type { RuleContext } from "../rule-engine.ts";
import type { RuleMeta } from "../types.ts";
import type { PipelineDocument, PipelineStep } from "../buildkite-workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { traceCommandReferences } from "./shared/command-reference-tracing.ts";
import { buildkiteParallelismSeverity } from "./shared/buildkite-parallelism-decision.ts";

const meta = {
  id: "buildkite-parallelism-without-test-splitting",
  severity: "warning",
  confidence: "high",
  docsPath: "docs/rules/buildkite-parallelism-without-test-splitting.md",
  scope: "buildkite",
} satisfies RuleMeta;

// Buildkite exposes the leg index and count to the command; common splitters
// read them (or their own equivalents) instead.
const SPLIT_SIGNAL =
  /BUILDKITE_PARALLEL_JOB|BUILDKITE_PARALLEL_JOB_COUNT|\bbktec\b|knapsack|--shard[= ]|--splits?\b|parallel_tests|circleci\s+tests\s+split/i;
const SPLIT_PLUGIN = /split|knapsack|bktec|parallel/i;

function stepCommandText(step: PipelineStep): string {
  return [step.command ?? "", ...(step.commands ?? [])].join("\n");
}

function stepLooksSkipped(step: PipelineStep): boolean {
  return step.skip === true || (typeof step.skip === "string" && step.skip.trim() === "true");
}

function pluginText(step: PipelineStep): string {
  return JSON.stringify(step.plugins ?? []);
}

function pluginMaySplit(step: PipelineStep): boolean {
  return (step.plugins ?? []).some((plugin) =>
    Object.keys(plugin).some((name) => SPLIT_PLUGIN.test(name)),
  );
}

export const buildkiteParallelismWithoutTestSplittingRule = {
  meta,
  async check(doc: PipelineDocument, context: RuleContext) {
    const findings: ReturnType<typeof buildDiagnostic>[] = [];

    for (const step of doc.steps) {
      if (
        step.isWait ||
        step.isBlock ||
        step.isTrigger ||
        step.isGroup ||
        stepLooksSkipped(step) ||
        typeof step.parallelism !== "number" ||
        step.parallelism < 2
      ) {
        continue;
      }

      const visibleText = `${stepCommandText(step)}\n${pluginText(step)}`;
      if (SPLIT_SIGNAL.test(visibleText) || pluginMaySplit(step)) {
        continue;
      }

      let tracedText = visibleText;
      // A plugin-provided command is not traced here, so do not claim it is
      // visibly unsplit.
      let opaqueCommand =
        stepCommandText(step).trim().length === 0 && (step.plugins?.length ?? 0) > 0;
      for (const command of [step.command ?? "", ...(step.commands ?? [])]) {
        if (!command) {
          continue;
        }
        const trace = await traceCommandReferences(command, context.scanContext);
        tracedText += `\n${trace.text}`;
        if (trace.delegates || trace.unresolved) {
          opaqueCommand = true;
        }
      }
      if (SPLIT_SIGNAL.test(tracedText)) {
        continue;
      }

      const agents = step.parallelism;
      const severity = buildkiteParallelismSeverity({
        parallel: true,
        splitSignal: false,
        opaqueCommand,
      });
      if (severity === "none") {
        continue;
      }

      const label = step.label ?? step.key ?? "step";
      findings.push(
        buildDiagnostic(doc, meta, step.parallelismNode ?? step.commandNode ?? step.node, {
          severity,
          confidence: opaqueCommand ? "low" : undefined,
          message: `Step "${label}" uses parallelism: ${agents}. Each of the ${agents} agents repeats the same command.`,
          why: `Buildkite starts ${agents} identical jobs for this step. Without reading BUILDKITE_PARALLEL_JOB / BUILDKITE_PARALLEL_JOB_COUNT or a test splitter, every agent runs the full command and the agent cost multiplies by ${agents}.`,
          suggestion:
            "Remove parallelism for this step, or split the work so each agent handles a distinct shard (for example by passing `--shard=$((BUILDKITE_PARALLEL_JOB + 1))/$BUILDKITE_PARALLEL_JOB_COUNT` or using a duration-based splitter).",
          measurementHint:
            "Compare total agent minutes, wall-clock time and the merged test report before and after removing or sharding parallelism.",
          aiHandoff: `Review ${doc.relativePath} step "${label}". If the command does not divide work across BUILDKITE_PARALLEL_JOB legs, remove parallelism or add explicit sharding. Verify the same tests still run exactly once.`,
          score: opaqueCommand ? 50 : 64,
        }),
      );
    }

    return findings;
  },
};
