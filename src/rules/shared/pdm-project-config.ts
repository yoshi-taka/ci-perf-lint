import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import type { RepositoryScanContext } from "../../repository-scan-context.ts";
import { readPythonProjectMetadata } from "../../python-project-metadata.ts";

export type PdmUvSetting = boolean | "unset" | "unknown";
interface PdmProjectConfig {
  directory: string;
  useUv: PdmUvSetting;
}

/** Literal paths only; never reinterpret dynamic/outside paths as root. */
export function pdmLiteralDirectory(value: string): string | undefined {
  if (!value || !/^[A-Za-z0-9_@./ -]+$/.test(value) || path.posix.isAbsolute(value)) {
    return undefined;
  }
  const normalized = path.posix.normalize(value);
  return normalized === ".." || normalized.startsWith("../") ? undefined : normalized;
}

/** A per-rule snapshot reader. No user config, global fallback project or linked files. */
export function createPdmProjectReader(context: RepositoryScanContext) {
  const cache = new Map<string, Promise<PdmProjectConfig | undefined>>();
  let root: Promise<string | undefined> | undefined;
  const canonicalRoot = () => (root ??= realpath(context.repoRoot).catch(() => undefined));
  const owned = async (relative: string) => {
    const resolved = await realpath(context.resolve(relative)).catch(() => undefined);
    const canonical = await canonicalRoot();
    return (
      resolved !== undefined &&
      canonical !== undefined &&
      resolved === path.resolve(canonical, relative)
    );
  };
  const config = async (directory: string): Promise<PdmProjectConfig | undefined> => {
    if (await context.pathExists(context.resolve(directory, ".pdm.toml"))) {
      return undefined;
    }
    const relative = path.posix.join(directory, "pdm.toml");
    if (!(await context.pathExists(context.resolve(relative)))) {
      return { directory, useUv: "unset" };
    }
    if (!(await owned(relative))) {
      return undefined;
    }
    const text = await context.readTextFileOrWarn(context.resolve(relative));
    const metadata = text === undefined ? undefined : readPythonProjectMetadata(text, true);
    return metadata ? { directory, useUv: metadata.pdmUseUv ?? "unset" } : undefined;
  };
  const read = async (cwd: string): Promise<PdmProjectConfig | undefined> => {
    if (
      !(await owned(cwd)) ||
      !(await stat(context.resolve(cwd)).then(
        (entry) => entry.isDirectory(),
        () => false,
      ))
    ) {
      return undefined;
    }
    let directory = cwd;
    for (let depth = 0; depth < 128; depth++) {
      const manifest = path.posix.join(directory, "pyproject.toml");
      if (await context.pathExists(context.resolve(manifest))) {
        if (!(await owned(manifest))) {
          return undefined;
        }
        const text = await context.readTextFileOrWarn(context.resolve(manifest));
        if (text === undefined || !readPythonProjectMetadata(text)) {
          return undefined;
        }
        return config(directory);
      }
      if (directory === ".") {
        break;
      }
      directory = path.posix.dirname(directory);
    }
    // PDM falls back to cwd if no ancestor manifest is found. Require local
    // manager evidence, rather than inventing a root project from a command.
    const lock = path.posix.join(cwd, "pdm.lock");
    if ((await context.pathExists(context.resolve(lock))) && !(await owned(lock))) {
      return undefined;
    }
    if (
      (await context.pathExists(context.resolve(lock))) ||
      (await context.pathExists(context.resolve(cwd, "pdm.toml")))
    ) {
      return config(cwd);
    }
    return undefined;
  };
  return (directory: string): Promise<PdmProjectConfig | undefined> => {
    const literal = pdmLiteralDirectory(directory);
    if (literal === undefined) {
      return Promise.resolve(undefined);
    }
    let result = cache.get(literal);
    if (!result) {
      result = read(literal);
      cache.set(literal, result);
    }
    return result;
  };
}
