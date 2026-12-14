import type { RepositoryScanContext } from "../repository-scan-context.ts";

const mypyLockFileNames = ["uv.lock", "poetry.lock"] as const;

const mypyDependencyFileNames = [
  "pyproject.toml",
  "requirements.txt",
  "requirements-dev.txt",
  "dev-requirements.txt",
  "setup.cfg",
  "setup.py",
  "Pipfile",
  "Pipfile.lock",
] as const;

interface DetectedMypyVersion {
  fileName: string;
  line: number;
  version: string;
}

/** Only exact pins count as installed; ranges describe constraints, not a resolved version. */
function extractMypyVersion(line: string): string | undefined {
  const exactRequirement = line.match(/\bmypy(?:\[[^\]]*\])?\s*==\s*["']?(\d+\.\d+(?:\.\d+)?)/);
  if (exactRequirement) {
    return exactRequirement[1];
  }
  const exactAssignment = line.match(
    /^\s*["']?mypy["']?\s*=\s*["'](\d+\.\d+(?:\.\d+)?)["']\s*(?:#.*)?$/,
  );
  return exactAssignment?.[1];
}

function findLineIndex(text: string, predicate: (line: string) => boolean): number {
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (predicate(lines[i]!)) {
      return i;
    }
  }
  return -1;
}

function findLockedMypyVersion(text: string): { line: number; version: string } | undefined {
  const lines = text.split("\n");
  let inMypyBlock = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.trim() === "[[package]]") {
      inMypyBlock = false;
      continue;
    }
    if (/^name\s*=\s*["']mypy["']\s*$/.test(line.trim())) {
      inMypyBlock = true;
      continue;
    }
    if (inMypyBlock) {
      const versionMatch = /^version\s*=\s*["'](\d+\.\d+(?:\.\d+)?)/.exec(line.trim());
      if (versionMatch) {
        return { line: i, version: versionMatch[1]! };
      }
      if (/^name\s*=/.test(line.trim())) {
        inMypyBlock = false;
      }
    }
  }
  return undefined;
}

export async function detectInstalledMypyVersion(
  context: RepositoryScanContext,
): Promise<DetectedMypyVersion | undefined> {
  // Resolved lockfiles describe installed versions; pyproject/requirements only declare them.
  for (const fileName of mypyLockFileNames) {
    const filePath = context.resolve(fileName);
    if (!(await context.pathExists(filePath))) {
      continue;
    }

    const text = await context.readTextFileOrWarn(filePath);
    if (!text) {
      continue;
    }

    const locked = findLockedMypyVersion(text);
    if (locked) {
      return { fileName, line: locked.line, version: locked.version };
    }
  }

  for (const fileName of mypyDependencyFileNames) {
    const filePath = context.resolve(fileName);
    if (!(await context.pathExists(filePath))) {
      continue;
    }

    const text = await context.readTextFileOrWarn(filePath);
    if (!text) {
      continue;
    }

    let detectedVersion: string | undefined;
    const detectedLine = findLineIndex(text, (line) => {
      const version = extractMypyVersion(line);
      if (version) {
        detectedVersion = version;
        return true;
      }
      return false;
    });

    if (detectedLine >= 0 && detectedVersion) {
      return { fileName, line: detectedLine, version: detectedVersion };
    }
  }

  return undefined;
}
