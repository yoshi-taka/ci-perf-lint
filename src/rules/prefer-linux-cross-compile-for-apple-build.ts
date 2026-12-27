import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { WorkflowDocument, WorkflowJob, WorkflowStep } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { shouldFlagAppleCrossCompileOnMacos } from "./shared/apple-cross-compile-decision.ts";
import { cargoCommandWords } from "./shared/cargo-command.ts";
import { hasShellInputDocument } from "./shared/command-patterns.ts";
import { expandMatrixCombinations } from "./shared/matrix-expansion.ts";
import { isStandardHostedLabelList } from "./shared/runs-on-facts.ts";
import { runsOnForms } from "./shared/runs-on-forms.ts";
import { stepHasKnownRunnerShell } from "./shared/runner-execution-context.ts";
import { shellInvocations } from "./shared/shell-invocations.ts";
import { workflowStepEnv } from "./shared/workflow-command-context.ts";
import {
  jobIsStaticallyDisabled,
  jobUsesContainer,
  stepIsStaticallyDisabled,
} from "./shared/workflow-jobs.ts";

const meta = {
  id: "prefer-linux-cross-compile-for-apple-build",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/prefer-linux-cross-compile-for-apple-build.md",
} satisfies RuleMeta;

const allowedActionPrefixes = [
  "actions/checkout@",
  "actions/setup-go@",
  "actions/setup-java@",
  "actions/setup-node@",
  "actions/setup-python@",
  "actions/download-artifact@",
  "actions/upload-artifact@",
  "actions/cache@",
  "actions/cache/restore@",
  "actions/cache/save@",
  "yoshi-taka/fast-cache-action@",
  "yoshi-taka/fast-cache-action/restore@",
  "yoshi-taka/fast-cache-action/save@",
  "astral-sh/setup-uv@",
  "oven-sh/setup-bun@",
  "pnpm/action-setup@",
  "dtolnay/rust-toolchain@",
  "actions-rs/toolchain@",
  "actions-rust-lang/setup-rust-toolchain@",
  "swatinem/rust-cache@",
] as const;

const neutralTools = new Set([
  ":",
  "[",
  "[[",
  "]",
  "]]",
  "basename",
  "cat",
  "cd",
  "chmod",
  "cp",
  "cut",
  "date",
  "dirname",
  "done",
  "echo",
  "esac",
  "export",
  "false",
  "fi",
  "grep",
  "head",
  "jq",
  "ln",
  "ls",
  "mkdir",
  "mktemp",
  "mv",
  "printf",
  "pwd",
  "readlink",
  "rm",
  "set",
  "sha256sum",
  "shasum",
  "sort",
  "tail",
  "tar",
  "test",
  "touch",
  "tr",
  "true",
  "uname",
  "unzip",
  "wc",
  "which",
  "}",
]);

const macSpecificPattern =
  /\b(?:altool|brew|codesign|ditto|dsymutil|hdiutil|install_name_tool|lipo|notarytool|otool|pkgbuild|plutil|productbuild|security|simctl|stapler|swift|swiftc|xcrun|xcodebuild|xcode-select|xctest|xcodes|simctl)\b|\.xcodeproj|\.xcworkspace|Package\.swift|\b(?:DEVELOPER_DIR|MACOSX_DEPLOYMENT_TARGET|SDKROOT)\b/i;

const appleTargetPattern =
  /^(?:aarch64|arm64e|arm64_32|armv7k|x86_64|i686)-apple-(?:darwin|macos|macosx|ios|tvos|watchos|visionos)(?:-(?:sim|simulator|macabi))?\d*(?:\.\d+)*$/i;

interface TargetFlag {
  readonly target: string;
  readonly label: string;
}

interface JobAnalysis {
  readonly buildOnly: boolean;
  readonly explicitAppleCrossTarget: boolean;
  readonly noMacSpecificWork: boolean;
  readonly noOpaqueExecution: boolean;
  readonly targetLabel?: string;
  readonly anchor?: WorkflowStep;
}

function isAllowedAction(uses: string): boolean {
  const action = uses.toLowerCase();
  return allowedActionPrefixes.some((prefix) => action.startsWith(prefix));
}

function runsOnlyOnStandardHostedMacos(job: WorkflowJob): boolean {
  const forms = runsOnForms(job);
  return (
    forms.length > 0 &&
    forms.every(
      (form) =>
        form.group === undefined &&
        form.labels.length > 0 &&
        isStandardHostedLabelList(form.labels) &&
        form.labels.some((label) => /^macos-/i.test(label)),
    )
  );
}

