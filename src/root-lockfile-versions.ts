import { parseDocument } from "./yaml/index.ts";
import {
  dependencySectionsOf,
  packageJsonDependencyVersionSpec,
} from "./repository-package-helpers.ts";

type RecordValue = Record<string, unknown>;
const registryRangePattern = /^[\w.*+~^<>=| \t]+$/;

function record(value: unknown): RecordValue {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as RecordValue)
    : {};
}

function own(value: unknown, key: string): unknown {
  const object = record(value);
  return Object.hasOwn(object, key) ? object[key] : undefined;
}

function declaration(root: unknown, name: string): unknown {
  for (const section of [
    "devDependencies",
    "dependencies",
    "optionalDependencies",
    "peerDependencies",
  ]) {
    const value = own(own(root, section), name);
    if (value !== undefined) {
      return value;
    }
  }
  return undefined;
}

function exactVersion(value: unknown): string | undefined {
  return typeof value === "string" && /^\d+\.\d+\.\d+(?:\+[\w.-]+)?$/.test(value)
    ? value
    : undefined;
}

function registrySpec(value: unknown, name: string): boolean {
  if (typeof value !== "string") {
    return false;
  }
  const spec = value.trim();
  if (spec.startsWith(`npm:${name}@`)) {
    const range = spec.slice(name.length + 5);
    return registryRangePattern.test(range);
  }
  // Unknown protocols must not borrow the version of a similarly named package.
  return registryRangePattern.test(spec) || /^catalog:[^:\r\n]*$/.test(spec);
}

// Bun's text lockfile is JSON with comments and trailing commas. Never evaluate it.
function parseBunJson(text: string): unknown {
  const tokens: string[] = [];
  for (let i = 0; i < text.length;) {
    const char = text[i]!;
    if (char === '"') {
      const start = i++;
      while (i < text.length) {
        if (text[i] === "\\") {
          i += 2;
        } else if (text[i++] === '"') {
          break;
        }
      }
      tokens.push(text.slice(start, i));
    } else if (text.startsWith("//", i)) {
      i += 2;
      while (i < text.length && text[i] !== "\r" && text[i] !== "\n") {
        i++;
      }
      tokens.push(" ");
    } else if (text.startsWith("/*", i)) {
      const end = text.indexOf("*/", i + 2);
      if (end < 0) {
        throw new Error("Unterminated lockfile comment");
      }
      i = end + 2;
      tokens.push(" ");
    } else {
      tokens.push(char);
      i++;
    }
  }
  // Strings are single tokens, so commas inside strings cannot be changed.
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] !== ",") {
      continue;
    }
    let next = i + 1;
    while (next < tokens.length && /^\s$/.test(tokens[next]!)) {
      next++;
    }
    if (tokens[next] === "}" || tokens[next] === "]") {
      tokens[i] = "";
    }
  }
  return JSON.parse(tokens.join(""));
}

/**
 * pnpm may write a boot document before the project document, and v13 writes
 * JSON-like YAML indented with tabs. Keep the last document and replace tabs
 * outside quoted scalars, which YAML treats as indentation/separation.
 */
function pnpmProjectLockfileText(text: string): string {
  const documents = text.split(/^---[ \t]*\r?\n/m).filter((document) => document.trim() !== "");
  const source = documents.at(-1) ?? text;
  let result = "";
  let quote = "";
  for (let index = 0; index < source.length; index++) {
    const char = source[index]!;
    if (quote === "'") {
      result += char;
      if (char === "'") {
        if (source[index + 1] === "'") {
          result += source[++index];
        } else {
          quote = "";
        }
      }
      continue;
    }
    if (quote === '"') {
      result += char;
      if (char === "\\") {
        result += source[++index] ?? "";
      } else if (char === '"') {
        quote = "";
      }
      continue;
    }
    if (char === "#" && (index === 0 || /\s/.test(source[index - 1]!))) {
      result += char;
      while (
        index + 1 < source.length &&
        source[index + 1] !== "\n" &&
        source[index + 1] !== "\r"
      ) {
        result += source[++index];
      }
    } else if (char === "'" || char === '"') {
      quote = char;
      result += char;
    } else {
      result += char === "\t" ? "  " : char;
    }
  }
  return result;
}

function parsePnpmLockfile(text: string): RecordValue {
  const document = parseDocument(pnpmProjectLockfileText(text), { uniqueKeys: true });
  if (document.errors.length) {
    throw new Error("Invalid lockfile YAML");
  }
  return record(document.toJS({ maxAliasCount: 0 }));
}

