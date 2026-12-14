import type { RepositorySignals } from "../types.ts";
import path from "node:path";
import { realpath } from "node:fs/promises";
import { readPythonProjectMetadata } from "../../python-project-metadata.ts";
import { dependencySectionsOf } from "../../repository-package-helpers.ts";
import type { RepositoryScanContext } from "../../repository-scan-context.ts";
import type { AnyWorkflowDocument } from "../../ci-types.ts";
import { collectCommandEntries } from "../../rules/shared/any-step.ts";
import { textRunsTool, toolInvocations } from "../../rules/shared/tool-command-evidence.ts";
import { pdmBoolean } from "../../rules/shared/pdm-command-context.ts";
import {
  workflowStepEnv,
  workflowWorkingDirectory,
} from "../../rules/shared/workflow-command-context.ts";
import {
  extractPythonVersionLiteral,
  pythonVersionIsBelow311,
  requiresPythonConstrainsBelow311,
} from "../../rules/shared/python-versions.ts";

const pythonToolSignalFileNames = [
  "pyproject.toml",
  "requirements.txt",
  "requirements-dev.txt",
  "dev-requirements.txt",
  "setup.cfg",
  "tox.ini",
  ".pre-commit-config.yaml",
  ".pre-commit-config.yml",
] as const;

const pythonVersionFileNames = [".python-version", "runtime.txt"] as const;

function lineOfIndex(text: string, index: number): number {
  return text.slice(0, Math.max(0, index)).split("\n").length;
}

const hatchConfigFileNames = ["pyproject.toml", "hatch.toml"] as const;

const pdmConfigFileNames = ["pyproject.toml", "pdm.toml"] as const;

/**
 * Files whose presence can produce Python signals. Derived from the collectors'
 * own inputs so the repository-signal gate cannot drift from what they read.
 */
export const pythonSignalFileNames: readonly string[] = [
  ...new Set([
    ...pythonToolSignalFileNames,
    ...pythonVersionFileNames,
    ...hatchConfigFileNames,
    ...pdmConfigFileNames,
    "noxfile.py",
    "pdm.lock",
    "tox.toml",
  ]),
];

const nativeHeavyNodePackages = [
  "sharp",
  "canvas",
  "sqlite3",
  "better-sqlite3",
  "esbuild",
] as const;

const nativeHeavyPythonPackages = ["cryptography", "lxml", "orjson"] as const;

async function loadExistingTextFiles(
  context: RepositoryScanContext,
  fileNames: readonly string[],
  relativeDir = ".",
): Promise<{ fileName: string; relativePath: string; text: string }[]> {
  const loads = await Promise.all(
    fileNames.map(async (fileName) => {
      const relativePath = path.posix.join(relativeDir, fileName);
      const filePath = context.resolve(relativePath);
      if (!(await context.pathExists(filePath))) {
        return undefined;
      }
      if (!(await pythonConfigInsideRepository(context, filePath, relativeDir))) {
        return undefined;
      }

      const text = await context.readTextFileOrWarn(filePath);
      if (!text) {
        return undefined;
      }

      return { fileName, relativePath, text };
    }),
  );

  return loads.filter((entry): entry is { fileName: string; relativePath: string; text: string } =>
    Boolean(entry),
  );
}

export async function pythonConfigInsideRepository(
  context: RepositoryScanContext,
  filePath: string,
  relativeDir: string,
): Promise<boolean> {
  if (relativeDir === ".") {
    return true;
  } // Keep existing root config resolution.
  const [root, resolved] = await Promise.all([
    realpath(context.repoRoot),
    realpath(filePath).catch(() => undefined),
  ]);
  if (!resolved) {
    return false;
  }
  const relative = path.relative(root, resolved);
  if (path.isAbsolute(relative) || relative === ".." || relative.startsWith(`..${path.sep}`)) {
    context.pythonWorkspaceWarnings.push({
      kind: "scan-warning",
      source: path.relative(context.repoRoot, filePath).replace(/\\/g, "/"),
      message: "Python configuration outside the repository was skipped.",
    });
    return false;
  }
  return true;
}

