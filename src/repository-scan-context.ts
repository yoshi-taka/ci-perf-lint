import type { Dirent } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { readTextFile } from "./read-text-file.ts";
import { clearShared } from "./repository-diagnostics/source-shared-records.ts";
import { clearCargoProjectIndex } from "./cargo-projects.ts";
import { createRgRelativePath } from "./repository-relative-path.ts";
import { spawn } from "node:child_process";
import path from "node:path";
import { dependencySectionsOf } from "./repository-package-helpers.ts";
import { hasBun } from "./bun.ts";
import { discoverWorkspacePackageJsonPaths } from "./repository-workspaces.ts";
import { discoverPythonProjectDirectories } from "./repository-python-workspaces.ts";
import type { AnalysisWarning } from "./types.ts";
import type { ParsedMakefile } from "./rules/shared/makefile-parser.ts";

interface PackageJsonEntry {
  path: string;
  text?: string;
  value?: Record<string, unknown>;
}

interface WalkFilesOptions {
  ignoredDirectories?: ReadonlySet<string>;
  include?: (relativePath: string) => boolean;
  cacheKey?: string;
}

/** Bounds for the in-process listing; larger trees are left to the native scanner. */
const WALK_DIRECTORY_LIMIT = 50;
const WALK_FILE_LIMIT = 500;

/** File-list scanner: bgrep (Blood's ripgrep-compatible searcher). */
const GREP_BINARIES: readonly string[] = ["bgrep"];

const DEFAULT_IGNORED_DIRECTORIES = new Set([
  ".git",
  "node_modules",
  "vendor",
  "dist",
  "build",
  ".next",
  ".turbo",
  "coverage",
  ".nuxt",
  "target",
  ".gradle",
  "__pycache__",
  ".venv",
  "venv",
  ".tox",
  ".terraform",
]);

function buildIgnoredDirectoryPattern(directories: ReadonlySet<string>): RegExp {
  if (directories.size === 0) {
    return /$^/;
  }
  const names = [...directories]
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  return new RegExp(`(?:^|/)(?:${names})(?:/|$)`);
}

export class LruMap<K, V> extends Map<K, V> {
  readonly #maxSize: number;
  readonly #ttl: number;
  readonly #timestamps = new Map<K, number>();

  constructor(maxSize: number, ttl?: number) {
    super();
    this.#maxSize = maxSize;
    this.#ttl = ttl ?? 0;
  }

  override get(key: K): V | undefined {
    const value = super.get(key);
    if (value === undefined) {
      return undefined;
    }

    if (this.#ttl > 0) {
      const timestamp = this.#timestamps.get(key);
      if (timestamp !== undefined && Date.now() - timestamp > this.#ttl) {
        this.delete(key);
        return undefined;
      }
    }

    return value;
  }

  override set(key: K, value: V): this {
    if (super.has(key)) {
      super.delete(key);
    } else if (this.size >= this.#maxSize) {
      const firstKey = this.keys().next().value;
      if (firstKey !== undefined) {
        this.delete(firstKey);
      }
    }
    super.set(key, value);
    if (this.#ttl > 0) {
      this.#timestamps.set(key, Date.now());
    }
    return this;
  }

  override delete(key: K): boolean {
    this.#timestamps.delete(key);
    return super.delete(key);
  }

  override clear(): void {
    this.#timestamps.clear();
    super.clear();
  }
}

