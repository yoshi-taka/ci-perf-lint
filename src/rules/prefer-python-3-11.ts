import type { Node } from "../yaml/index.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { Diagnostic } from "../types.ts";
import type { WorkflowDocument, WorkflowJob } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import {
  preferPython311MeasurementHint,
  preferPython311Meta as meta,
  preferPython311Suggestion,
  preferPython311Why,
  pythonVersionIsBelow311,
} from "./shared/python-versions.ts";

interface Offender {
  node: Node | undefined;
  version: string;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function pushMatrixValue(value: unknown, out: string[]): void {
  if (Array.isArray(value)) {
    for (const entry of value) {
      pushMatrixValue(entry, out);
    }
  } else if (typeof value === "string" || typeof value === "number") {
    out.push(String(value));
  }
}

function matrixKeyFromExpression(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const dot = value.match(/^\$\{\{\s*matrix\.([A-Za-z_][\w-]*)\s*\}\}$/i);
  if (dot) {
    return dot[1];
  }
  const bracket = value.match(/^\$\{\{\s*matrix\[\s*["']([^"']+)["']\s*\]\s*\}\}$/i);
  return bracket?.[1];
}

/** Resolve the matrix keys this job's setup-python steps actually read. */
function matrixKeysForJob(job: WorkflowJob): string[] {
  const keys = new Set<string>();
  for (const step of job.steps) {
    const uses = step.uses?.toLowerCase() ?? "";
    if (!uses.startsWith("actions/setup-python@")) {
      continue;
    }
    const key = matrixKeyFromExpression(step.with?.["python-version"]);
    if (key) {
      keys.add(key);
    }
  }
  return keys.size > 0 ? [...keys] : ["python-version"];
}

function readMatrixPythonVersions(matrix: unknown, keys: readonly string[], out: string[]): void {
  const record = asRecord(matrix);
  if (!record) {
    return;
  }

  for (const key of keys) {
    pushMatrixValue(record[key], out);
  }

  const includes = record.include;
  if (Array.isArray(includes)) {
    for (const entry of includes) {
      const includeRecord = asRecord(entry);
      for (const key of keys) {
        pushMatrixValue(includeRecord?.[key], out);
      }
    }
  }
}

function isBelow311(version: string): boolean {
  const match = version.match(/(\d+)\.(\d+)/);
  if (!match) {
    return false;
  }
  return pythonVersionIsBelow311(Number(match[1]), Number(match[2]));
}

function collectJobOffenders(job: WorkflowJob): Offender[] {
  const offenders: Offender[] = [];

  for (const step of job.steps) {
    const uses = step.uses?.toLowerCase() ?? "";
    if (!uses.startsWith("actions/setup-python@")) {
      continue;
    }
    const raw = step.with?.["python-version"];
    if ((typeof raw === "string" || typeof raw === "number") && isBelow311(String(raw))) {
      offenders.push({ node: step.usesNode ?? step.node, version: String(raw) });
    }
  }

  const matrixKeys = matrixKeysForJob(job);
  const matrixVersions: string[] = [];
  const strategy = asRecord(job.raw.strategy);
  readMatrixPythonVersions(strategy?.matrix, matrixKeys, matrixVersions);
  // Mixed old/new runtime matrices preserve compatibility coverage, not a tooling pin.
  const hasModernMatrixVersion = matrixVersions.some((version) => {
    const match = version.match(/^(\d+)\.(\d+)/);
    return match !== null && !pythonVersionIsBelow311(Number(match[1]), Number(match[2]));
  });
  if (hasModernMatrixVersion) {
    return offenders;
  }
  for (const version of matrixVersions) {
    if (isBelow311(version)) {
      offenders.push({ node: job.idNode ?? job.node, version });
    }
  }

  return offenders;
}

export const preferPython311Rule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    const findings: Diagnostic[] = [];

    for (const job of workflow.jobs) {
      if (job.usesReusableWorkflow) {
        continue;
      }

      const offenders = collectJobOffenders(job);
      if (offenders.length === 0) {
        continue;
      }

      const versions = [...new Set(offenders.map((offender) => offender.version))];
      findings.push(
        buildDiagnostic(workflow, meta, offenders[0]!.node, {
          message: `Job "${job.id}" runs Python below 3.11 (${versions.join(", ")}).`,
          why: preferPython311Why,
          suggestion: preferPython311Suggestion,
          measurementHint: preferPython311MeasurementHint,
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}" and consider Python 3.11+ for tooling that does not require an older runtime. Preserve supported-version compatibility tests and requires-python; compare total job time and confirm tests still pass.`,
          score: 54,
        }),
      );
    }

    return findings;
  },
};