async function collectPythonVersionOccurrences(
  context: RepositoryScanContext,
  signalFiles: { fileName: string; relativePath: string; text: string }[],
  relativeDir = ".",
): Promise<RepositorySignals["python"]["versionOccurrences"]> {
  const occurrences: RepositorySignals["python"]["versionOccurrences"] = [];

  const pushExact = (relativePath: string, text: string, line: number): void => {
    const parsed = extractPythonVersionLiteral(text);
    if (parsed && pythonVersionIsBelow311(parsed.major, parsed.minor)) {
      occurrences.push({
        versionSpec: `${parsed.major}.${parsed.minor}`,
        major: parsed.major,
        minor: parsed.minor,
        path: relativePath,
        line,
      });
    }
  };

  for (const { fileName, relativePath, text } of signalFiles) {
    if (fileName === "pyproject.toml") {
      const metadata = readPythonProjectMetadata(text);
      if (!metadata) {
        context.pythonWorkspaceWarnings.push({
          kind: "scan-warning",
          source: relativePath,
          message:
            "Python version evidence incomplete: unsupported or invalid static pyproject metadata.",
        });
        continue;
      }
      const requirement = metadata.requiresPython;
      if (requirement && requiresPythonConstrainsBelow311(requirement.value)) {
        occurrences.push({
          versionSpec: requirement.value.replace(/\s+/g, " ").trim(),
          path: relativePath,
          line: requirement.line,
        });
      }
    } else if (fileName === "setup.cfg") {
      const match = /^[ \t]*python_requires\s*=\s*([^#;\n]+)/im.exec(text);
      if (match?.[1] && requiresPythonConstrainsBelow311(match[1])) {
        occurrences.push({
          versionSpec: match[1].trim(),
          path: relativePath,
          line: lineOfIndex(text, match.index),
        });
      }
    } else if (fileName === "tox.ini") {
      const basePythonMatches = [
        ...text.matchAll(/^[ \t]*basepython\s*=\s*(?:python)?v?([0-9.]+)/gim),
      ].map((match) => ({
        match,
        version: extractPythonVersionLiteral(match[1] ?? ""),
      }));
      // Mixed old/new environments are compatibility coverage, not a tooling pin.
      if (
        basePythonMatches.some(
          ({ version }) => version && !pythonVersionIsBelow311(version.major, version.minor),
        )
      ) {
        continue;
      }
      const old = basePythonMatches.find(
        ({ version }) => version && pythonVersionIsBelow311(version.major, version.minor),
      );
      if (old?.version) {
        occurrences.push({
          versionSpec: `${old.version.major}.${old.version.minor}`,
          major: old.version.major,
          minor: old.version.minor,
          path: relativePath,
          line: lineOfIndex(text, old.match.index),
        });
      }
    }
  }

  for (const fileName of pythonVersionFileNames) {
    const relativePath = path.posix.join(relativeDir, fileName);
    const filePath = context.resolve(relativePath);
    if (!(await context.pathExists(filePath))) {
      continue;
    }
    if (!(await pythonConfigInsideRepository(context, filePath, relativeDir))) {
      continue;
    }
    const text = await context.readTextFileOrWarn(filePath);
    if (text) {
      const requests = text
        .split(/\r?\n/)
        .map((value, index) => ({ value: value.trim(), line: index + 1 }))
        .filter(({ value }) => value && !value.startsWith("#"));
      if (!requests.length) {
        continue;
      }
      if (
        requests.length !== 1 ||
        !/^(?:(?:cpython|python)[-@])?v?\d+\.\d+(?:\.\d+)?$/.test(requests[0]!.value)
      ) {
        context.pythonWorkspaceWarnings.push({
          kind: "scan-warning",
          source: relativePath,
          message: "Python version evidence incomplete: unsupported or multiple version requests.",
        });
        continue;
      }
      pushExact(relativePath, requests[0]!.value, requests[0]!.line);
    }
  }

  return occurrences;
}

export async function collectPythonSignals(
  context: RepositoryScanContext,
  relativeDir = ".",
): Promise<RepositorySignals["python"]> {
  let usesBlack = false;
  let usesIsort = false;
  let usesRuff = false;
  let usesTox = false;
  let usesNox = false;

  const signalFiles = await loadExistingTextFiles(context, pythonToolSignalFileNames, relativeDir);
  for (const { text: signalText } of signalFiles) {
    usesBlack ||= /\bblack\b|\[tool\.black\]/i.test(signalText);
    usesIsort ||= /\bisort\b|\[tool\.isort\]/i.test(signalText);
    usesRuff ||= /\bruff\b|\[tool\.ruff(?:\.[^\]]+)?\]/i.test(signalText);
    usesTox ||= /(?:^|\s)\[tox\]|\[tool\.tox\]|requires\s*=.*\btox\b|deps\s*=.*\btox\b/i.test(
      signalText,
    );
    usesNox ||= /\bnox\b/i.test(signalText);
  }

  if (!usesNox) {
    usesNox = await context
      .pathExists(context.resolve(relativeDir, "noxfile.py"))
      .catch(() => false);
  }

  const versionOccurrences = await collectPythonVersionOccurrences(
    context,
    signalFiles,
    relativeDir,
  );

  return {
    usesBlack,
    usesIsort,
    usesRuff,
    usesTox,
    usesNox,
    versionOccurrences,
  };
}

/** Version-only pass avoids reading unrelated member requirement/tool files. */
export async function collectPythonVersionSignals(
  context: RepositoryScanContext,
  relativeDir = ".",
): Promise<RepositorySignals["python"]["versionOccurrences"]> {
  const files = await loadExistingTextFiles(
    context,
    ["pyproject.toml", "setup.cfg", "tox.ini"],
    relativeDir,
  );
  return collectPythonVersionOccurrences(context, files, relativeDir);
}

export async function collectHatchSignals(
  context: RepositoryScanContext,
  relativeDir = ".",
  environmentsOnly = relativeDir !== ".",
): Promise<RepositorySignals["hatch"]> {
  let usesHatch = false;
  let usesUvInstaller = false;

  const signalFiles = await loadExistingTextFiles(context, hatchConfigFileNames, relativeDir);
  for (const { text: signalText } of signalFiles) {
    // Workflow callers retain legacy evidence. Repository advice needs actual
    // environment configuration, not just Hatchling build/version metadata.
    usesHatch ||= !environmentsOnly
      ? /\[tool\.hatch(?:\.[^\]]+)?\]|^\[envs?(?:\.[^\]]+)?\]|^\[hatch\./im.test(signalText)
      : /\[tool\.hatch\.envs?(?:\.[^\]]+)?\]|^\[envs?(?:\.[^\]]+)?\]/im.test(signalText);
    if (usesHatch) {
      usesUvInstaller ||= /installer\s*=\s*["']uv["']/i.test(signalText);
    }
  }

  return { usesHatch, usesUvInstaller };
}