// Yarn Classic is not YAML. Read only top-level selectors and their version field.
function classicYarnVersions(text: string): Map<string, string | undefined> {
  const versions = new Map<string, string | undefined>();
  let selectors: string[] = [];
  let version: string | undefined;
  let count = 0;
  const finish = () => {
    for (const selector of selectors) {
      versions.set(selector, versions.has(selector) || count !== 1 ? undefined : version);
    }
  };
  for (const line of text.split(/\r\n|\r|\n/)) {
    if (!line.trim() || line.trimStart().startsWith("#")) {
      continue;
    }
    // SYML's indentation step is exactly two spaces. An invalid nested header
    // must not lend its version field to the preceding root selector.
    const indentation = /^[ \t]*/.exec(line)![0];
    if (indentation.includes("\t") || indentation.length % 2 !== 0) {
      throw new Error("Invalid Yarn lockfile indentation");
    }
    if (/^[^ \t]/.test(line)) {
      finish();
      selectors = [];
      count = 0;
      version = undefined;
      const header = line.trimEnd();
      if (!header.endsWith(":")) {
        continue;
      }
      let rest = header.slice(0, -1).trimEnd();
      while (rest) {
        const match = /^("(?:[^"\\]|\\.)*"|[^\s",]+)[ \t]*(?:,[ \t]*|$)/.exec(rest);
        if (!match) {
          selectors = [];
          break;
        }
        selectors.push(match[1]!.startsWith('"') ? JSON.parse(match[1]!) : match[1]!);
        rest = rest.slice(match[0].length);
        if (!rest && match[0].trimEnd().endsWith(",")) {
          selectors = [];
        }
      }
      continue;
    }
    const field = /^ {2}("(?:[^"\\]|\\.)*"|version)(?:[ \t]*:[ \t]*|[ \t]+)(.*?)[ \t]*$/.exec(line);
    if (!field) {
      continue;
    }
    const key = field[1]!.startsWith('"') ? JSON.parse(field[1]!) : field[1];
    if (key !== "version") {
      continue;
    }
    count++;
    const value = field[2]!;
    version = exactVersion(value.startsWith('"') ? JSON.parse(value) : value);
  }
  finish();
  return versions;
}

// Peer dependency paths nest recursively in pnpm's v9 specification. Validate
// their delimiters without resolving or constructing the peer dependency graph.
function pnpmVersion(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const match = /^(\d+\.\d+\.\d+(?:\+[\w.-]+)?)([\s\S]*)$/.exec(value);
  if (!match) {
    return undefined;
  }
  let depth = 0;
  const suffix = match[2]!;
  for (let index = 0; index < suffix.length; index++) {
    const char = suffix[index]!;
    if (char === "(") {
      depth++;
    } else if (char === ")") {
      if (depth === 0 || suffix[index - 1] === "(") {
        return undefined;
      }
      depth--;
    } else if (depth === 0 || /\s/.test(char)) {
      return undefined;
    }
  }
  return depth === 0 ? match[1] : undefined;
}

function pnpmSpecifierVersion(specifier: unknown): string | undefined {
  if (typeof specifier !== "string") {
    return undefined;
  }
  const direct = pnpmVersion(specifier);
  if (direct) {
    return direct;
  }
  if (specifier.startsWith("npm:")) {
    const target = specifier.slice("npm:".length);
    const separator = target.lastIndexOf("@");
    if (separator > 0) {
      return pnpmVersion(target.slice(separator + 1));
    }
  }
  return undefined;
}

/**
 * A pnpm dependency entry carries a version directly, or omits it when the
 * exact specifier already determines the version (including entries with a
 * `with` peer-binding map).
 */
export function pnpmDependencyVersion(entry: unknown): string | undefined {
  if (typeof entry === "string") {
    return pnpmSpecifierVersion(entry);
  }
  const version = own(entry, "version");
  if (version !== undefined) {
    return pnpmVersion(version);
  }
  return pnpmSpecifierVersion(own(entry, "specifier"));
}

/** Parse once, then read only the selected manifest/importer; never execute packages. */
export interface LockfileSnapshot {
  readonly data: RecordValue;
  readonly classicYarn?: Map<string, string | undefined>;
}

