import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import type { RepositoryScanContext } from "./repository-scan-context.ts";
import { readCargoProjectMetadata, type CargoProjectMetadata } from "./cargo-project-metadata.ts";
import { workspaceManifestFiles } from "./repository-workspace-files.ts";
import { workspacePatterns, type WorkspacePattern } from "./repository-workspace-patterns.ts";
import { sourceGlob } from "./repository-diagnostics/source-config.ts";

interface CargoProject {
  directory: string;
  metadata: CargoProjectMetadata;
}
export interface CargoWorkspace extends CargoProject {
  packages: readonly CargoProject[];
}

export function cargoRelativePath(directory: string, value: string): string | undefined {
  if (!value || !/^[A-Za-z0-9_@./ *-]+$/.test(value) || path.posix.isAbsolute(value)) {
    return undefined;
  }
  const joined = path.posix.normalize(path.posix.join(directory, value));
  return joined === ".." || joined.startsWith("../") ? undefined : joined;
}

class CargoProjectIndex {
  readonly #scan: RepositoryScanContext;
  #root: Promise<string | undefined> | undefined;
  readonly #manifests = new Map<string, Promise<CargoProject | undefined>>();
  readonly #workspaces = new Map<string, Promise<CargoWorkspace | undefined>>();
  readonly #resolved = new Map<string, Promise<CargoWorkspace | undefined>>();

  constructor(scan: RepositoryScanContext) {
    this.#scan = scan;
  }