const pdmWorkActions = ["install", "sync", "lock", "add", "run", "update"];

function normalizedProjectDir(value: string | undefined): string {
  const normalized = path.posix.normalize((value ?? ".").replaceAll("\\", "/"));
  return normalized.replace(/\/+$/, "") || ".";
}

/** Root evidence keeps its historical scope; nested projects only see their own cwd. */
function entryBelongsToProject(entry: { workingDirectory?: string }, relativeDir: string): boolean {
  const projectDir = normalizedProjectDir(relativeDir);
  if (projectDir === ".") {
    return true;
  }
  const entryDir = normalizedProjectDir(entry.workingDirectory);
  return entryDir === projectDir || entryDir.startsWith(`${projectDir}/`);
}

/** Effective step environment, not a printed assignment or label. */
function workflowEnablesPdmUv(workflow: AnyWorkflowDocument, relativeDir: string): boolean {
  if (workflow.kind !== "github-actions") {
    return false;
  }
  const projectDir = normalizedProjectDir(relativeDir);
  return workflow.jobs.some((job) =>
    job.steps.some((step) => {
      if (!textRunsTool(step.run ?? "", "pdm", pdmWorkActions)) {
        return false;
      }
      if (
        projectDir !== "." &&
        !entryBelongsToProject(
          { workingDirectory: workflowWorkingDirectory(workflow, job, step) },
          relativeDir,
        )
      ) {
        return false;
      }
      const env = workflowStepEnv(workflow, job, step);
      return Object.hasOwn(env, "PDM_USE_UV") && pdmBoolean(env.PDM_USE_UV);
    }),
  );
}

