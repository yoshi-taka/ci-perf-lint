import path from "node:path";
import { parseDocument } from "./yaml/index.ts";
import { createLockfileVersionReader, pnpmProjectLockfileText } from "./root-lockfile-versions.ts";
import { packageJsonDependencyVersionSpec } from "./repository-package-helpers.ts";
import {
  effectiveDependencyVersionSpec,
  peerRangeBlocksMinor,
  versionRangeAllowsVersion,
} from "./repository-dependency-versions.ts";
import type { RepositoryScanContext } from "./repository-scan-context.ts";

type RecordValue = Record<string, unknown>;
function record(value: unknown): RecordValue {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as RecordValue) : {};
}

const lockfiles = ["package-lock.json", "pnpm-lock.yaml"] as const;
type LockfileName = (typeof lockfiles)[number];
type PeerReader = (
  manifest: RecordValue,
  directory: string,
  name: string,
  version: string,
) => RecordValue | undefined;
const cache = new WeakMap<
  RepositoryScanContext,
  Map<LockfileName, Promise<PeerReader | undefined>>
>();

function createPeerReader(text: string, fileName: LockfileName): PeerReader | undefined {
  try {
    let data: RecordValue;
    if (fileName === "package-lock.json") {
      data = record(JSON.parse(text));
      if (data.lockfileVersion !== 2 && data.lockfileVersion !== 3) {
        return undefined;
      }
    } else {
      const document = parseDocument(pnpmProjectLockfileText(text), { uniqueKeys: true });
      if (document.errors.length) {
        return undefined;
      }
      data = record(document.toJS({ maxAliasCount: 0 }));
      const lockfileVersion = String(data.lockfileVersion);
      if (lockfileVersion !== "9.0" && lockfileVersion !== "13.0" && lockfileVersion !== "13") {
        return undefined;
      }
    }
    const versions = createLockfileVersionReader(text, fileName);
    const packages = record(data.packages);
    return (manifest, directory, name, version) => {
      // The importer, not another workspace's installation, must select this version.
      if (versions(manifest, directory, name).get(name) !== version) {
        return undefined;
      }
      let entry: RecordValue;
      if (fileName === "pnpm-lock.yaml") {
        entry = record(packages[`${name}@${version}`]);
      } else {
        let current = directory;
        for (;;) {
          const key = `${current ? `${current}/` : ""}node_modules/${name}`;
          if (Object.hasOwn(packages, key) || current === "") {
            entry = record(packages[key]);
            break;
          }
          current = current.includes("/") ? current.slice(0, current.lastIndexOf("/")) : "";
        }
        if (
          entry.version !== version ||
          entry.link === true ||
          (entry.name !== undefined && entry.name !== name)
        ) {
          return undefined;
        }
      }
      // v13 records each peer's declared range beside the resolved version.
      const peers = record(entry.peerDependencies);
      const ranges: RecordValue = {};
      for (const [peerName, peer] of Object.entries(peers)) {
        if (typeof peer === "string") {
          ranges[peerName] = peer;
        } else {
          // A resolved version without a declared range (`below: true`) is not
          // a consumer contract, so it is not peer-range evidence.
          const specifier = record(peer).specifier;
          if (typeof specifier === "string") {
            ranges[peerName] = specifier;
          }
        }
      }
      return ranges;
    };
  } catch {
    return undefined;
  }
}

async function loadPeers(context: RepositoryScanContext, fileName: LockfileName) {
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
    return text ? createPeerReader(text, fileName) : undefined;
  })();
  loads.set(fileName, load);
  return load;
}

interface PeerUpgradeBlocker {
  dependency: string;
  version: string;
  range: string;
}

/** Only direct, locally declared and lock-resolved consumers can constrain this tool. */
export async function collectPeerUpgradeBlockers(
  context: RepositoryScanContext,
  manifestPath: string,
  tool: string,
  current: string,
  target: readonly [number, number],
): Promise<PeerUpgradeBlocker[]> {
  const entry = await context.loadPackageJson(manifestPath);
  if (!entry.value) {
    return [];
  }
  const manifest: RecordValue = { ...entry.value, peerDependencies: undefined };
  const names = new Set(
    [manifest.devDependencies, manifest.dependencies, manifest.optionalDependencies].flatMap(
      (section) => Object.keys(record(section)),
    ),
  );
  const directory = path.relative(context.repoRoot, path.dirname(entry.path)).replace(/\\/g, "/");
  let reader: PeerReader | undefined;
  for (const fileName of lockfiles) {
    if (await context.pathExists(context.resolve(fileName))) {
      reader = await loadPeers(context, fileName);
      break;
    }
  }
  if (!reader) {
    return [];
  }
  const blockers: PeerUpgradeBlocker[] = [];
  for (const dependency of [...names].sort()) {
    if (dependency === tool) {
      continue;
    }
    // Unsupported ranges cannot certify that a stale lock entry matches the declaration.
    const spec = packageJsonDependencyVersionSpec(manifest, dependency);
    const version = await effectiveDependencyVersionSpec(context, dependency, manifestPath);
    if (
      !spec ||
      !version ||
      versionRangeAllowsVersion(spec.replace(`npm:${dependency}@`, ""), version) !== true
    ) {
      continue;
    }
    const range = reader(manifest, directory, dependency, version)?.[tool];
    if (typeof range === "string" && peerRangeBlocksMinor(range, current, target) === true) {
      blockers.push({ dependency, version, range });
    }
  }
  return blockers;
}