  async owned(relative: string): Promise<boolean> {
    const bounded = cargoRelativePath(".", relative);
    if (bounded === undefined || bounded.includes("*")) {
      return false;
    }
    const resolved = await realpath(this.#scan.resolve(relative)).catch(() => undefined);
    const root = await (this.#root ??= realpath(this.#scan.repoRoot).catch(() => undefined));
    return (
      resolved !== undefined && root !== undefined && resolved === path.resolve(root, relative)
    );
  }

  manifest(directory: string): Promise<CargoProject | undefined> {
    let entry = this.#manifests.get(directory);
    if (!entry) {
      entry = (async () => {
        const file = path.posix.join(directory, "Cargo.toml");
        if (!(await this.#scan.pathExists(this.#scan.resolve(file))) || !(await this.owned(file))) {
          return undefined;
        }
        const text = await this.#scan.readTextFileOrWarn(this.#scan.resolve(file));
        const metadata = text === undefined ? undefined : readCargoProjectMetadata(text);
        return metadata ? { directory, metadata } : undefined;
      })();
      this.#manifests.set(directory, entry);
    }
    return entry;
  }

  excluded(root: CargoProject, directory: string): boolean | undefined {
    for (const item of root.metadata.exclude) {
      // Cargo excludes are literal paths here; unsupported shapes never imply inclusion.
      const target = cargoRelativePath(root.directory, item);
      if (!target || target.includes("*")) {
        return undefined;
      }
      if (directory === target || directory.startsWith(`${target}/`)) {
        return true;
      }
    }
    return false;
  }

  workspace(directory: string): Promise<CargoWorkspace | undefined> {
    let entry = this.#workspaces.get(directory);
    if (!entry) {
      entry = this.#buildWorkspace(directory);
      this.#workspaces.set(directory, entry);
    }
    return entry;
  }

  async #buildWorkspace(directory: string): Promise<CargoWorkspace | undefined> {
    const root = await this.manifest(directory);
    if (!root) {
      return undefined;
    }
    if (!root.metadata.hasWorkspace) {
      return root.metadata.hasPackage ? { ...root, packages: [root] } : undefined;
    }
    const positive: WorkspacePattern[] = [],
      negative: WorkspacePattern[] = [];
    for (const [patterns, compiled, exclude] of [
      [root.metadata.members, positive, false],
      [root.metadata.exclude, negative, true],
    ] as const) {
      for (const pattern of patterns) {
        const relative = cargoRelativePath(directory, pattern);
        if (!relative || (exclude && relative.includes("*"))) {
          return undefined;
        }
        if (!exclude && relative === directory && root.metadata.hasPackage) {
          continue;
        }
        const expansion = workspacePatterns(relative, false);
        if (!expansion || positive.length + negative.length + expansion.length > 512) {
          return undefined;
        }
        const regex = sourceGlob(relative);
        if (
          !regex ||
          relative.split("/").some((part) => [".git", "node_modules", "target"].includes(part))
        ) {
          return undefined;
        }
        // The shared matcher also probes "directory/"; a Cargo member must
        // contain a real final path component, not an empty '*' at that slash.
        const memberRegex = new RegExp(`^(?!.*\\/$)${regex.source.slice(1)}`);
        compiled.push(...expansion.map((entry) => ({ ...entry, regex: memberRegex })));
        if (exclude) {
          const descendants = workspacePatterns(`${relative}/**`, false);
          if (!descendants) {
            return undefined;
          }
          compiled.push(...descendants);
        } else if (!relative.includes("*") && !(await this.manifest(relative))) {
          return undefined;
        }
      }
    }
    const discoveryWarnings: string[] = [];
    const files = positive.length
      ? await workspaceManifestFiles(
          this.#scan,
          positive,
          negative,
          (source, message) => {
            discoveryWarnings.push(message);
            this.#scan.warn(source, message);
          },
          {
            manifestName: "Cargo.toml",
            ignoredDirectories: new Set(["target"]),
            broadIgnore: false,
            requireManifest: true,
          },
        )
      : [];
    if (discoveryWarnings.length || files.length > 2048) {
      return undefined;
    }
    const pending = [
      ...new Set([
        ...(root.metadata.hasPackage ? [directory] : []),
        ...files.map((file) => path.posix.dirname(file)),
      ]),
    ].sort();
    const packages = new Map<string, CargoProject>();
    for (const current of pending) {
      if (pending.length > 2048) {
        return undefined;
      }
      if (packages.has(current)) {
        continue;
      }
      const member = await this.manifest(current);
      if (!member?.metadata.hasPackage || !(await this.owned(current))) {
        return undefined;
      }
      if (current !== directory && member.metadata.hasWorkspace) {
        return undefined;
      }
      if (
        member.metadata.packageWorkspace !== undefined &&
        cargoRelativePath(current, member.metadata.packageWorkspace) !== directory
      ) {
        return undefined;
      }
      packages.set(current, member);
      const dependencies = [...member.metadata.dependencyPaths];
      for (const alias of member.metadata.inheritedDependencies) {
        if (!Object.hasOwn(root.metadata.workspaceDependencies, alias)) {
          return undefined;
        }
        const inherited = root.metadata.workspaceDependencies[alias];
        if (inherited !== undefined) {
          const target = cargoRelativePath(directory, inherited);
          if (!target) {
            return undefined;
          }
          // Inherited paths are relative to workspace root, not the member.
          dependencies.push(path.posix.relative(current, target) || ".");
        }
      }
      for (const dependency of dependencies) {
        const target = cargoRelativePath(current, dependency);
        if (!target) {
          return undefined;
        }
        if (directory !== "." && target !== directory && !target.startsWith(`${directory}/`)) {
          continue;
        }
        const excluded = this.excluded(root, target);
        if (excluded === undefined) {
          return undefined;
        }
        if (excluded) {
          continue;
        }
        const candidate = await this.manifest(target);
        if (!candidate) {
          return undefined;
        }
        if (candidate.metadata.hasWorkspace && target !== directory) {
          continue;
        }
        if (!packages.has(target) && !pending.includes(target)) {
          pending.push(target);
        }
      }
    }
    if (!packages.size) {
      return undefined;
    }
    return {
      ...root,
      packages: [...packages.values()].sort((a, b) => a.directory.localeCompare(b.directory)),
    };
  }

  resolve(start: string, explicit = false): Promise<CargoWorkspace | undefined> {
    const key = `${explicit}:${start}`;
    let entry = this.#resolved.get(key);
    if (!entry) {
      entry = this.#resolve(start, explicit);
      this.#resolved.set(key, entry);
    }
    return entry;
  }

  async #resolve(start: string, explicit: boolean): Promise<CargoWorkspace | undefined> {
    if (
      !(await this.owned(start)) ||
      !(await stat(this.#scan.resolve(start)).then(
        (entry) => entry.isDirectory(),
        () => false,
      ))
    ) {
      return undefined;
    }
    let directory = start;
    for (let depth = 0; depth < 128; depth++) {
      if (await this.#scan.pathExists(this.#scan.resolve(directory, "Cargo.toml"))) {
        const project = await this.manifest(directory);
        if (!project) {
          return undefined;
        }
        if (project.metadata.hasWorkspace) {
          return this.workspace(directory);
        }
        if (project.metadata.packageWorkspace !== undefined) {
          const selected = cargoRelativePath(directory, project.metadata.packageWorkspace);
          const root = selected === undefined ? undefined : await this.manifest(selected);
          if (!root?.metadata.hasWorkspace || this.excluded(root, directory) !== false) {
            return undefined;
          }
          const workspace = await this.workspace(root.directory);
          return workspace?.packages.some((member) => member.directory === directory)
            ? workspace
            : undefined;
        }
        let ancestor = directory;
        for (let search = 0; search < 128 && ancestor !== "."; search++) {
          ancestor = path.posix.dirname(ancestor);
          if (!(await this.#scan.pathExists(this.#scan.resolve(ancestor, "Cargo.toml")))) {
            continue;
          }
          const root = await this.manifest(ancestor);
          if (!root) {
            return undefined;
          }
          if (!root.metadata.hasWorkspace) {
            continue;
          }
          const excluded = this.excluded(root, directory);
          if (excluded === undefined) {
            return undefined;
          }
          if (excluded) {
            return this.workspace(directory);
          }
          const workspace = await this.workspace(ancestor);
          return workspace?.packages.some((member) => member.directory === directory)
            ? workspace
            : undefined;
        }
        return this.workspace(directory);
      }
      if (explicit || directory === ".") {
        return undefined;
      }
      directory = path.posix.dirname(directory);
    }
    return undefined;
  }
}

const indices = new WeakMap<RepositoryScanContext, CargoProjectIndex>();
export function clearCargoProjectIndex(scan: RepositoryScanContext): void {
  indices.delete(scan);
}

export function cargoProjectIndex(scan: RepositoryScanContext): CargoProjectIndex {
  let index = indices.get(scan);
  if (!index) {
    index = new CargoProjectIndex(scan);
    indices.set(scan, index);
  }
  return index;
}