export async function collectPdmSignals(
  context: RepositoryScanContext,
  workflows: readonly AnyWorkflowDocument[] = [],
  relativeDir = ".",
): Promise<RepositorySignals["pdm"]> {
  const signalFiles = await loadExistingTextFiles(context, pdmConfigFileNames, relativeDir);
  const lockPath = context.resolve(relativeDir, "pdm.lock");
  const configPath = context.resolve(relativeDir, "pdm.toml");
  const evidenceWorkflows = workflows;
  let usesPdm =
    ((await context.pathExists(lockPath)) &&
      (await pythonConfigInsideRepository(context, lockPath, relativeDir))) ||
    ((await context.pathExists(configPath)) &&
      (await pythonConfigInsideRepository(context, configPath, relativeDir))) ||
    evidenceWorkflows.some((workflow) =>
      collectCommandEntries(workflow).some(
        (entry) =>
          entryBelongsToProject(entry, relativeDir) &&
          textRunsTool(entry.text, "pdm", pdmWorkActions),
      ),
    );
  let usesUv = false;

  for (const { fileName, text: signalText } of signalFiles) {
    if (fileName === "pdm.toml") {
      usesUv ||= /^\s*use_uv\s*=\s*true\s*(?:#.*)?$/im.test(signalText.split(/^\s*\[/m)[0] ?? "");
    }
  }
  usesUv ||= evidenceWorkflows.some(
    (workflow) =>
      workflowEnablesPdmUv(workflow, relativeDir) ||
      collectCommandEntries(workflow).some(
        (entry) =>
          entryBelongsToProject(entry, relativeDir) &&
          toolInvocations(entry.text).some((words) =>
            /^pdm config (?:--local )?use_uv true$/.test(words.join(" ")),
          ),
      ),
  );

  return { usesPdm, usesUv };
}

export async function collectNativePackageSignals(
  context: RepositoryScanContext,
): Promise<RepositorySignals["nativePackages"]> {
  const node = new Set<string>();
  const python = new Set<string>();

  const packageJsonEntry = await context.loadPackageJson();
  if (packageJsonEntry.value) {
    const packageJson = packageJsonEntry.value;
    for (const section of dependencySectionsOf(packageJson)) {
      if (!section || typeof section !== "object" || Array.isArray(section)) {
        continue;
      }

      for (const packageName of nativeHeavyNodePackages) {
        if (typeof (section as Record<string, unknown>)[packageName] === "string") {
          node.add(packageName);
        }
      }
    }
  }

  const signalFiles = await loadExistingTextFiles(context, pythonToolSignalFileNames);
  for (const { text: signalText } of signalFiles) {
    for (const packageName of nativeHeavyPythonPackages) {
      if (new RegExp(`\\b${packageName}\\b`, "i").test(signalText)) {
        python.add(packageName);
      }
    }
  }

  return {
    node: [...node].sort(),
    python: [...python].sort(),
  };
}
