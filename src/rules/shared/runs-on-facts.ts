import type { WorkflowJob } from "../../workflow.ts";
import type { YAMLMap } from "../../yaml/index.ts";
import { getNode, getStringOrArrayValue } from "../../workflow.ts";
import { matchesRunnerProvider } from "./runner-provider-registry.ts";
import { runsOnForms } from "./runs-on-forms.ts";

type RunsOnOs = "ubuntu" | "windows" | "macos" | "unknown";
type RunsOnArch = "x64" | "arm" | "unknown";

export interface RunsOnSpec {
  readonly labels: readonly string[];
  readonly os: RunsOnOs;
  readonly arch: RunsOnArch;
  readonly isStandardHosted: boolean;
  readonly usesContainer: boolean;
  readonly isUbuntu: boolean;
  readonly isWindows: boolean;
  readonly isMacos: boolean;
}

const standardHostedNonUbuntuLabels = new Set([
  "windows-latest",
  "windows-2025",
  "windows-2022",
  "windows-2019",
  "macos-latest",
  "macos-14",
  "macos-15",
  "macos-26",
  "macos-15-intel",
  "macos-26-intel",
]);

const standardUbuntuX64LabelPattern = /^ubuntu-(?:latest|\d{2}\.\d{2})$/;
const standardUbuntuArmLabelPattern = /^ubuntu-\d{2}\.\d{2}-arm$/;

function isStandardUbuntuX64Label(label: string): boolean {
  return standardUbuntuX64LabelPattern.test(label);
}

function isStandardUbuntuLabel(label: string): boolean {
  return isStandardUbuntuX64Label(label) || standardUbuntuArmLabelPattern.test(label);
}

const runsOnSpecCache = new WeakMap<WorkflowJob, RunsOnSpec>();

interface RunsOnLabelToken {
  readonly key: string;
  readonly value?: string;
}

/** Labels RunsOn accepts on a Flex job, from its job-label reference. */
const runsOnLabelKeys = new Set([
  "ami",
  "cpu",
  "debug",
  "disk",
  "env",
  "extras",
  "family",
  "fleet",
  "image",
  "nested-virt",
  "pool",
  "private",
  "ram",
  "region",
  "retry",
  "runs-on",
  "runner",
  "spot",
  "ssh",
  "sticky",
  "volume",
  "zone",
]);

/**
 * RunsOn's own reading of the `runs-on` value: a routing key plus
 * `key=value` constraints joined by `/` or `,`, or the same constraints as
 * separate array entries. Expressions are kept as text, never evaluated.
 */
interface RunsOnLabelSpec {
  readonly isRunsOn: boolean;
  readonly fleet: boolean;
  readonly pool: boolean;
  readonly runner?: string;
  readonly sticky: boolean;
  readonly runtimeDynamic: boolean;
  readonly hasMatrixReference: boolean;
  readonly unknownKeys: readonly string[];
  readonly repeatedKeys: readonly string[];
}

const runsOnLabelSpecCache = new WeakMap<WorkflowJob, RunsOnLabelSpec>();