function argumentValue(words: readonly string[], name: string): string | undefined {
  for (let index = 0; index < words.length; index++) {
    const word = words[index]!;
    if (word === name) {
      return words[index + 1];
    }
    if (word.startsWith(`${name}=`)) {
      return word.slice(name.length + 1);
    }
  }
  return undefined;
}

function matrixValueCandidates(job: WorkflowJob, name: string): string[] {
  const strategy = job.raw.strategy;
  const matrix =
    strategy && typeof strategy === "object" && !Array.isArray(strategy)
      ? (strategy as Record<string, unknown>).matrix
      : undefined;
  const combos = expandMatrixCombinations(matrix);
  if (!combos) {
    return [];
  }
  const wanted = name.toLowerCase();
  const values: string[] = [];
  for (const combo of combos) {
    const key = Object.keys(combo).find((candidate) => candidate.toLowerCase() === wanted);
    const value = key === undefined ? undefined : combo[key];
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      values.push(String(value));
    }
  }
  return [...new Set(values)];
}

function shellAssignmentRawValues(run: string, name: string): string[] {
  const values: string[] = [];
  const pattern = new RegExp(`\\b${name}=(?:"([^"]*)"|'([^']*)'|([A-Za-z0-9_.-]+))`, "gi");
  for (const match of run.matchAll(pattern)) {
    const value = (match[1] ?? match[2] ?? match[3] ?? "").trim();
    if (value) {
      values.push(value);
    }
  }
  return values;
}

function resolveValueCandidates(
  raw: string,
  workflow: WorkflowDocument,
  job: WorkflowJob,
  step: WorkflowStep,
  seen: ReadonlySet<string> = new Set(),
): string[] {
  const value = raw.trim();
  if (!value) {
    return [];
  }
  const envExpression = /^\$\{\{\s*env\.([A-Za-z_]\w*)\s*\}\}$/i.exec(value);
  if (envExpression) {
    return resolveEnvCandidates(envExpression[1]!, workflow, job, step, seen);
  }
  const matrixExpression = /^\$\{\{\s*matrix\.([A-Za-z_][\w-]*)\s*\}\}$/i.exec(value);
  if (matrixExpression) {
    return matrixValueCandidates(job, matrixExpression[1]!);
  }
  if (value.includes("${{")) {
    return [];
  }
  const shellVariable = /^\$\{?([A-Za-z_]\w*)\}?$/.exec(value);
  if (shellVariable) {
    return resolveEnvCandidates(shellVariable[1]!, workflow, job, step, seen);
  }
  return value.includes("$") ? [] : [value];
}

function resolveEnvCandidates(
  name: string,
  workflow: WorkflowDocument,
  job: WorkflowJob,
  step: WorkflowStep,
  seen: ReadonlySet<string> = new Set(),
): string[] {
  const normalized = name.toLowerCase();
  if (seen.has(normalized)) {
    return [];
  }
  const nextSeen = new Set(seen);
  nextSeen.add(normalized);
  const values: string[] = [];
  const env = workflowStepEnv(workflow, job, step);
  for (const [key, value] of Object.entries(env)) {
    if (
      key.toLowerCase() === normalized &&
      (typeof value === "string" || typeof value === "number" || typeof value === "boolean")
    ) {
      values.push(...resolveValueCandidates(String(value), workflow, job, step, nextSeen));
    }
  }
  for (const assignment of shellAssignmentRawValues(step.run ?? "", name)) {
    values.push(...resolveValueCandidates(assignment, workflow, job, step, nextSeen));
  }
  return [...new Set(values)];
}

function rustTargetFlag(
  words: readonly string[],
  workflow: WorkflowDocument,
  job: WorkflowJob,
  step: WorkflowStep,
): TargetFlag | undefined {
  const raw = argumentValue(words, "--target");
  if (!raw) {
    return undefined;
  }
  const targets = resolveValueCandidates(raw, workflow, job, step);
  if (targets.length === 0 || targets.some((target) => !appleTargetPattern.test(target))) {
    return undefined;
  }
  return { target: targets[0]!, label: targets.join(", ") };
}

function bloodTargetFlag(
  words: readonly string[],
  workflow: WorkflowDocument,
  job: WorkflowJob,
  step: WorkflowStep,
): TargetFlag | undefined {
  const raw = argumentValue(words, "--target");
  if (!raw) {
    return undefined;
  }
  const targets = resolveValueCandidates(raw, workflow, job, step);
  if (
    targets.length === 0 ||
    targets.some(
      (target) =>
        !/^macos-(?:arm64|x64)$/i.test(target) &&
        !/^(?:aarch64|x86_64)-apple-darwin$/i.test(target),
    )
  ) {
    return undefined;
  }
  return { target: targets[0]!, label: targets.join(", ") };
}

