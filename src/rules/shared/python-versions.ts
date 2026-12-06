import type { RuleMeta } from "../../types.ts";

export const preferPython311Meta = {
  id: "prefer-python-3-11",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/prefer-python-3-11.md",
} satisfies RuleMeta;

const milestoneMajor = 3;
const milestoneMinor = 11;

export function pythonVersionIsBelow311(major?: number, minor?: number): boolean {
  if (major === undefined || minor === undefined) {
    return false;
  }
  if (major < milestoneMajor) {
    return true;
  }
  return major === milestoneMajor && minor < milestoneMinor;
}

/** Extracts the first `major.minor` version literal from a version file. */
export function extractPythonVersionLiteral(
  text: string,
): { major: number; minor: number } | undefined {
  const match = text.match(/(\d+)\.(\d+)/);
  if (!match) {
    return undefined;
  }
  return { major: Number(match[1]), minor: Number(match[2]) };
}

interface ParsedPythonVersion {
  major: number;
  minor?: number;
  patch?: number;
}

function parsePythonVersion(text: string): ParsedPythonVersion | undefined {
  const match = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(text);
  if (!match) {
    return undefined;
  }
  return {
    major: Number(match[1]),
    minor: match[2] === undefined ? undefined : Number(match[2]),
    patch: match[3] === undefined ? undefined : Number(match[3]),
  };
}

/** Compare a bound version with 3.11.0: negative means lower. */
function compareWith311(version: ParsedPythonVersion): number {
  if (version.major !== milestoneMajor) {
    return version.major - milestoneMajor;
  }
  if (version.minor === undefined) {
    return -milestoneMinor;
  }
  if (version.minor !== milestoneMinor) {
    return version.minor - milestoneMinor;
  }
  return version.patch ?? 0;
}

function comparatorAllows311(
  operator: string,
  version: ParsedPythonVersion,
  wildcard: boolean,
): boolean {
  if (wildcard) {
    const matches311 = version.major === milestoneMajor && version.minor === milestoneMinor;
    return operator === "!=" ? !matches311 : matches311;
  }
  const comparison = compareWith311(version);
  switch (operator) {
    case "==":
      return comparison === 0;
    case "!=":
      return comparison !== 0;
    case ">=":
      return comparison <= 0;
    case ">":
      return comparison < 0;
    case "<=":
      return comparison >= 0;
    case "<":
      return comparison > 0;
    case "~=":
      // ~=X.Y.Z is ==X.Y.*; ~=X.Y is ==X.*
      return version.patch === undefined
        ? version.major === milestoneMajor && comparison <= 0
        : version.major === milestoneMajor && version.minor === milestoneMinor;
    default:
      return true;
  }
}

/** A single AND clause (or one OR alternative) that can select 3.11. */
function python311Satisfies(alternative: string): boolean {
  for (const match of alternative.matchAll(/(<=|>=|==|!=|~=|<|>)?(\d+(?:\.\d+){0,2})(\.\*)?/g)) {
    const version = parsePythonVersion(match[2]!);
    if (version && !comparatorAllows311(match[1] ?? "==", version, match[3] !== undefined)) {
      return false;
    }
  }
  return true;
}

/**
 * Detects a `requires-python` / `python_requires` constraint that cannot
 * resolve to 3.11+. A floor-only constraint such as `>=3.9` is not flagged
 * because it can already install on 3.11+. OR alternatives that admit 3.11
 * are compatibility coverage, not a pin.
 */
export function requiresPythonConstrainsBelow311(spec: string): boolean {
  const cleaned = spec
    .trim()
    .replace(/^["']|["']$/g, "")
    .split(";")[0]!
    .replace(/\s+/g, "");
  if (!cleaned) {
    return false;
  }

  if (cleaned.split("||").some(python311Satisfies)) {
    return false;
  }

  for (const match of cleaned.matchAll(/==(\d+)\.(\d+)/g)) {
    if (pythonVersionIsBelow311(Number(match[1]), Number(match[2]))) {
      return true;
    }
  }

  if (!/[<>=]/.test(cleaned)) {
    const bare = extractPythonVersionLiteral(cleaned);
    if (bare && pythonVersionIsBelow311(bare.major, bare.minor)) {
      return true;
    }
  }

  for (const match of cleaned.matchAll(/<(=?)(\d+)\.(\d+)/g)) {
    const major = Number(match[2]);
    const minor = Number(match[3]);
    if (major < milestoneMajor) {
      return true;
    }
    if (major === milestoneMajor && minor < milestoneMinor) {
      return true;
    }
    if (major === milestoneMajor && minor === milestoneMinor && match[1] === "") {
      return true;
    }
  }

  for (const match of cleaned.matchAll(/~=(\d+)\.(\d+)\.(\d+)/g)) {
    const major = Number(match[1]);
    const minor = Number(match[2]);
    // ~=X.Y.Z means >=X.Y.Z, ==X.Y.*: it cannot resolve to X.(Y+1).
    if (major < milestoneMajor || (major === milestoneMajor && minor < milestoneMinor)) {
      return true;
    }
  }

  return false;
}

export const preferPython311Why =
  "Python 3.11 is the Faster CPython milestone: the pyperformance suite reports 10-60% faster execution than 3.10 (about 1.25x on average), with 10-15% faster interpreter startup. Total CI savings depend on the workload; downloads, native tools, and compatibility tests may not benefit. Older-runtime support and lifecycle policy must be evaluated separately.";

export const preferPython311Suggestion =
  "Try Python 3.11+ for tooling jobs that do not require an older runtime. Preserve supported-version compatibility tests and package support declarations; do not raise requires-python solely to speed up CI. Keep the runtime change only if tests pass and total job time improves.";

export const preferPython311MeasurementHint =
  "Compare Python job wall-clock time, import/startup time, and test duration before and after moving the runtime to 3.11 or newer.";
