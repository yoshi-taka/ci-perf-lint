import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { readTextFile } from "./read-text-file.ts";
import { isMap, isScalar, isSeq, type Node } from "./yaml/index.ts";
import { parseCiYaml } from "./ci-yaml.ts";

export function buildkiteDirectoryForPath(filePath: string): string | undefined {
  let directory = filePath;
  for (;;) {
    if ([".buildkite", "buildkite"].includes(path.basename(directory))) {
      return directory;
    }
    const parent = path.dirname(directory);
    if (parent === directory) {
      return undefined;
    }
    directory = parent;
  }
}

function hasGeneratorDependencies(node: Node | null, depth = 0): boolean {
  if (!node || depth > 100) {
    return false;
  }
  if (isMap(node)) {
    return (
      node.get("source_file_dependencies", true) !== undefined ||
      hasGeneratorDependencies(node.get("steps", true) as Node | null, depth + 1)
    );
  }
  if (isSeq(node)) {
    return node.items.some((item) => hasGeneratorDependencies(item as Node | null, depth + 1));
  }
  return false;
}

async function looksLikePipeline(filePath: string): Promise<boolean> {
  // These files are generator inputs, not directly uploadable pipelines.
  if (/\.rayci\.ya?ml$/i.test(filePath)) {
    return false;
  }
  const canonical = /^pipeline\.(?:ya?ml|json)$/i.test(path.basename(filePath));
  const info = await stat(filePath);
  if (info.size > 5_000_000) {
    return canonical;
  }
  const source = await readTextFile(filePath);
  const doc = parseCiYaml(source, "buildkite");
  if (hasGeneratorDependencies(doc.contents)) {
    return false;
  }
  // Keep canonical names (including malformed documents) visible to parser diagnostics.
  if (canonical) {
    return true;
  }
  if (isMap(doc.contents) && isSeq(doc.contents.get("steps", true))) {
    return true;
  }
  if (isSeq(doc.contents)) {
    // Buildkite also accepts an array of steps without the `steps:` wrapper.
    return (
      doc.contents.items.length > 0 &&
      doc.contents.items.every(
        (item) =>
          (isScalar(item) && (item.value === "wait" || item.value === null)) ||
          (isMap(item) &&
            ["command", "commands", "wait", "block", "input", "trigger", "group", "plugins"].some(
              (key) => item.get(key, true) !== undefined,
            )),
      )
    );
  }
  // A broken named pipeline should not quietly disappear from the audit.
  return doc.errors.length > 0 && /^steps\s*:/m.test(source);
}

/** Static definitions only. Never follow symlinks or execute pipeline generators. */
export async function collectBuildkiteWorkflowFiles(directory: string): Promise<string[]> {
  const found: string[] = [];
  const pending = [directory];
  while (pending.length > 0) {
    const current = pending.pop()!;
    const entries = await readdir(current, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const entryPath = path.join(current, entry.name);
      if (entry.isDirectory() && ![".git", "node_modules"].includes(entry.name)) {
        pending.push(entryPath);
      } else if (
        entry.isFile() &&
        /\.(?:ya?ml|json)$/i.test(entry.name) &&
        (await looksLikePipeline(entryPath))
      ) {
        found.push(entryPath);
      }
    }
  }
  return found.sort((a, b) => a.localeCompare(b));
}