function jobEnvValues(workflow: WorkflowDocument, job: WorkflowJob, name: string): string[] {
  const values: string[] = [];
  for (const step of job.steps) {
    values.push(...resolveEnvCandidates(name, workflow, job, step));
  }
  return [...new Set(values.map((value) => value.toLowerCase()))];
}

function isQualifyingGoBuild(
  workflow: WorkflowDocument,
  job: WorkflowJob,
  words: readonly string[],
): boolean {
  if (words[0] !== "go" || words[1] !== "build") {
    return false;
  }
  const goos = jobEnvValues(workflow, job, "GOOS");
  const cgo = jobEnvValues(workflow, job, "CGO_ENABLED");
  const goarch = jobEnvValues(workflow, job, "GOARCH");
  if (goos.length === 0 || goos.some((value) => value !== "darwin")) {
    return false;
  }
  if (cgo.length === 0 || cgo.some((value) => value !== "0")) {
    return false;
  }
  return goarch.length > 0 && goarch.every((value) => value === "amd64" || value === "arm64");
}

function goTargetLabel(workflow: WorkflowDocument, job: WorkflowJob): string {
  const arches = jobEnvValues(workflow, job, "GOARCH");
  return (arches.length > 0 ? arches : ["arm64"]).map((arch) => `darwin/${arch}`).join(", ");
}

function classifyInvocation(
  workflow: WorkflowDocument,
  job: WorkflowJob,
  step: WorkflowStep,
  words: readonly string[],
): { readonly kind: "neutral" | "blocked" | "qualifying"; readonly target?: TargetFlag } {
  const [tool, first, sub] = words;
  let action = first;
  if (!tool) {
    return { kind: "neutral" };
  }
  if (neutralTools.has(tool)) {
    return { kind: "neutral" };
  }
  if (tool === "go") {
    if (action === "build" && isQualifyingGoBuild(workflow, job, words)) {
      return {
        kind: "qualifying",
        target: { target: "darwin", label: goTargetLabel(workflow, job) },
      };
    }
    if (action === "mod" && sub === "download") {
      return { kind: "neutral" };
    }
    if (action === "version") {
      return { kind: "neutral" };
    }
    return { kind: "blocked" };
  }
  if (tool === "cargo") {
    const cargoWords = cargoCommandWords(words) ?? [];
    action = cargoWords[0];
    if (action === undefined) {
      return words.includes("--version") || words.includes("-V")
        ? { kind: "neutral" }
        : { kind: "blocked" };
    }
    if (action === "--version" || action === "-V") {
      return { kind: "neutral" };
    }
    if (action === "fetch" || action === "fmt") {
      return { kind: "neutral" };
    }
    if (action === "check" || action === "clippy" || action === "rustc") {
      if (argumentValue(words, "--target") === undefined) {
        return { kind: "blocked" };
      }
      const target = rustTargetFlag(words, workflow, job, step);
      return target ? { kind: "qualifying", target } : { kind: "neutral" };
    }
    return { kind: "blocked" };
  }
  if (tool === "rustup") {
    let index = 1;
    while (words[index]?.startsWith("+")) {
      index++;
    }
    action = words[index];
    const rustupSub = words[index + 1];
    if (
      (action === "target" && (rustupSub === "add" || rustupSub === "install")) ||
      (action === "component" && rustupSub === "add") ||
      action === "show" ||
      action === "update" ||
      (action === "toolchain" && rustupSub === "install") ||
      (action === "default" && rustupSub !== undefined) ||
      (action === "override" && rustupSub === "set")
    ) {
      return { kind: "neutral" };
    }
    if (action === "--version" || action === "-V") {
      return { kind: "neutral" };
    }
    return { kind: "blocked" };
  }
  if (tool === "rustc") {
    return words.slice(1).every((word) => word === "--version" || word === "-V")
      ? { kind: "neutral" }
      : { kind: "blocked" };
  }
  if (tool === "blood") {
    if (action === "build") {
      const target = bloodTargetFlag(words, workflow, job, step);
      return target ? { kind: "qualifying", target } : { kind: "neutral" };
    }
    if (action === "pkg" && sub === "fetch") {
      return { kind: "neutral" };
    }
    return { kind: "blocked" };
  }
  return { kind: "blocked" };
}

function tokenizeRunCommands(run: string): string[][] {
  const expressions: string[] = [];
  const normalized = run.replace(/\$\{\{[\s\S]*?\}\}/g, (match) => {
    const placeholder = `__APL_EXPR_${expressions.length}__`;
    expressions.push(match);
    return placeholder;
  });
  return shellInvocations(normalized).map((words) =>
    words.map((word) => {
      let restored = word;
      for (let index = 0; index < expressions.length; index++) {
        restored = restored.replace(`__APL_EXPR_${index}__`, expressions[index]!);
      }
      return restored;
    }),
  );
}