const matrixReference =
  /\b(?:matrix\.[A-Za-z_][\w-]*|matrix\s*\[\s*(?:'[^']*'|"[^"]*"|[^\]]+)\s*\]|strategy\.job-index\b|strategy\.job_index\b)/i;

// Expressions whose value has a fixed label-safe shape; anything else (inputs,
// vars, needs, env, matrix, event payloads) can add separators or sticky=.
const deterministicLabelExpression =
  /^(?:github\.(?:run_id|run_number|run_attempt|job|action)|strategy\.job-index|strategy\.job_index)$/i;

function hasRuntimeDynamicLabel(labels: readonly string[]): boolean {
  for (const label of labels) {
    const expressions = [...label.matchAll(/\$\{\{([\s\S]*?)\}\}/g)];
    if (expressions.length === 0 && label.includes("${{")) {
      return true;
    }
    for (const expression of expressions) {
      if (!deterministicLabelExpression.test(expression[1]!.trim())) {
        return true;
      }
    }
  }
  return false;
}

/** Split on RunsOn's separators, ignoring `/` and `,` inside `${{ ... }}`. */
function splitRunsOnEntry(entry: string): string[] {
  const segments: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < entry.length; index++) {
    if (entry.startsWith("${{", index)) {
      depth++;
      index += 2;
      continue;
    }
    if (depth > 0 && entry.startsWith("}}", index)) {
      depth--;
      index += 1;
      continue;
    }
    const char = entry[index];
    if (depth === 0 && (char === "/" || char === ",")) {
      segments.push(entry.slice(start, index));
      start = index + 1;
    }
  }
  segments.push(entry.slice(start));
  return segments.map((segment) => segment.trim()).filter((segment) => segment.length > 0);
}

function parseRunsOnTokens(labels: readonly string[]): RunsOnLabelToken[] {
  const tokens: RunsOnLabelToken[] = [];
  for (const label of labels) {
    for (const segment of splitRunsOnEntry(label)) {
      // A bare expression is opaque: it may expand to any label.
      if (segment.startsWith("${{")) {
        continue;
      }
      const separator = segment.indexOf("=");
      const key = (separator === -1 ? segment : segment.slice(0, separator)).trim().toLowerCase();
      if (!key) {
        continue;
      }
      tokens.push({
        key,
        value: separator === -1 ? undefined : segment.slice(separator + 1).trim(),
      });
    }
  }
  return tokens;
}

export function getRunsOnLabelSpec(job: WorkflowJob): RunsOnLabelSpec {
  const cached = runsOnLabelSpecCache.get(job);
  if (cached) {
    return cached;
  }

  const labels = extractLabels(job);
  const tokens = parseRunsOnTokens(labels);
  const keyCounts = new Map<string, number>();
  for (const token of tokens) {
    keyCounts.set(token.key, (keyCounts.get(token.key) ?? 0) + 1);
  }
  const runner = tokens.find(
    (token) => token.key === "runner" && token.value && !token.value.includes("${{"),
  )?.value;
  const spec: RunsOnLabelSpec = {
    isRunsOn: keyCounts.has("runs-on"),
    fleet: keyCounts.has("fleet"),
    pool: keyCounts.has("pool"),
    runner,
    sticky: keyCounts.has("sticky"),
    runtimeDynamic: hasRuntimeDynamicLabel(labels),
    hasMatrixReference: labels.some((label) => matrixReference.test(label)),
    unknownKeys: [...keyCounts.keys()].filter((key) => !runsOnLabelKeys.has(key)),
    repeatedKeys: [...keyCounts].filter(([, count]) => count > 1).map(([key]) => key),
  };

  runsOnLabelSpecCache.set(job, spec);
  return spec;
}

function isYamlMap(node: unknown): node is YAMLMap<unknown, unknown> {
  return Boolean(node && typeof node === "object" && "items" in (node as Record<string, unknown>));
}

function extractLabels(job: WorkflowJob): string[] {
  if (!isYamlMap(job.node)) {
    const runsOn = job.raw["runs-on"];
    if (typeof runsOn === "string") {
      return [runsOn];
    }
    if (Array.isArray(runsOn)) {
      return runsOn.filter((e): e is string => typeof e === "string");
    }
    return [];
  }
  const runsOn = getStringOrArrayValue(job.node, "runs-on");
  if (typeof runsOn === "string") {
    return [runsOn];
  }
  if (Array.isArray(runsOn)) {
    return runsOn.filter((entry): entry is string => typeof entry === "string");
  }
  return [];
}

function detectOs(labels: readonly string[]): RunsOnOs {
  if (labels.some((l) => /^(?:depot-|blacksmith-\d+vcpu-|avrea-)?ubuntu-/i.test(l))) {
    return "ubuntu";
  }
  if (labels.some((l) => /^(?:depot-|blacksmith-\d+vcpu-|avrea-)?windows-/i.test(l))) {
    return "windows";
  }
  if (labels.some((l) => /^(?:depot-|blacksmith-\d+vcpu-|avrea-)?macos-/i.test(l))) {
    return "macos";
  }
  return "unknown";
}

function detectArch(labels: readonly string[]): RunsOnArch {
  if (labels.some((label) => /^(?:depot-|blacksmith-\d+vcpu-|avrea-)macos-/.test(label))) {
    return "arm";
  }
  if (labels.some((l) => /\b(arm|arm64|aarch64)\b/i.test(l))) {
    return "arm";
  }
  return "x64";
}

function isStandardHosted(labels: readonly string[]): boolean {
  if (labels.length === 0) {
    return false;
  }
  return labels.every(
    (label) => standardHostedNonUbuntuLabels.has(label) || isStandardUbuntuLabel(label),
  );
}

/** Case-insensitive check for a complete standard GitHub-hosted label set. */
export function isStandardHostedLabelList(labels: readonly string[]): boolean {
  return isStandardHosted(labels.map((label) => label.toLowerCase()));
}

/** Matrix-expanded, lowercased runner label variants; non-string/array forms stay unresolved. */
function matrixExpandedLabelVariants(job: WorkflowJob): string[][] {
  const runsOn = job.raw["runs-on"];
  if (typeof runsOn !== "string" && !Array.isArray(runsOn)) {
    return [];
  }
  return runsOnForms(job).map((form) => form.labels.map((label) => label.toLowerCase()));
}

export function getRunsOnSpec(job: WorkflowJob): RunsOnSpec {
  const cached = runsOnSpecCache.get(job);
  if (cached) {
    return cached;
  }

  const labels = extractLabels(job);
  const loweredLabels = labels.map((l) => l.toLowerCase());
  const os = detectOs(loweredLabels);
  const arch = detectArch(loweredLabels);
  const variants = matrixExpandedLabelVariants(job);
  const isMacos =
    variants.length > 0
      ? variants.some((variant) => detectOs(variant) === "macos")
      : os === "macos";

  let usesContainer = false;
  if (!isYamlMap(job.node)) {
    usesContainer = Boolean(job.raw.container);
  } else {
    usesContainer = getNode(job.node, "container") !== undefined;
  }

  const spec: RunsOnSpec = {
    labels: loweredLabels,
    os,
    arch,
    isStandardHosted: isStandardHosted(loweredLabels),
    usesContainer,
    isUbuntu: os === "ubuntu",
    isWindows: os === "windows",
    isMacos,
  };

  runsOnSpecCache.set(job, spec);
  return spec;
}

/** A job with a statically resolved standard GitHub-hosted macOS matrix leg. */
export function jobRunsOnStandardHostedMacos(job: WorkflowJob): boolean {
  return matrixExpandedLabelVariants(job).some(
    (labels) => isStandardHosted(labels) && detectOs(labels) === "macos",
  );
}

export function jobRunsOnStandardX64Ubuntu(job: WorkflowJob): boolean {
  return getRunsOnSpec(job).labels.some((label) => isStandardUbuntuX64Label(label));
}

export function jobRunsOnArmLikeRunner(job: WorkflowJob): boolean {
  return getRunsOnSpec(job).arch === "arm";
}

/** Static provider evidence only; an expression mentioning Blacksmith is not a resolved label. */
export function jobRunsOnBlacksmithRunner(job: WorkflowJob): boolean {
  return getRunsOnSpec(job).labels.some(
    (label) => !label.includes("${{") && matchesRunnerProvider(label, "blacksmith"),
  );
}

/** Static provider evidence only; an expression mentioning Depot is not a resolved label. */
export function jobRunsOnDepotRunner(job: WorkflowJob): boolean {
  return getRunsOnSpec(job).labels.some(
    (label) => !label.includes("${{") && matchesRunnerProvider(label, "depot"),
  );
}