/** Parse a lockfile once; malformed or unsupported input yields undefined. */
export function parseLockfileSnapshot(
  text: string,
  fileName: string,
): LockfileSnapshot | undefined {
  try {
    const classic =
      fileName === "yarn.lock" &&
      /^(?:#[^\r\n]*(?:\r\n|\r|\n))*?#\s+yarn\s+lockfile\s+v1(?:\r\n|\r|\n)/i.test(text);
    const data = classic
      ? {}
      : fileName === "bun.lock"
        ? record(parseBunJson(text))
        : fileName === "package-lock.json"
          ? record(JSON.parse(text))
          : parsePnpmLockfile(text);
    return { data, classicYarn: classic ? classicYarnVersions(text) : undefined };
  } catch {
    // Malformed or unsupported input is not evidence of an installed version.
    return undefined;
  }
}

export function createLockfileVersionReaderFromSnapshot(
  fileName: string,
  snapshot: LockfileSnapshot | undefined,
): (manifest: RecordValue, directory?: string, dependency?: string) => Map<string, string> {
  if (!snapshot) {
    return () => new Map();
  }
  const data = snapshot.data;
  const yarn = snapshot.classicYarn;
  // Only formats whose root layout we understand may supply version evidence.
  // Missing version fields retain the existing best-effort legacy behavior.
  const formatVersion = data.lockfileVersion;
  if (
    fileName === "package-lock.json" &&
    formatVersion !== undefined &&
    formatVersion !== 1 &&
    formatVersion !== 2 &&
    formatVersion !== 3
  ) {
    return () => new Map();
  }
  if (
    fileName === "bun.lock" &&
    formatVersion !== undefined &&
    formatVersion !== 0 &&
    formatVersion !== 1 &&
    formatVersion !== 2
  ) {
    return () => new Map();
  }
  return (manifest, directory = "", dependency) => {
    const result = new Map<string, string>();
    const names = new Set(
      dependency
        ? [dependency]
        : dependencySectionsOf(manifest).flatMap((section) => Object.keys(record(section))),
    );
    for (const name of names) {
      const spec = packageJsonDependencyVersionSpec(manifest, name)?.trim();
      if (!spec || !registrySpec(spec, name)) {
        continue;
      }
      let value: unknown;
      if (fileName === "package-lock.json") {
        if (data.lockfileVersion === 1) {
          if (directory === "") {
            value = own(own(data.dependencies, name), "version");
          }
        } else if (registrySpec(declaration(own(data.packages, directory), name), name)) {
          let current = directory;
          let entry: unknown;
          for (;;) {
            entry = own(data.packages, `${current ? `${current}/` : ""}node_modules/${name}`);
            if (entry !== undefined || current === "") {
              break;
            }
            current = current.includes("/") ? current.slice(0, current.lastIndexOf("/")) : "";
          }
          if (
            own(entry, "link") !== true &&
            (own(entry, "name") === undefined || own(entry, "name") === name)
          ) {
            value = own(entry, "version");
          }
        }
      } else if (fileName === "bun.lock") {
        if (registrySpec(declaration(own(data.workspaces, directory), name), name)) {
          // Bun may encode nested overrides by package name rather than directory.
          // Until that resolution is modeled, child importers require one version.
          const candidates =
            directory === ""
              ? []
              : Object.values(record(data.packages)).filter(
                  (entry) =>
                    Array.isArray(entry) &&
                    typeof entry[0] === "string" &&
                    entry[0].startsWith(`${name}@`),
                );
          const versions = new Set(candidates.map((entry) => (entry as string[])[0]));
          const entry =
            directory === ""
              ? own(data.packages, name)
              : versions.size === 1
                ? candidates[0]
                : undefined;
          if (
            Array.isArray(entry) &&
            typeof entry[0] === "string" &&
            entry[0].startsWith(`${name}@`)
          ) {
            value = entry[0].slice(name.length + 1);
          }
        }
      } else if (fileName === "pnpm-lock.yaml") {
        // v13 renamed importers to projects. Before those sections, the
        // lockfile itself represented the root project.
        const projects = data.projects !== undefined ? data.projects : data.importers;
        const root =
          projects === undefined
            ? directory === ""
              ? data
              : undefined
            : own(projects, directory || ".");
        const entry = declaration(root, name);
        const specifier = own(entry, "specifier");
        if (specifier !== undefined && !registrySpec(specifier, name)) {
          continue;
        }
        // v13 records an exact specifier alone when it is also the version.
        value = pnpmDependencyVersion(entry);
      } else if (fileName === "yarn.lock") {
        const selector = `${name}@${spec.startsWith("npm:") ? spec : `npm:${spec}`}`;
        if (yarn) {
          value = yarn.get(`${name}@${spec}`);
        } else {
          const entries = Object.entries(data).filter(([key]) =>
            key.split(/,\s*/).includes(selector),
          );
          if (entries.length === 1) {
            const entry = entries[0]![1];
            const version = exactVersion(own(entry, "version"));
            if (version && own(entry, "resolution") === `${name}@npm:${version}`) {
              value = version;
            }
          }
        }
      }
      const version = exactVersion(value);
      if (version) {
        result.set(name, version);
      }
    }
    return result;
  };
}
