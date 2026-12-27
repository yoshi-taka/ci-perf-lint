import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { WorkflowDocument, WorkflowJob, WorkflowStep } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { shellInvocations } from "./shared/shell-invocations.ts";
import { stepIsStaticallyDisabled } from "./shared/workflow-jobs.ts";
import { githubEnvironmentDeclarations } from "./shared/shell-environment-evidence.ts";
import { workflowStepEnv } from "./shared/workflow-command-context.ts";

const meta = {
  id: "vcpkg-install-without-binary-cache",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/vcpkg-install-without-binary-cache.md",
} satisfies RuleMeta;

function isVcpkgTool(word: string): boolean {
  const base = word.replace(/\\/g, "/").split("/").pop()?.toLowerCase() ?? "";
  return base === "vcpkg" || base === "vcpkg.exe";
}

function vcpkgInstallArgs(words: string[]): string[] | undefined {
  if (!isVcpkgTool(words[0] ?? "")) {
    return undefined;
  }
  let index = 1;
  while (index < words.length && words[index]!.startsWith("-")) {
    index += ["--triplet", "--vcpkg-root", "--overlay-ports"].includes(words[index]!) ? 2 : 1;
  }
  return words[index] === "install" ? words.slice(index + 1) : undefined;
}

function hasBinarySourceArg(args: string[]): boolean {
  return args.some(
    (arg) =>
      arg === "--binarysource" ||
      arg.startsWith("--binarysource=") ||
      arg === "--x-binarysource" ||
      arg.startsWith("--x-binarysource="),
  );
}

function hasBinarySourceEnv(env: Record<string, unknown>): boolean {
  return Object.entries(env).some(
    ([key, value]) =>
      key.toUpperCase() === "VCPKG_BINARY_SOURCES" &&
      typeof value === "string" &&
      value.trim().length > 0,
  );
}

function stepCachesVcpkg(step: WorkflowStep): boolean {
  const uses = (step.uses ?? "").toLowerCase();
  if (uses.includes("vcpkg")) {
    return true;
  }
  if (!uses.startsWith("actions/cache")) {
    return false;
  }
  const path = step.with?.path;
  return typeof path === "string" && /vcpkg/i.test(path);
}

type InstallEntry = { step: WorkflowStep; index: number; args: string[] };

function stepWritesVcpkgBinarySource(step: WorkflowStep): string | undefined {
  for (const [name, value] of githubEnvironmentDeclarations(step.run ?? "")) {
    if (name.toUpperCase() === "VCPKG_BINARY_SOURCES") {
      return value;
    }
  }
  return undefined;
}

function jobFindings(
  workflow: WorkflowDocument,
  job: WorkflowJob,
  entries: InstallEntry[],
): Diagnostic[] {
  const entriesByIndex = new Map<number, InstallEntry[]>();
  for (const entry of entries) {
    const list = entriesByIndex.get(entry.index) ?? [];
    list.push(entry);
    entriesByIndex.set(entry.index, list);
  }
  const uncached: InstallEntry[] = [];
  let persistedBinarySource = false;
  for (const [index, step] of job.steps.entries()) {
    const stepEntries = entriesByIndex.get(index);
    if (stepEntries) {
      const env = workflowStepEnv(workflow, job, step);
      const hasSource = hasBinarySourceEnv(env) || persistedBinarySource;
      for (const entry of stepEntries) {
        if (!hasSource && !hasBinarySourceArg(entry.args)) {
          uncached.push(entry);
        }
      }
    }
    if (!stepIsStaticallyDisabled(step)) {
      const declaration = stepWritesVcpkgBinarySource(step);
      if (declaration !== undefined) {
        persistedBinarySource = declaration.trim().length > 0;
      }
    }
  }
  const first = uncached[0];
  if (!first) {
    return [];
  }
  if (
    job.steps
      .slice(0, first.index)
      .some((step) => !stepIsStaticallyDisabled(step) && stepCachesVcpkg(step))
  ) {
    return [];
  }

  const labels = uncached.map(({ index }) => `#${index + 1}`).join(", ");
  return [
    buildDiagnostic(workflow, meta, first.step.runNode ?? first.step.node, {
      message: `Job "${job.id}" runs vcpkg install at steps ${labels} without a vcpkg binary cache.`,
      why: "Without a binary cache, vcpkg rebuilds dependencies from source on every job. Hosted runners start clean, so the work repeats even when the same packages were built in an earlier run.",
      suggestion:
        "Configure VCPKG_BINARY_SOURCES (or pass --binarysource) for a filesystem or NuGet-backed cache, restore it with actions/cache before vcpkg install, or use a vcpkg setup action that handles caching.",
      measurementHint:
        "Compare the vcpkg step duration with a cold and a warm binary cache, and check the cache size and restore time.",
      aiHandoff: `Review ${workflow.relativePath} job "${job.id}" which runs vcpkg install at steps ${labels}. Add a binary cache source and an actions/cache restore before the install, preserving the existing triplets and package list.`,
      score: 58,
    }),
  ];
}

export const vcpkgInstallWithoutBinaryCacheRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext): Diagnostic[] {
    const findings: Diagnostic[] = [];

    for (const job of workflow.jobs) {
      if (job.usesReusableWorkflow) {
        continue;
      }
      const entries: InstallEntry[] = [];
      for (const [index, step] of job.steps.entries()) {
        if (stepIsStaticallyDisabled(step)) {
          continue;
        }
        for (const words of shellInvocations(step.run ?? "", false)) {
          const args = vcpkgInstallArgs(words);
          if (args) {
            entries.push({ step, index, args });
          }
        }
      }
      if (entries.length > 0) {
        findings.push(...jobFindings(workflow, job, entries));
      }
    }

    return findings;
  },
};
