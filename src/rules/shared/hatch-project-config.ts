import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import type { RepositoryScanContext } from "../../repository-scan-context.ts";
import {
  readPythonProjectMetadata,
  type HatchEnvironmentMetadata,
} from "../../python-project-metadata.ts";

interface HatchProjectConfig {
  directory: string;
  environments: Record<string, HatchEnvironmentMetadata>;
}

export function hatchLiteralDirectory(value: string): string | undefined {
  if (!value || !/^[A-Za-z0-9_@./ -]+$/.test(value) || path.posix.isAbsolute(value)) {
    return undefined;
  }
  const normalized = path.posix.normalize(value);
  return normalized === ".." || normalized.startsWith("../") ? undefined : normalized;
}

/** Nearest project boundary; standalone envs replaces (not deep-merges) tool.hatch.envs. */
export function createHatchProjectReader(context: RepositoryScanContext) {
  const cache = new Map<string, Promise<HatchProjectConfig | undefined>>();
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
  const read = async (cwd: string): Promise<HatchProjectConfig | undefined> => {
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
      const setup = path.posix.join(directory, "setup.py");
      const hasManifest = await context.pathExists(context.resolve(manifest));
      if (hasManifest || (await context.pathExists(context.resolve(setup)))) {
        if (!(await owned(hasManifest ? manifest : setup))) {
          return undefined;
        }
        const standalone = path.posix.join(directory, "hatch.toml");
        const hasStandalone = await context.pathExists(context.resolve(standalone));
        if (hasStandalone && !(await owned(standalone))) {
          return undefined;
        }
        const parse = async (filename: string, format: "standalone" | "pyproject") => {
          const text = await context.readTextFileOrWarn(context.resolve(filename));
          return text === undefined ? undefined : readPythonProjectMetadata(text, false, format);
        };
        const metadata = hasManifest ? await parse(manifest, "pyproject") : undefined;
        const override = hasStandalone ? await parse(standalone, "standalone") : undefined;
        if (
          (hasManifest && (!metadata || metadata.hatchUnknown)) ||
          (hasStandalone && (!override || override.hatchUnknown))
        ) {
          return undefined;
        }
        const environments = override?.hatchHasEnvironments
          ? override.hatchEnvironments
          : (metadata?.hatchEnvironments ?? override?.hatchEnvironments);
        return environments ? { directory, environments } : undefined;
      }
      if (directory === ".") {
        break;
      }
      directory = path.posix.dirname(directory);
    }
    return undefined;
  };
  return (cwd: string) => {
    const literal = hatchLiteralDirectory(cwd);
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

/** Literal inheritance only. Matrices, overrides and custom plugins stay unknown. */
export function hatchEnvironmentUsesUv(
  project: HatchProjectConfig,
  name: string,
): boolean | undefined {
  const visit = (selected: string, active: Set<string>): Record<string, unknown> | undefined => {
    if (active.has(selected) || active.size >= 64) {
      return undefined;
    }
    const environment = project.environments[selected];
    if (!environment && selected !== "default") {
      return undefined;
    }
    if (environment?.unknown) {
      return undefined;
    }
    const values = environment?.values ?? {};
    if (
      (Object.hasOwn(values, "detached") && typeof values.detached !== "boolean") ||
      (Object.hasOwn(values, "template") && typeof values.template !== "string")
    ) {
      return undefined;
    }
    const template = values.detached === true ? selected : (values.template ?? "default");
    if (typeof template !== "string") {
      return undefined;
    }
    if (template === selected) {
      return values;
    }
    const parent = visit(template, new Set([...active, selected]));
    return parent ? { ...parent, ...values } : undefined;
  };
  const values = visit(name, new Set());
  if (!values || (Object.hasOwn(values, "type") && values.type !== "virtual")) {
    return undefined;
  }
  if (Object.hasOwn(values, "uv-path") && typeof values["uv-path"] !== "string") {
    return undefined;
  }
  if (values["uv-path"]) {
    return true;
  }
  if (Object.hasOwn(values, "installer") && !["pip", "uv"].includes(String(values.installer))) {
    return undefined;
  }
  return values.installer === "uv";
}