export class RepositoryScanContext {
  #pythonProjectDirectories: Promise<readonly string[]> | undefined;
  readonly pythonWorkspaceWarnings: AnalysisWarning[] = [];
  readonly repoRoot: string;
  readonly warnings: AnalysisWarning[];
  readonly #packageJsonLoads = new LruMap<string, Promise<PackageJsonEntry>>(64);
  readonly #dependencyIndexLoads = new LruMap<string, Promise<ReadonlySet<string>>>(64);
  readonly #pathExistsLoads = new LruMap<string, Promise<boolean>>(256);
  readonly #textFileLoads = new LruMap<string, Promise<string | undefined>>(256);
  readonly #textFileLinesLoads = new LruMap<string, Promise<string[] | undefined>>(256);
  readonly #directoryEntryLoads = new LruMap<string, Promise<Dirent[]>>(4096);
  readonly #walkFileLoads = new LruMap<string, Promise<string[]>>(64);
  readonly #parsedMakefileLoads = new LruMap<string, Promise<ParsedMakefile | null>>(64);
  #workspacePackageJsonPaths: Promise<readonly string[]> | undefined;
  #workspaceDiscoveryWarnings: readonly AnalysisWarning[] = [];
  #rgFileListPromise: Promise<string[] | null> | null = null;
  #rgFileDirectories: readonly string[] | null = null;
  #sortedFiles: Promise<readonly string[]> | undefined;
  #filePathSet: Set<string> | null | undefined;
  #hasGitDir: boolean | undefined;

  constructor(repoRoot: string, warnings: AnalysisWarning[]) {
    this.repoRoot = repoRoot;
    this.warnings = warnings;
  }

  warmup(): void {
    void this.#getRgFileList();
  }

  async #hasGitDirectory(): Promise<boolean> {
    if (this.#hasGitDir !== undefined) {
      return this.#hasGitDir;
    }

    try {
      await stat(path.join(this.repoRoot, ".git"));
      this.#hasGitDir = true;
    } catch {
      this.#hasGitDir = false;
    }