function analyzeJob(workflow: WorkflowDocument, job: WorkflowJob): JobAnalysis {
  let hasRunStep = false;
  let buildOnly = true;
  let explicitAppleCrossTarget = false;
  let noOpaqueExecution = true;
  let targetLabel: string | undefined;
  let anchor: WorkflowStep | undefined;
  const enabledSteps = job.steps.filter((step) => !stepIsStaticallyDisabled(step));
  const jobText = enabledSteps
    .map((step) => `${step.name ?? ""} ${step.uses ?? ""} ${step.run ?? ""}`)
    .join(" ");
  for (const step of enabledSteps) {
    if (step.uses) {
      if (!isAllowedAction(step.uses)) {
        noOpaqueExecution = false;
        buildOnly = false;
      }
      continue;
    }
    if (!step.run) {
      continue;
    }
    hasRunStep = true;
    if (
      !stepHasKnownRunnerShell(workflow, job, step) ||
      hasShellInputDocument(step.run) ||
      /\$\(|`/.test(step.run)
    ) {
      noOpaqueExecution = false;
      buildOnly = false;
      continue;
    }
    const invocations = tokenizeRunCommands(step.run);
    if (invocations.length === 0) {
      buildOnly = false;
      noOpaqueExecution = false;
      continue;
    }
    for (const words of invocations) {
      const result = classifyInvocation(workflow, job, step, words);
      if (result.kind === "blocked") {
        buildOnly = false;
        continue;
      }
      if (result.kind === "qualifying") {
        explicitAppleCrossTarget = true;
        targetLabel ??= result.target?.label;
        anchor ??= step;
      }
    }
  }
  if (!hasRunStep) {
    buildOnly = false;
  }
  const hasMacSpecificWork = macSpecificPattern.test(jobText);
  return {
    buildOnly,
    explicitAppleCrossTarget,
    noMacSpecificWork: !hasMacSpecificWork,
    noOpaqueExecution,
    targetLabel,
    anchor,
  };
}

export const preferLinuxCrossCompileForAppleBuildRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext): Diagnostic[] {
    const findings: Diagnostic[] = [];

    for (const job of workflow.jobs) {
      if (
        job.usesReusableWorkflow ||
        jobIsStaticallyDisabled(job) ||
        jobUsesContainer(job) ||
        !runsOnlyOnStandardHostedMacos(job)
      ) {
        continue;
      }
      const analysis = analyzeJob(workflow, job);
      if (
        !shouldFlagAppleCrossCompileOnMacos({
          hostedMacos: true,
          buildOnly: analysis.buildOnly,
          explicitAppleCrossTarget: analysis.explicitAppleCrossTarget,
          noMacSpecificWork: analysis.noMacSpecificWork,
          noOpaqueExecution: analysis.noOpaqueExecution,
        })
      ) {
        continue;
      }

      const target = analysis.targetLabel ?? "the Apple target";
      const anchor = analysis.anchor ?? job.steps[0]!;
      findings.push(
        buildDiagnostic(workflow, meta, anchor.runNode ?? anchor.node, {
          message: `Job "${job.id}" builds or checks ${target} on a GitHub-hosted macOS runner using only cross-target build/check steps.`,
          why: "No macOS-only tooling or test execution is visible. Go can cross-compile darwin targets with CGO disabled, Rust cargo check does not link an Apple binary, and simple Blood builds can target macOS from another host. For other builds, Zig can provide a C cross-compiler/linker when Apple SDK frameworks are not required. Running the build on Linux can avoid macOS runner queue limits and billing; actual compatibility and cost depend on the toolchain and artifact.",
          suggestion:
            "Evaluate moving this cross-target build/check to a Linux runner with the language toolchain's cross-compile support (or Zig as a C compiler/linker when needed), while keeping macOS only for execution tests, signing, notarization or packaging. Keep the switch only if the produced artifact is equivalent and verified.",
          measurementHint:
            "Compare queue time, job duration and runner cost on Linux vs macOS, then verify the produced artifact with file/otool/llvm-objdump and run it on a macOS test job before keeping the change.",
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}". Confirm the build/check command targets ${target} and does not rely on macOS SDKs, frameworks, tests, signing or packaging. Move it to Linux with cross-compilation only after verifying artifact format and runtime behavior on macOS; preserve outputs and artifact names.`,
          score: 47,
        }),
      );
    }

    return findings;
  },
};
