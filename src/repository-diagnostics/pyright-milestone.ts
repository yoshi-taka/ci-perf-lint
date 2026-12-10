import path from "node:path";
import type { AnalysisWarning, Diagnostic, RuleMeta } from "../types.ts";
import type { RepositorySignals } from "../repository-signals/types.ts";
import { RepositoryScanContext } from "../repository-scan-context.ts";
import { buildRepositoryDiagnostic } from "./diagnostics.ts";

const meta = {
  id: "prefer-pyright-performance-milestone",
  severity: "warning",
  confidence: "high",
  docsPath: "docs/rules/prefer-pyright-performance-milestone.md",
} satisfies RuleMeta;

interface VersionPin {
  version: string;
  line: number;
}

function tomlLine(raw: string): { text: string; syntax: string } {
  let quote = "";
  let syntax = "";
  for (let i = 0; i < raw.length; i++) {
    const char = raw[i]!;
    if (quote) {
      if (char === "\\" && quote === '"') {
        i++;
      } else if (char === quote) {
        quote = "";
      }
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === "#") {
      return { text: raw.slice(0, i).trim(), syntax };
    } else {
      syntax += char;
    }
  }
  return { text: raw.trim(), syntax };
}

function isBelowMilestone(version: string): boolean {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:\.post\d+)?$/.exec(version);
  if (!match) {
    return false;
  }
  const [, major, minor, patch] = match;
  return (
    Number(major) < 1 ||
    (Number(major) === 1 && (Number(minor) < 1 || (Number(minor) === 1 && Number(patch) < 372)))
  );
}

function findPins(fileName: string, text: string): VersionPin[] {
  const pins: VersionPin[] = [];
  const lines = text.split("\n");
  if (fileName === "uv.lock" || fileName === "poetry.lock") {
    // Only package records, never dependency references or wheel filenames.
    let name: string | undefined;
    let version: VersionPin | undefined;
    let packageRecord = false;
    const flush = () => {
      if (name === "pyright" && version) {
        pins.push(version);
      }
    };
    for (const [index, raw] of lines.entries()) {
      const line = raw.trim();
      if (line.startsWith("[")) {
        flush();
        name = undefined;
        version = undefined;
        packageRecord = /^\[\[package\]\]\s*(?:#.*)?$/.test(line);
      }
      if (!packageRecord) {
        continue;
      }
      const nameMatch = /^name\s*=\s*["']([^"']+)["']\s*(?:#.*)?$/.exec(line);
      const versionMatch = /^version\s*=\s*["']([^"']+)["']\s*(?:#.*)?$/.exec(line);
      if (nameMatch) {
        name = nameMatch[1];
      }
      if (versionMatch) {
        version = { version: versionMatch[1]!, line: index + 1 };
      }
    }
    flush();
    return pins;
  }

  let section = "";
  let dependencyArray = false;
  for (const [index, raw] of lines.entries()) {
    const { text: line, syntax } = tomlLine(raw);
    if (line.startsWith("#")) {
      continue;
    }
    if (fileName === "pyproject.toml") {
      const header = /^\[([^\]]+)\]/.exec(line);
      if (header) {
        section = header[1]!;
        dependencyArray = false;
        continue;
      }
      if (/^tool\.poetry(?:\.group\.[^.]+)?\.(?:dev-)?dependencies$/.test(section)) {
        const pin = /^pyright\s*=\s*["'](\d+\.\d+\.\d+(?:\.post\d+)?)["']\s*(?:#.*)?$/.exec(line);
        if (pin) {
          pins.push({ version: pin[1]!, line: index + 1 });
        }
        continue;
      }
      const arrayStart = /^[\w"'.-]+\s*=\s*\[/.test(line);
      if (arrayStart) {
        dependencyArray =
          section === "dependency-groups" ||
          section === "project.optional-dependencies" ||
          (section === "project" && /^dependencies\s*=/.test(line));
      } else if (/^[\w"'.-]+\s*=(?!=)/.test(line)) {
        dependencyArray = false;
      }
      if (dependencyArray) {
        for (const pin of line.matchAll(
          /["']pyright(?:\[[\w,-]+\])?\s*==\s*(\d+\.\d+\.\d+(?:\.post\d+)?)(?:\s*;[^"']*)?["']/g,
        )) {
          pins.push({ version: pin[1]!, line: index + 1 });
        }
      }
      if (syntax.includes("]")) {
        dependencyArray = false;
      }
      continue;
    }
    const pin = /^pyright(?:\[[\w,-]+\])?\s*==\s*(\d+\.\d+\.\d+(?:\.post\d+)?)(?=\s|;|\\|$)/.exec(
      line,
    );
    if (pin) {
      pins.push({ version: pin[1]!, line: index + 1 });
    }
  }
  return pins;
}

export async function collectPyrightMilestoneDiagnostics(
  repoRoot: string,
  repository: RepositorySignals,
  warnings?: AnalysisWarning[],
  scanContext?: RepositoryScanContext,
): Promise<Diagnostic[]> {
  const context = scanContext ?? new RepositoryScanContext(repoRoot, warnings ?? []);
  const files = await context.walkFiles(".", {
    include: (file) => {
      const name = path.basename(file);
      return (
        ["pyproject.toml", "poetry.lock", "uv.lock"].includes(name) ||
        /^(?:requirements|dev-requirements|constraints)[\w.-]*\.(?:txt|in|lock)$/.test(name) ||
        /(?:^|\/)(?:requirements|req|reqs)\/.*\.(?:txt|in|lock)$/.test(file)
      );
    },
  });
  for (const file of files.sort()) {
    const text = await context.readTextFileOrWarn(context.resolve(file));
    if (!text) {
      continue;
    }
    const pin = findPins(path.basename(file), text).find((entry) =>
      isBelowMilestone(entry.version),
    );
    if (!pin) {
      continue;
    }
    return [
      buildRepositoryDiagnostic(repository, meta, {
        location: { path: file, line: pin.line, column: 1 },
        message: `Pyright ${pin.version} is pinned below the 1.1.372 performance milestone.`,
        why: "Pyright 1.1.372 optimized internal data structures for V8, with an upstream-reported average 12% improvement in type-analyzer performance. End-to-end CI savings depend on the project.",
        suggestion:
          "Upgrade the Pyright pin to at least 1.1.372, regenerate the relevant lockfile, and review any changed diagnostics.",
        measurementHint:
          "Compare Pyright wall-clock time on the same runner and inputs before and after upgrading.",
        aiHandoff: `Review the Pyright ${pin.version} pin in ${file}. Upgrade to at least 1.1.372 and refresh the relevant lockfile. Run the existing type-check command and review diagnostic changes; do not suppress new errors automatically or change checking scope.`,
        score: 30,
      }),
    ];
  }
  return [];
}
