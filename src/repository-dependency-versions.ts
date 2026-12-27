import path from "node:path";
import {
  createLockfileVersionReaderFromSnapshot,
  parseLockfileSnapshot,
  type LockfileSnapshot,
} from "./root-lockfile-versions.ts";
import type { RepositoryScanContext } from "./repository-scan-context.ts";
import { packageJsonDependencyVersionSpec } from "./repository-package-helpers.ts";

const lockfileNames = ["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock"] as const;
interface LoadedLockfile {
  snapshot: LockfileSnapshot | undefined;
  reader: ReturnType<typeof createLockfileVersionReaderFromSnapshot>;
}
const cache = new WeakMap<
  RepositoryScanContext,
  Map<string, Promise<LoadedLockfile | undefined>>
>();

export async function loadLockfile(
  context: RepositoryScanContext,
  fileName: string,
): Promise<LoadedLockfile | undefined> {
  let loads = cache.get(context);
  if (!loads) {
    loads = new Map();
    cache.set(context, loads);
  }
  const existing = loads.get(fileName);
  if (existing) {
    return existing;
  }
  const load = (async () => {
    const filePath = context.resolve(fileName);
    if (!(await context.pathExists(filePath))) {
      return undefined;
    }
    const text = await context.readTextFileOrWarn(filePath);
    if (!text) {
      return undefined;
    }
    const snapshot = parseLockfileSnapshot(text, fileName);
    return {
      snapshot,
      reader: createLockfileVersionReaderFromSnapshot(fileName, snapshot),
    };
  })();
  loads.set(fileName, load);
  return load;
}

export async function readLockedDependencyVersion(
  context: RepositoryScanContext,
  packageName: string,
  manifestPath = "package.json",
): Promise<string | undefined> {
  const entry = await context.loadPackageJson(manifestPath);
  if (!entry.value) {
    return undefined;
  }
  const directory = path.relative(context.repoRoot, path.dirname(entry.path)).replace(/\\/g, "/");
  for (const fileName of lockfileNames) {
    const lockfile = await loadLockfile(context, fileName);
    if (!lockfile) {
      continue;
    }
    const version = lockfile.reader(entry.value, directory, packageName).get(packageName);
    if (version) {
      return version;
    }
  }
  return undefined;
}

/** Resolve the selected manifest's dependency, never a sibling's or unrelated alias. */
export async function effectiveDependencyVersionSpec(
  context: RepositoryScanContext,
  packageName: string,
  manifestPath = "package.json",
): Promise<string | undefined> {
  const packageJson = (await context.loadPackageJson(manifestPath)).value;
  if (!packageJson) {
    return undefined;
  }
  // Peer ranges describe consumer compatibility, not this package's tooling.
  const declared = packageJsonDependencyVersionSpec(
    { ...packageJson, peerDependencies: undefined },
    packageName,
  );
  if (!declared) {
    return undefined;
  }
  let spec = declared.trim();
  if (spec.startsWith("npm:")) {
    const alias = /^npm:((?:@[^/]+\/)?[^@]+)@(.+)$/.exec(spec);
    if (!alias || alias[1] !== packageName) {
      return undefined;
    }
    spec = alias[2]!;
  }
  if (/^(?:file:|link:|workspace:|https?:|git|github:)/.test(spec)) {
    return undefined;
  }
  const locked = await readLockedDependencyVersion(context, packageName, manifestPath);
  if (locked) {
    const bounds = versionBounds(spec);
    const parts = locked.split("+")[0]!.split(".").map(Number) as [number, number, number];
    if (bounds) {
      const belowLower =
        compare(parts, bounds.lower) < 0 ||
        (bounds.lowerExclusive && compare(parts, bounds.lower) === 0);
      const aboveUpper =
        bounds.upper !== undefined &&
        (compare(parts, bounds.upper) > 0 ||
          (bounds.upperExclusive && compare(parts, bounds.upper) === 0));
      const notExact = bounds.exact && compare(parts, bounds.lower) !== 0;
      if (belowLower || aboveUpper || notExact) {
        return undefined;
      }
    }
    return locked;
  }
  // Unsupported ranges/protocols are unknown, not a version extracted from an arbitrary URL.
  return versionBounds(spec) ? spec : undefined;
}

type Version = readonly [number, number, number];
function compare(left: Version, right: Version): number {
  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) {
      return left[i]! - right[i]!;
    }
  }
  return 0;
}

interface VersionBounds {
  lower: Version;
  upper?: Version;
  lowerExclusive: boolean;
  upperExclusive: boolean;
  exact: boolean;
}

const comparatorPattern = /^(>=|<=|>|<|=)(\d+)(?:\.(\d+))?(?:\.(\d+))?$/;

