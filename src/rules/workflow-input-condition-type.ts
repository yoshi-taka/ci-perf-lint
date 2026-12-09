import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { WorkflowDocument } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { conditionSites } from "./shared/condition-sites.ts";
import { classifyComparisonLiteral } from "./shared/ci-condition-literals.ts";
import {
  workflowInputConditionIsBroken,
  type DeclaredInputType,
  type InputUsage,
} from "./shared/workflow-input-condition-decision.ts";

const meta = {
  id: "workflow-input-condition-type",
  severity: "warning",
  confidence: "high",
  docsPath: "docs/rules/workflow-input-condition-type.md",
} satisfies RuleMeta;

const inputReference = /\b(github\.event\.)?inputs\.([A-Za-z_][\w-]*)\b/g;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function declaredInputTypes(workflow: WorkflowDocument): Map<string, DeclaredInputType> {
  const types = new Map<string, DeclaredInputType>();
  const on = workflow.on;
  if (!isRecord(on)) {
    return types;
  }

  for (const eventName of ["workflow_call", "workflow_dispatch"]) {
    const event = on[eventName];
    if (!isRecord(event) || !isRecord(event.inputs)) {
      continue;
    }
    for (const [name, raw] of Object.entries(event.inputs)) {
      const declared =
        isRecord(raw) && typeof raw.type === "string" ? raw.type.toLowerCase() : undefined;
      const type: DeclaredInputType =
        declared === "boolean" || declared === "number" || declared === "string"
          ? declared
          : eventName === "workflow_dispatch"
            ? "string"
            : "unknown";
      if (!types.has(name)) {
        types.set(name, type);
      }
    }
  }
  return types;
}

function classifyUsage(condition: string, referenceEnd: number): InputUsage {
  const after = condition.slice(referenceEnd);
  const comparison = /^\s*(?:==|!=)\s*(.+)$/.exec(after);
  if (!comparison) {
    return "bare";
  }

  const token = /^('(?:[^']*)'|"(?:[^"]*)"|true\b|false\b|\d+(?:\.\d+)?)/i.exec(
    comparison[1]!.trim(),
  );
  if (!token) {
    return "other";
  }
  const raw = token[1]!;
  if (/^\d/.test(raw)) {
    return "number-literal";
  }

  switch (classifyComparisonLiteral(raw)) {
    case "string-true":
    case "string-false":
      return "string-literal";
    case "boolean-true":
    case "boolean-false":
      return "boolean-literal";
    default:
      return "other";
  }
}

interface InputMismatch {
  name: string;
  type: DeclaredInputType;
  viaEventInputs: boolean;
}

export const workflowInputConditionTypeRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    const types = declaredInputTypes(workflow);
    if (types.size === 0) {
      return [];
    }

    const diagnostics: Diagnostic[] = [];
    for (const job of workflow.jobs) {
      const mismatches: InputMismatch[] = [];
      let anchor: typeof job.ifNode | undefined;

      for (const site of conditionSites(job)) {
        for (const match of site.text.matchAll(inputReference)) {
          const name = match[2]!;
          const type = types.get(name);
          if (!type || type === "unknown") {
            continue;
          }
          const usage = classifyUsage(site.text, match.index + match[0].length);
          if (
            !workflowInputConditionIsBroken({
              declaredType: type,
              usage,
              viaEventInputs: match[1] !== undefined,
            })
          ) {
            continue;
          }
          anchor ??= site.node;
          mismatches.push({ name, type, viaEventInputs: match[1] !== undefined });
        }
      }

      if (mismatches.length === 0) {
        continue;
      }

      const details = [
        ...new Set(
          mismatches.map((mismatch) => {
            if (mismatch.viaEventInputs) {
              return `"${mismatch.name}" (${mismatch.type}) read through github.event.inputs`;
            }
            if (mismatch.type === "boolean") {
              return `"${mismatch.name}" (boolean) compared with a string literal`;
            }
            return `"${mismatch.name}" (string) compared with an unquoted boolean`;
          }),
        ),
      ];

      diagnostics.push(
        buildDiagnostic(workflow, meta, anchor ?? job.node, {
          message: `Job "${job.id}" misuses typed workflow inputs: ${details.join("; ")}.`,
          why: "`github.event.inputs` converts every value to a string, and comparing a Boolean with a quoted string coerces both sides to numbers: 'true' becomes NaN, so the comparison is false regardless of the input. A bare string input is truthy even when its text is \"false\".",
          suggestion:
            "Read values from `inputs` and compare within the declared type: `if: inputs.flag` or `== true` for booleans, `== 'true'` for strings. Do not test `github.event.inputs.<boolean>` directly.",
          measurementHint:
            "Toggle the input true and false and confirm the guarded job or step follows the value instead of always running or always skipping.",
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}". Switch github.event.inputs references to inputs, and make each comparison match the declared input type. Keep the workflow_call / workflow_dispatch input declarations unchanged.`,
          score: 52,
        }),
      );
    }

    return diagnostics;
  },
};
