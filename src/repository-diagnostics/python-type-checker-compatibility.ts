import path from "node:path";
import type { RepositoryScanContext } from "../repository-scan-context.ts";
import { alternativePythonTypeCheckers } from "../rules/shared/python-type-checker-commands.ts";

const names = alternativePythonTypeCheckers.join("|");
const requirement = new RegExp(`^(?:${names})(?:\\[|[<>=!~;\\s]|$)`, "i");
const quotedRequirement = new RegExp(
  `["'](?:${names})(?:\\[[\\w,-]+\\])?(?:[<>=!~;\\s][^"']*)?["']`,
  "i",
);
const dependencyKey = new RegExp(`^["']?(?:${names})["']?\\s*=`, "i");
const packageName = new RegExp(`^name\\s*=\\s*["'](?:${names})["']\\s*$`, "i");
const configSection = new RegExp(`^tool\\.(?:${names})(?:\\.|$)`, "i");
const configNames = new Set([
  "ty.toml",
  "pyrightconfig.json",
  "basedpyrightconfig.json",
  "pyrefly.toml",
  "zuban.toml",
]);
const mypyConfigs = new Set(["mypy.ini", ".mypy.ini", "setup.cfg", "pyproject.toml"]);

function codeLine(line: string): string {
  // Conservatively ignore comments; these detectors never execute configuration.
  return line.replace(/\s+#.*$|^\s*#.*$/, "").trim();
}

function hasMypyPlugins(text: string): boolean {
  const lines = text.split("\n").map(codeLine);
  let inMypy = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const header = /^\[([^\]]+)\]/.exec(line);
    if (header) {
      inMypy = ["mypy", "tool.mypy"].includes(header[1]!);
      continue;
    }
    const match = inMypy ? /^plugins\s*=\s*(.*)$/.exec(line) : undefined;
    if (!match) {
      continue;
    }
    let value = match[1]!;
    while (
      i + 1 < lines.length &&
      !/^\[/.test(lines[i + 1]!) &&
      !/^[\w.-]+\s*=/.test(lines[i + 1]!)
    ) {
      value += lines[++i];
    }
    if (value.replace(/[\s[\]"',]/g, "") !== "") {
      return true;
    }
  }
  return false;
}

function manifestHasAlternative(fileName: string, text: string): boolean {
  if (fileName === "package.json" || fileName === "Pipfile.lock") {
    try {
      const data = JSON.parse(text) as Record<string, Record<string, unknown> | undefined>;
      return ["dependencies", "devDependencies", "optionalDependencies", "default", "develop"].some(
        (key) => alternativePythonTypeCheckers.some((name) => data[key]?.[name] !== undefined),
      );
    } catch {
      // An unreadable declaration cannot establish absence of an alternative.
      return true;
    }
  }
  let section = "";
  let dependencyArray = false;
  for (const raw of text.split("\n")) {
    const line = codeLine(raw);
    const header = /^\[([^\]]+)\]/.exec(line);
    if (header) {
      section = header[1]!;
      dependencyArray = false;
      if (fileName === "pyproject.toml" && configSection.test(section)) {
        return true;
      }
      continue;
    }
    if (["uv.lock", "poetry.lock"].includes(fileName)) {
      if (packageName.test(line)) {
        return true;
      }
    } else if (fileName === "Pipfile") {
      if (["packages", "dev-packages"].includes(section) && dependencyKey.test(line)) {
        return true;
      }
    } else if (fileName === "pyproject.toml") {
      if (
        /^tool\.poetry(?:\.group\.[^.]+)?\.(?:dev-)?dependencies$/.test(section) &&
        dependencyKey.test(line)
      ) {
        return true;
      }
      if (/^[\w"'.-]+\s*=\s*\[/.test(line)) {
        dependencyArray =
          ["dependency-groups", "project.optional-dependencies"].includes(section) ||
          (section === "project" && /^dependencies\s*=/.test(line)) ||
          (section === "tool.uv" && /^dev-dependencies\s*=/.test(line));
      } else if (/^[\w"'.-]+\s*=(?!=)/.test(line)) {
        dependencyArray = false;
      }
      if (dependencyArray && quotedRequirement.test(line)) {
        return true;
      }
      if (line.endsWith("]")) {
        dependencyArray = false;
      }
    } else if (requirement.test(line)) {
      return true;
    }
  }
  return false;
}

/** Repository-wide suppression is deliberately conservative, including nested configs. */
export async function hasTypeCheckerCompatibilityBlocker(
  context: RepositoryScanContext,
): Promise<boolean> {
  const files = await context.walkFiles(".", {
    include: (file) => {
      const name = path.basename(file);
      return (
        configNames.has(name) ||
        mypyConfigs.has(name) ||
        ["package.json", "uv.lock", "poetry.lock", "Pipfile", "Pipfile.lock"].includes(name) ||
        /^(?:requirements|dev-requirements|constraints)[\w.-]*\.(?:txt|in|lock)$/.test(name) ||
        /(?:^|\/)(?:requirements|req|reqs)\/.*\.(?:txt|in|lock)$/.test(file)
      );
    },
  });
  for (const file of files) {
    const name = path.basename(file);
    if (configNames.has(name)) {
      return true;
    }
    const text = await context.readTextFileOrWarn(context.resolve(file));
    if (text === undefined) {
      return true;
    }
    if (mypyConfigs.has(name) && hasMypyPlugins(text)) {
      return true;
    }
    if (manifestHasAlternative(name, text)) {
      return true;
    }
  }
  return false;
}

export async function customMypyConfigBlocks(
  context: RepositoryScanContext,
  workingDirectory: string,
  config: string,
): Promise<boolean> {
  const file = path.resolve(context.repoRoot, workingDirectory, config);
  const relative = path.relative(context.repoRoot, file);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    return true;
  }
  if (!(await context.pathExists(file))) {
    return true;
  }
  const text = await context.readTextFileOrWarn(file);
  return text === undefined || hasMypyPlugins(text);
}