function comparatorBounds(spec: string): VersionBounds | undefined {
  const tokens = spec.trim().split(/\s+/).filter(Boolean);
  if (
    tokens.length < 2 ||
    spec.includes("|") ||
    /\s-\s/.test(spec) ||
    tokens.some((token) => !comparatorPattern.test(token))
  ) {
    return undefined;
  }
  let lower: Version = [0, 0, 0];
  let upper: Version | undefined;
  let lowerExclusive = false;
  let upperExclusive = false;
  for (const token of tokens) {
    const match = comparatorPattern.exec(token)!;
    const operator = match[1]!;
    const version: Version = [Number(match[2]), Number(match[3] ?? 0), Number(match[4] ?? 0)];
    if (operator === "=") {
      return undefined;
    }
    if (operator === ">" || operator === ">=") {
      const order = compare(version, lower);
      if (order > 0) {
        lower = version;
        lowerExclusive = operator === ">";
      } else if (order === 0 && operator === ">") {
        lowerExclusive = true;
      }
      continue;
    }
    if (!upper) {
      upper = version;
      upperExclusive = operator === "<";
      continue;
    }
    const order = compare(version, upper);
    if (order < 0) {
      upper = version;
      upperExclusive = operator === "<";
    } else if (order === 0 && operator === "<") {
      upperExclusive = true;
    }
  }
  if (
    upper &&
    (compare(lower, upper) > 0 ||
      (compare(lower, upper) === 0 && (lowerExclusive || upperExclusive)))
  ) {
    return undefined;
  }
  return { lower, upper, lowerExclusive, upperExclusive, exact: false };
}

function versionBounds(spec: string): VersionBounds | undefined {
  const trimmed = spec.trim();
  const compound = comparatorBounds(trimmed);
  if (compound) {
    return compound;
  }
  const match = /^([~^=v]?)(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(trimmed);
  if (!match) {
    return undefined;
  }
  const major = Number(match[2]),
    minor = Number(match[3] ?? 0),
    patch = Number(match[4] ?? 0);
  const lower: Version = [major, minor, patch];
  let upper: Version | undefined;
  if (match[1] === "^") {
    upper =
      major > 0 || match[3] === undefined
        ? [major + 1, 0, 0]
        : minor > 0 || match[4] === undefined
          ? [0, minor + 1, 0]
          : [0, 0, patch + 1];
  } else if (match[1] === "~" || match[4] === undefined) {
    upper = match[3] === undefined ? [major + 1, 0, 0] : [major, minor + 1, 0];
  }
  return {
    lower,
    upper,
    lowerExclusive: false,
    upperExclusive: upper !== undefined,
    exact: upper === undefined,
  };
}

/** true only when every version allowed by a simple range is below the milestone. */
export function versionSpecIsBelow(spec: string, milestone: Version): boolean | undefined {
  const bounds = versionBounds(spec);
  if (!bounds) {
    return undefined;
  }
  if (bounds.exact) {
    return compare(bounds.lower, milestone) < 0;
  }
  if (compare(bounds.lower, milestone) >= 0) {
    return false;
  }
  if (!bounds.upper) {
    return undefined;
  }
  const order = compare(bounds.upper, milestone);
  if (order < 0) {
    return true;
  }
  return order === 0 && bounds.upperExclusive ? true : undefined;
}

function peerRangeBounds(spec: string): VersionBounds[] | undefined {
  const ranges = spec.split("||").map((part) => {
    const range = part.trim();
    if (range === "*") {
      return {
        lower: [0, 0, 0] as Version,
        lowerExclusive: false,
        upperExclusive: false,
        exact: false,
      };
    }
    // Semver's partial > / <= comparators advance to the next minor/major.
    // Normalize here without changing the older milestone resolver's policy.
    const normalized = range
      .split(/\s+/)
      .map((token) => {
        const match = comparatorPattern.exec(token);
        if (!match || match[4] !== undefined || ![">", "<="].includes(match[1]!)) {
          return token;
        }
        const major = Number(match[2]);
        const minor = match[3] === undefined ? undefined : Number(match[3]);
        const next = minor === undefined ? `${major + 1}.0.0` : `${major}.${minor + 1}.0`;
        return `${match[1] === ">" ? ">=" : "<"}${next}`;
      })
      .join(" ");
    return versionBounds(normalized) ?? comparatorBounds(`${normalized} >=0.0.0`);
  });
  return ranges.every((range): range is VersionBounds => range !== undefined) ? ranges : undefined;
}

function boundsContain(bounds: VersionBounds, version: Version): boolean {
  const lowerOrder = compare(version, bounds.lower);
  const upperOrder = bounds.upper ? compare(version, bounds.upper) : undefined;
  return (
    (bounds.exact
      ? lowerOrder === 0
      : lowerOrder > 0 || (lowerOrder === 0 && !bounds.lowerExclusive)) &&
    (upperOrder === undefined || upperOrder < 0 || (upperOrder === 0 && !bounds.upperExclusive))
  );
}

export function versionRangeAllowsVersion(spec: string, version: string): boolean | undefined {
  if (!/^\d+\.\d+\.\d+(?:\+[\w.-]+)?$/.test(version)) {
    return undefined;
  }
  const ranges = peerRangeBounds(spec);
  const parts = version.split("+")[0]!.split(".").map(Number) as [number, number, number];
  return ranges?.some((range) => boundsContain(range, parts));
}

/** A peer range must admit the current release and exclude the entire target minor. */
export function peerRangeBlocksMinor(
  spec: string,
  current: string,
  target: readonly [number, number],
): boolean | undefined {
  const ranges = peerRangeBounds(spec);
  if (!ranges || versionRangeAllowsVersion(spec, current) !== true) {
    return undefined;
  }
  const lower: Version = [target[0], target[1], 0];
  const upper: Version = [target[0], target[1] + 1, 0];
  return ranges.every((range) => {
    if (range.exact) {
      return compare(range.lower, lower) < 0 || compare(range.lower, upper) >= 0;
    }
    return (
      compare(range.lower, upper) >= 0 ||
      (range.upper !== undefined &&
        (compare(range.upper, lower) < 0 ||
          (compare(range.upper, lower) === 0 && range.upperExclusive)))
    );
  });
}
