import path from "node:path";
import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RepositoryDiagnosticContext } from "./collector-types.ts";
import { collectCommandEntries } from "../rules/shared/any-step.ts";
import { lineColumnForIndex } from "../rules/shared/command-patterns.ts";
import { shellInvocations } from "../rules/shared/shell-invocations.ts";
import { toolInvocations, invocationOperands } from "../rules/shared/tool-command-evidence.ts";
import { workflowHasUnmodeledShell } from "../rules/shared/workflow-command-context.ts";
import {
  alternativePythonTypeCheckers,
  mypyCheckConfig,
  pythonTypeCheckerInvocations,
} from "../rules/shared/python-type-checker-commands.ts";
import {
  customMypyConfigBlocks,
  hasTypeCheckerCompatibilityBlocker,
} from "./python-type-checker-compatibility.ts";
import { buildRepositoryDiagnostic } from "./diagnostics.ts";

const meta = {
  id: "consider-faster-python-type-checker",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/consider-faster-python-type-checker.md",
} satisfies RuleMeta;

function installsAlternative(text: string): boolean {
  return [...shellInvocations(text, false), ...shellInvocations(text)].some((words) => {
    const [tool, action, task] = words;
    const start =
      ["pip", "pip3"].includes(tool ?? "") && action === "install"
        ? 2
        : tool === "uv" && action === "pip" && task === "install"
          ? 3
          : tool === "uv" && action === "tool" && task === "install"
            ? 3
            : ["uv", "poetry", "pipenv"].includes(tool ?? "") &&
                ["add", "install"].includes(action ?? "")
              ? 2
              : 0;
    if (!start) {
      return false;
    }
    const operands = invocationOperands(
      ["install", ...words.slice(start)],
      ["--index-url", "--extra-index-url", "--target", "-t", "--group", "--directory"],
    );
    return operands.some((word) =>
      alternativePythonTypeCheckers.some((name) =>
        new RegExp(`^${name}(?:[<>=!~@;\\[]|$)`, "i").test(word),
      ),
    );
  });
}

export async function collectConsiderFasterPythonTypeCheckerDiagnostics(
  context: RepositoryDiagnosticContext,
): Promise<Diagnostic[]> {
  const candidates: {
    document: NonNullable<RepositoryDiagnosticContext["documents"]>[number];
    entry: ReturnType<typeof collectCommandEntries>[number];
    config?: string;
  }[] = [];
  for (const document of context.documents ?? context.workflows) {
    for (const entry of collectCommandEntries(document)) {
      if (document.kind === "github-actions") {
        const job = document.jobs.find((item) => item.id === entry.jobName);
        const step = job?.steps.find((item) => item.runNode === entry.node);
        if (!job || !step || workflowHasUnmodeledShell(document, job, step)) {
          continue;
        }
      }
      const calls = pythonTypeCheckerInvocations(entry.text);
      if (
        calls.some(([tool]) => tool !== "mypy") ||
        installsAlternative(entry.text) ||
        toolInvocations(entry.text).some(([tool]) =>
          alternativePythonTypeCheckers.some((checker) => tool === checker),
        )
      ) {
        return [];
      }
      if (
        shellInvocations(entry.text, false).some(([tool]) =>
          ["cd", "pushd", "popd"].includes(tool ?? ""),
        )
      ) {
        continue;
      }
      for (const words of calls) {
        const check = mypyCheckConfig(words);
        if (words[0] !== "mypy" || !check) {
          continue;
        }
        candidates.push({ document, entry, ...check });
      }
    }
  }
  // No shared Python gate: a bare `mypy src` is sufficient evidence on every CI.
  if (candidates.length === 0 || (await hasTypeCheckerCompatibilityBlocker(context.scanContext))) {
    return [];
  }
  for (const { entry, config } of candidates) {
    const cwd = entry.workingDirectory ?? ".";
    if (/[$`]|__shell_substitution__/.test(cwd)) {
      continue;
    }
    const relativeCwd = path.relative(context.repoRoot, path.resolve(context.repoRoot, cwd));
    if (relativeCwd.startsWith("..") || path.isAbsolute(relativeCwd)) {
      continue;
    }
    if (config !== undefined && (await customMypyConfigBlocks(context.scanContext, cwd, config))) {
      return [];
    }
  }
  for (const { document, entry } of candidates) {
    const cwd = entry.workingDirectory ?? ".";
    const relativeCwd = path.relative(context.repoRoot, path.resolve(context.repoRoot, cwd));
    if (
      /[$`]|__shell_substitution__/.test(cwd) ||
      relativeCwd.startsWith("..") ||
      path.isAbsolute(relativeCwd)
    ) {
      continue;
    }
    const location = lineColumnForIndex(document.source ?? "", entry.node?.range?.[0] ?? 0);
    return [
      buildRepositoryDiagnostic(
        { ...context.repository, primaryWorkflowPath: document.relativePath },
        meta,
        {
          location: { path: document.relativePath, ...location },
          message:
            "CI runs mypy without a detected mypy plugin or alternative Python type checker.",
          why: "ty, Pyright and Pyrefly offer alternative type-checking engines with potential CI speed and memory benefits. Static evidence does not establish that this job is slow or that another checker is faster on this project.",
          suggestion:
            "Evaluate ty (Astral), Pyright (Microsoft), or Pyrefly (Meta) alongside mypy. Keep the same checked files and review differences in inference, strictness, stubs, ignores and framework support before choosing a checker.",
          measurementHint:
            "Compare wall-clock time and peak memory on the same runner, dependencies and checked files, including the current mypy cache/worker settings. Review added and missing diagnostics; do not compare reduced coverage.",
          aiHandoff: `Review ${document.relativePath} and trial ty, Pyright or Pyrefly alongside mypy in a branch. Preserve the existing required check and checked-file coverage. Compare time, peak memory and diagnostic differences; mypy configuration and plugins are not drop-in compatible. Do not remove mypy, suppress errors in bulk, or change CI gates until compatibility is validated.`,
          score: 35,
        },
      ),
    ];
  }
  return [];
}
