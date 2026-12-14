import type { RuleMeta, SuggestedEdit } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import { getScalarString, type WorkflowDocument, type WorkflowStep } from "../workflow.ts";
import type { Node } from "../yaml/index.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { ghaCacheEntries, shouldFlagUnmatchedCacheExport } from "./shared/docker-gha-cache.ts";
import {
  editPath,
  editText,
  insertAfterLine,
  lineIndent,
  nodeRange,
} from "./shared/suggested-edits.ts";
import { jobIsStaticallyDisabled, stepIsStaticallyDisabled } from "./shared/workflow-jobs.ts";

const meta = {
  id: "docker-cache-export-without-import",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/docker-cache-export-without-import.md",
} satisfies RuleMeta;

function isBuildAction(step: WorkflowStep): boolean {
  return /^(?:docker|useblacksmith)\/build-push-action@/i.test(step.uses ?? "");
}

interface ExportEntry {
  step: WorkflowStep;
  jobId: string;
  scope: string;
  key: string;
  hasBackendIdentity: boolean;
}

export const dockerCacheExportWithoutImportRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    const exports: ExportEntry[] = [];
    const imports = new Set<string>();

    for (const job of workflow.jobs) {
      if (jobIsStaticallyDisabled(job)) {
        continue;
      }
      for (const step of job.steps) {
        if (!isBuildAction(step) || stepIsStaticallyDisabled(step)) {
          continue;
        }
        for (const entry of ghaCacheEntries(step.with?.["cache-from"])) {
          imports.add(entry.key);
        }
        for (const entry of ghaCacheEntries(step.with?.["cache-to"])) {
          exports.push({
            step,
            jobId: job.id,
            scope: entry.scope,
            key: entry.key,
            hasBackendIdentity: entry.hasBackendIdentity,
          });
        }
      }
    }

    const unmatched = exports.filter((entry) =>
      shouldFlagUnmatchedCacheExport({ exported: true, imported: imports.has(entry.key) }),
    );
    const first = unmatched[0];
    if (!first) {
      return [];
    }

    const scopes = [...new Set(unmatched.map((entry) => entry.scope))];
    const jobs = [...new Set(unmatched.map((entry) => entry.jobId))];

    const edits: SuggestedEdit[] = [];
    // Backend identity parameters (repository/url/url_v2/version) cannot be copied
    // safely: repository is export-only, and a partial copy leaves the warning.
    if (unmatched.length === 1 && !first.hasBackendIdentity && first.step.withNode) {
      const text = editText(workflow, first.step.withNode);
      const items = first.step.withNode.items;
      // Adding a second cache-from key would duplicate the YAML key.
      const hasCacheFrom = items.some((item) => getScalarString(item.key) === "cache-from");
      const startOffset = hasCacheFrom
        ? undefined
        : nodeRange(items[0]?.key as Node | undefined)?.start;
      const lastItem = items.at(-1);
      const endOffset =
        nodeRange(lastItem?.value as Node | undefined)?.end ??
        nodeRange(lastItem?.key as Node | undefined)?.end;
      // A flow-style `with: {...}` has no line to insert into; a line-based
      // insertion would land outside the map.
      const flowStyle =
        text !== undefined &&
        startOffset !== undefined &&
        /[[{]/.test(text.slice(text.lastIndexOf("\n", startOffset - 1) + 1, startOffset));
      if (
        text !== undefined &&
        startOffset !== undefined &&
        endOffset !== undefined &&
        !flowStyle
      ) {
        const edit = insertAfterLine(
          text,
          endOffset,
          lineIndent(text, startOffset),
          `cache-from: type=gha,scope=${first.scope}`,
          editPath(workflow, first.step.withNode),
        );
        if (edit) {
          edits.push(edit);
        }
      }
    }

    const diagnostic = buildDiagnostic(
      workflow,
      meta,
      first.step.withNode ?? first.step.usesNode ?? first.step.node,
      {
        message: `Docker cache is exported to GHA scope ${scopes.map((scope) => `"${scope}"`).join(", ")} but never imported in this workflow (${jobs.join(", ")}).`,
        why: "A cache-to export uploads layers that this workflow never reads back, because no cache-from entry matches the same backend namespace and scope. Every run pays the upload cost without a cache hit.",
        suggestion:
          "Add a matching `cache-from: type=gha,scope=<name>` to the build, or remove `cache-to` when the cache is not shared with another workflow.",
        measurementHint:
          "Compare build time and cache upload volume with and without the export; an unmatched export shows upload cost and no restored layers.",
        aiHandoff: `Review ${workflow.relativePath}. Match every cache-to GHA scope with a cache-from entry using the same scope and backend namespace, or drop the export. Do not change Dockerfile layers while fixing the cache wiring.`,
        score: 55,
      },
    );
    if (edits.length > 0) {
      diagnostic.edits = edits;
    }
    return [diagnostic];
  },
};