    return this.#hasGitDir;
  }

  async hasGitDirectory(): Promise<boolean> {
    return this.#hasGitDirectory();
  }

  async estimatedFileCount(): Promise<number | null> {
    // Reuse the warmed file index instead of enumerating the tree a second time
    // via `git ls-files`: the scan phase fetches this index regardless, so the
    // git spawn was purely additive process work. Count what the scan actually
    // visits: the raw index still contains ignored directories such as .git,
    // which the walk drops. `git ls-files` remains the fallback when the index
    // is unavailable (rg missing on a tree the in-process walk cannot cover).
    const files = await this.#getRgFileList();
    if (files !== null) {
      return (await this.walkFiles(".")).length;
    }
    if (await this.#hasGitDirectory()) {
      try {
        if (hasBun) {
          const proc = Bun.spawn(["git", "-C", this.repoRoot, "ls-files"], {
            stdio: ["ignore", "pipe", "pipe"],
          });
          const [exitCode, stdout] = await Promise.all([
            proc.exited,
            new Response(proc.stdout).text(),
          ]);
          if (exitCode === 0) {
            return stdout === "" ? 0 : stdout.trimEnd().split("\n").length;
          }
        } else {
          const proc = spawn("git", ["-C", this.repoRoot, "ls-files"], {
            stdio: ["ignore", "pipe", "pipe"],
          });
          const chunks: string[] = [];
          for await (const chunk of proc.stdout) {
            chunks.push(chunk.toString());
          }
          const stdout = chunks.join("");
          const exitCode = await new Promise<number>((resolve) => {
            proc.on("close", resolve);
          });
          if (exitCode === 0) {
            return stdout === "" ? 0 : stdout.trimEnd().split("\n").length;
          }
        }
      } catch {
        // git not available
      }
    }
    // Non-git trees or a failing git fallback still need a count for rules
    // that gate on repository size; walk without the small-tree cap.
    return (await this.walkFiles(".")).length;
  }

  warn(source: string, message: string): void {
    this.warnings.push({ kind: "scan-warning", source, message });
  }

  resolve(...parts: string[]): string {
    return path.join(this.repoRoot, ...parts);
  }

  async pathExists(targetPath: string): Promise<boolean> {
    if (this.#filePathSet) {
      // Files visible in the rg file index return true immediately.
      // Files NOT in the index fall through to the cached-stat path —
      // they may exist but be gitignored.
      const relative = path.relative(this.repoRoot, targetPath);
      if (this.#filePathSet.has(relative)) {
        return true;
      }
    }

    const existingLoad = this.#pathExistsLoads.get(targetPath);
    if (existingLoad) {
      return existingLoad;
    }

    const pathExistsLoad = (async () => {
      try {
        await stat(targetPath);
        return true;
      } catch {
        return false;
      }
    })();
    this.#pathExistsLoads.set(targetPath, pathExistsLoad);

    return pathExistsLoad;
  }

  // Batch existence check for repo-root files.
  // Uses the in-memory rg file index directly — no path.relative,
  // no stat(), no microtask interleaving from async.
  // Returns the first matching filename or null.
  async findRootFile(filenames: readonly string[]): Promise<string | null> {
    if (this.#filePathSet) {
      for (const name of filenames) {
        if (this.#filePathSet.has(name)) {
          return name;
        }
      }
      return null;
    }
    for (const name of filenames) {
      if (await this.pathExists(this.resolve(name))) {
        return name;
      }
    }
    return null;
  }

  usesStandardTextReader(): boolean {
    return this.readTextFileOrWarn === standardTextReader;
  }

  async readTextFileOrWarn(filePath: string): Promise<string | undefined> {
    const existingLoad = this.#textFileLoads.get(filePath);
    if (existingLoad) {
      return existingLoad;
    }

    const textFileLoad = (async () => {
      try {
        return await readTextFile(filePath);
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        this.warn(filePath, `Failed to read file while collecting repository signals: ${detail}`);
        return undefined;
      }
    })();
    this.#textFileLoads.set(filePath, textFileLoad);

    return textFileLoad;
  }

  async readTextFileLinesOrWarn(filePath: string): Promise<string[] | undefined> {
    const existingLoad = this.#textFileLinesLoads.get(filePath);
    if (existingLoad) {
      return existingLoad;
    }

    const linesLoad = (async () => {
      const text = await this.readTextFileOrWarn(filePath);
      if (text === undefined) {
        return undefined;
      }
      return text.split("\n");
    })();
    this.#textFileLinesLoads.set(filePath, linesLoad);

    return linesLoad;
  }

  async parseMakefileAtDir(dirPath: string, makefileName?: string): Promise<ParsedMakefile | null> {
    if (makefileName && path.posix.isAbsolute(makefileName)) {
      return null;
    }
    const cacheKey = makefileName ? `${dirPath}\u0000${makefileName}` : dirPath;
    const existing = this.#parsedMakefileLoads.get(cacheKey);
    if (existing) {
      return existing;
    }

    const parseLoad = (async () => {
      const { parseMakefile } = await import("./rules/shared/makefile-parser.ts");
      const names = makefileName ? [makefileName] : ["GNUmakefile", "makefile", "Makefile"];
      for (const name of names) {
        const fp = path.resolve(dirPath, name);
        const source = await this.readTextFileOrWarn(fp);
        if (source !== undefined) {
          return parseMakefile(source);
        }
      }
      return null;
    })();

    this.#parsedMakefileLoads.set(cacheKey, parseLoad);
    return parseLoad;
  }

  async readDirectoryEntries(dirPath: string): Promise<Dirent[]> {
    const existingLoad = this.#directoryEntryLoads.get(dirPath);
    if (existingLoad) {
      return existingLoad;
    }

    const directoryEntryLoad = readdir(dirPath, { withFileTypes: true }).catch(() => []);
    this.#directoryEntryLoads.set(dirPath, directoryEntryLoad);

    return directoryEntryLoad;
  }

  async *walkFilesIter(relativeDir = ".", options: WalkFilesOptions = {}): AsyncGenerator<string> {
    const ignoredDirectories = new Set([
      ...DEFAULT_IGNORED_DIRECTORIES,
      ...(options.ignoredDirectories ?? []),
    ]);
    const include = options.include ?? (() => true);

    const rgFiles = await this.#getRgFileList();
    if (rgFiles !== null) {
      const prefix = relativeDir === "." ? "" : `${relativeDir}/`;
      const directories = (await this.#getRgFileDirectories()) ?? [];
      const ignoredDirectoryPattern = buildIgnoredDirectoryPattern(ignoredDirectories);
      for (let index = 0; index < rgFiles.length; index++) {
        const relativePath = rgFiles[index]!;
        if (!relativePath.startsWith(prefix)) {
          continue;
        }

        if (!include(relativePath)) {
          continue;
        }

        const directory = directories[index] ?? "";
        if (directory !== "" && ignoredDirectoryPattern.test(directory)) {
          continue;
        }

        yield relativePath;
      }

      return;
    }

    const stack = [
      {
        relativeDir,
        absoluteDir: relativeDir === "." ? this.repoRoot : this.resolve(relativeDir),
      },
    ];

    while (stack.length > 0) {
      const currentDir = stack.pop();
      if (!currentDir) {
        continue;
      }

      const entries = await this.readDirectoryEntries(currentDir.absoluteDir);
      const childDirectories: { relativeDir: string; absoluteDir: string }[] = [];

      for (const entry of entries) {
        const relativePath =
          currentDir.relativeDir === "."
            ? entry.name
            : path.posix.join(currentDir.relativeDir, entry.name);

        if (entry.isDirectory()) {
          if (!ignoredDirectories.has(entry.name)) {
            childDirectories.push({
              relativeDir: relativePath,
              absoluteDir: this.resolve(relativePath),
            });
          }
          continue;
        }

        if (entry.isFile() && include(relativePath)) {
          yield relativePath;
        }
      }

      for (let index = childDirectories.length - 1; index >= 0; index -= 1) {
        const childDirectory = childDirectories[index];
        if (childDirectory) {
          stack.push(childDirectory);
        }
      }
    }
  }

  async walkFiles(relativeDir = ".", options: WalkFilesOptions = {}): Promise<string[]> {
    const callerIgnored = options.ignoredDirectories ?? new Set<string>();
    const include = options.include ?? (() => true);
    const includeCacheKey = options.cacheKey ?? include.toString();
    const mergedForCache = new Set([...DEFAULT_IGNORED_DIRECTORIES, ...callerIgnored]);
    const cacheKey = JSON.stringify([relativeDir, [...mergedForCache].sort(), includeCacheKey]);
    const existingLoad = this.#walkFileLoads.get(cacheKey);
    if (existingLoad) {
      return existingLoad;
    }

    const walkFileLoad = (async () => {
      const files: string[] = [];

      for await (const relativePath of this.walkFilesIter(relativeDir, {
        ignoredDirectories: callerIgnored,
        include,
      })) {
        files.push(relativePath);
      }

      return files;
    })();
    this.#walkFileLoads.set(cacheKey, walkFileLoad);

    return walkFileLoad;
  }

  /** Full inventory in stable order, sorted once for collectors that need it. */
  sortedFiles(): Promise<readonly string[]> {
    this.#sortedFiles ??= this.walkFiles(".").then((files) => [...files].sort());
    return this.#sortedFiles;
  }

  async pythonFiles(): Promise<string[]> {
    return this.walkFiles(".", {
      cacheKey: "python-files",
      include: (relativePath) => /\.py$/i.test(relativePath),
    });
  }

  async #getRgFileDirectories(): Promise<readonly string[] | null> {
    const files = await this.#getRgFileList();
    if (files === null) {
      return null;
    }
    this.#rgFileDirectories ??= files.map((file) => {
      const normalized = file.replace(/\\/g, "/");
      const lastSlash = normalized.lastIndexOf("/");
      return lastSlash < 0 ? "" : normalized.slice(0, lastSlash);
    });
    return this.#rgFileDirectories;
  }

  async #getRgFileList(): Promise<string[] | null> {
    this.#rgFileListPromise ??= this.#loadFileList().then((files) => {
      if (files) {
        this.#filePathSet = new Set(files);
      } else {
        this.#filePathSet = null;
      }
      return files;
    });

    return this.#rgFileListPromise;
  }

  /**
   * Small trees are cheaper to list in-process: starting the scanner costs about 5 ms
   * regardless of size, while a walk costs about 0.07 ms per directory. Trees that
   * carry git state or ignore files fall back to the scanner so its filtering rules
   * stay authoritative.
   */
  async #walkFileList(): Promise<string[] | null> {
    const root = this.repoRoot;
    const files: string[] = [];
    const pending = [""];
    let directories = 0;

    while (pending.length > 0) {
      const relativeDir = pending.pop()!;
      let entries: Dirent[];
      try {
        entries = await readdir(path.join(root, relativeDir), { withFileTypes: true });
      } catch {
        return null;
      }

      directories += 1;
      if (directories > WALK_DIRECTORY_LIMIT) {
        return null;
      }

      for (const entry of entries) {
        if (entry.name === ".git") {
          return null;
        }
        if (entry.name === ".gitignore" || entry.name === ".ignore") {
          return null;
        }

        const relativePath = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          pending.push(relativePath);
        } else {
          files.push(relativePath);
        }
        if (files.length > WALK_FILE_LIMIT) {
          return null;
        }
      }
    }

    return files;
  }

  async #loadFileList(): Promise<string[] | null> {
    const files = (await this.#walkFileList()) ?? (await this.#listFilesWithGrep());
    return files === null ? null : files.sort();
  }

  async #listFilesWithGrep(): Promise<string[] | null> {
    for (const binary of GREP_BINARIES) {
      const files = await this.#listFilesWithBinary(binary);
      if (files !== "missing") {
        return files;
      }
    }
    return null;
  }

  async #listFilesWithBinary(binary: string): Promise<string[] | null | "missing"> {
    try {
      const repoRoot = this.repoRoot;
      const relativePath = createRgRelativePath(repoRoot);

      // Spawn the grep binary directly: Bun.spawn throws (and node:child_process
      // emits an "error" event) when the binary is missing, which the catch below
      // and the "error" handler report as "missing" so the next candidate runs.
      if (hasBun) {
        const proc = Bun.spawn([binary, "--files", "--hidden", repoRoot], {
          stdio: ["ignore", "pipe", "pipe"],
        });
        const [exitCode, stdout] = await Promise.all([
          proc.exited,
          new Response(proc.stdout).text(),
        ]);
        if (exitCode !== 0) {
          return null;
        }
        return stdout.split("\n").filter(Boolean).map(relativePath);
      }

      const lines: string[] = [];
      let resolveExit: (code: number) => void;
      const exitPromise = new Promise<number>((resolve) => {
        resolveExit = resolve;
      });
      const proc = spawn(binary, ["--files", "--hidden", repoRoot], {
        stdio: ["ignore", "pipe", "pipe"],
      });
      proc.on("error", () => resolveExit!(-1));
      proc.on("close", resolveExit!);

      for await (const chunk of proc.stdout) {
        lines.push(chunk.toString());
      }

      const exitCode = await exitPromise;
      if (exitCode === -1) {
        return "missing";
      }
      if (exitCode !== 0) {
        return null;
      }
      return lines.join("").split("\n").filter(Boolean).map(relativePath);
    } catch {
      return "missing";
    }
  }

  /** Root first, then sorted declared workspace manifests; cached for this scan. */
  workspacePackageJsonPaths(): Promise<readonly string[]> {
    this.#workspacePackageJsonPaths ??= (async () => {
      const warnings: AnalysisWarning[] = [];
      const paths = await discoverWorkspacePackageJsonPaths(this, warnings);
      this.#workspaceDiscoveryWarnings = warnings;
      return paths;
    })();
    return this.#workspacePackageJsonPaths;
  }

  get workspaceDiscoveryWarnings(): readonly AnalysisWarning[] {
    return this.#workspaceDiscoveryWarnings;
  }

  pythonProjectDirectories(): Promise<readonly string[]> {
    this.#pythonProjectDirectories ??= discoverPythonProjectDirectories(
      this,
      this.pythonWorkspaceWarnings,
    );
    return this.#pythonProjectDirectories;
  }

  async loadPackageJson(relativePath = "package.json"): Promise<PackageJsonEntry> {
    const packageJsonPath = path.isAbsolute(relativePath)
      ? relativePath
      : this.resolve(relativePath);
    const existingLoad = this.#packageJsonLoads.get(packageJsonPath);
    if (existingLoad) {
      return existingLoad;
    }

    const packageJsonLoad = (async () => {
      if (!(await this.pathExists(packageJsonPath))) {
        return { path: packageJsonPath };
      }

      const rawText = await this.readTextFileOrWarn(packageJsonPath);
      if (!rawText) {
        return { path: packageJsonPath };
      }

      let packageJsonValue: Record<string, unknown> | undefined;
      try {
        const parsed = JSON.parse(rawText) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          packageJsonValue = parsed as Record<string, unknown>;
        } else {
          this.warn(packageJsonPath, "Expected a JSON object while collecting repository signals.");
        }
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        this.warn(
          packageJsonPath,
          `Failed to parse JSON while collecting repository signals: ${detail}`,
        );
      }

      return {
        path: packageJsonPath,
        text: rawText,
        value: packageJsonValue,
      };
    })();
    this.#packageJsonLoads.set(packageJsonPath, packageJsonLoad);

    return packageJsonLoad;
  }

  async loadDependencyIndex(relativePath = "package.json"): Promise<ReadonlySet<string>> {
    const packageJsonPath = path.isAbsolute(relativePath)
      ? relativePath
      : this.resolve(relativePath);
    const existingLoad = this.#dependencyIndexLoads.get(packageJsonPath);
    if (existingLoad) {
      return existingLoad;
    }

    const dependencyIndexLoad = (async () => {
      const packageJson = await this.loadPackageJson(relativePath);
      const packageJsonValue = packageJson.value;
      if (!packageJsonValue) {
        return new Set<string>();
      }

      const dependencyNames = new Set<string>();
      for (const section of dependencySectionsOf(packageJsonValue)) {
        if (!section || typeof section !== "object" || Array.isArray(section)) {
          continue;
        }

        for (const dependencyName of Object.keys(section)) {
          dependencyNames.add(dependencyName);
        }
      }

      return dependencyNames;
    })();
    this.#dependencyIndexLoads.set(packageJsonPath, dependencyIndexLoad);

    return dependencyIndexLoad;
  }

  clearCaches(): void {
    clearCargoProjectIndex(this);
    this.#pythonProjectDirectories = undefined;
    this.pythonWorkspaceWarnings.length = 0;
    clearShared(this);
    this.#packageJsonLoads.clear();
    this.#dependencyIndexLoads.clear();
    this.#pathExistsLoads.clear();
    this.#textFileLoads.clear();
    this.#textFileLinesLoads.clear();
    this.#directoryEntryLoads.clear();
    this.#walkFileLoads.clear();
    this.#parsedMakefileLoads.clear();
    this.#workspacePackageJsonPaths = undefined;
    this.#workspaceDiscoveryWarnings = [];
    this.#rgFileListPromise = null;
    this.#rgFileDirectories = null;
    this.#sortedFiles = undefined;
    this.#filePathSet = undefined;
    this.#hasGitDir = undefined;
  }
}
// oxlint-disable-next-line typescript/unbound-method -- Identity only, never invoked unbound.
const standardTextReader = RepositoryScanContext.prototype.readTextFileOrWarn;
