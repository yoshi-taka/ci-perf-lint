import type { Stats } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { buildkiteDirectoryForPath, collectBuildkiteWorkflowFiles } from "./buildkite-discovery.ts";
import { collectGitlabLocalIncludes } from "./gitlab-ci-includes.ts";
import { ciKindForPath, type CiKind } from "./ci-types.ts";
import type { AnalysisWarning } from "./types.ts";
import { collectCircleciConfigs } from "./circleci-config-discovery.ts";

interface WorkflowInput {
  path: string;
  kind: CiKind;
  circleciJobName?: string;
  circleciDiscovered?: boolean;
}

interface WorkflowTarget {
  repoRoot: string;
  workflowDirs: string[];
  selectedWorkflowFile?: string;
  rootWorkflowFiles?: string[];
}

async function isDirectory(targetPath: string): Promise<boolean> {
  try {
    return (await stat(targetPath)).isDirectory();
  } catch {
    return false;
  }
}

async function isFile(targetPath: string): Promise<boolean> {
  try {
    return (await stat(targetPath)).isFile();
  } catch {
    return false;
  }
}

async function findCiDirs(baseDir: string): Promise<string[]> {
  const dirs: string[] = [];
  const githubWorkflows = path.join(baseDir, ".github", "workflows");
  const buildkiteDir = path.join(baseDir, ".buildkite");
  const buildkiteDirAlt = path.join(baseDir, "buildkite");
  const depotWorkflows = path.join(baseDir, ".depot", "workflows");
  const avreaWorkflows = path.join(baseDir, ".avrea", "workflows");

  const [isGh, isBk, isBkAlt, isDepot, isAvrea] = await Promise.all([
    isDirectory(githubWorkflows),
    isDirectory(buildkiteDir),
    isDirectory(buildkiteDirAlt),
    isDirectory(depotWorkflows),
    isDirectory(avreaWorkflows),
  ]);

  if (isGh) {
    dirs.push(githubWorkflows);
  }
  if (isBk) {
    dirs.push(buildkiteDir);
  }
  if (isBkAlt) {
    dirs.push(buildkiteDirAlt);
  }
  if (isDepot) {
    dirs.push(depotWorkflows);
  }
  if (isAvrea) {
    dirs.push(avreaWorkflows);
  }

  return dirs;
}

async function hasGitEntry(directory: string): Promise<boolean> {
  const gitPath = path.join(directory, ".git");
  return (await isDirectory(gitPath)) || (await isFile(gitPath));
}

async function isInsideGitRepository(inputPath: string): Promise<boolean> {
  let directory = inputPath;
  for (;;) {
    if (await hasGitEntry(directory)) {
      return true;
    }
    const parent = path.dirname(directory);
    if (parent === directory) {
      return false;
    }
    directory = parent;
  }
}

/**
 * A directory that is not itself inside a git repository but contains git
 * repositories is a workspace, not one monorepo. Callers should analyse each
 * child repository separately so root package/build signals stay scoped.
 */
export async function discoverWorkspaceRepositories(
  inputPath: string,
): Promise<string[] | undefined> {
  const normalizedPath = path.resolve(inputPath);
  if (!(await isDirectory(normalizedPath))) {
    return undefined;
  }
  if (await isInsideGitRepository(normalizedPath)) {
    return undefined;
  }
  let entries;
  try {
    entries = await readdir(normalizedPath, { withFileTypes: true });
  } catch {
    return undefined;
  }
  const repositories: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) {
      continue;
    }
    const candidate = path.join(normalizedPath, entry.name);
    if (await hasGitEntry(candidate)) {
      repositories.push(candidate);
    }
  }
  return repositories.length > 0 ? repositories.sort((a, b) => a.localeCompare(b)) : undefined;
}

export async function resolveWorkflowTarget(inputPath: string): Promise<WorkflowTarget> {
  const normalizedPath = path.resolve(inputPath);
  const baseName = path.basename(normalizedPath);
  const parentName = path.basename(path.dirname(normalizedPath));
  const grandparentName = path.basename(path.dirname(path.dirname(normalizedPath)));

  let stats: Stats;
  try {
    stats = await stat(normalizedPath);
  } catch {
    throw new Error(`Target path not found: ${normalizedPath}`);
  }
  const targetIsDir = stats.isDirectory();
  const targetIsFile = stats.isFile();

  // GitHub Actions: workflows directory
  if (baseName === "workflows" && targetIsDir) {
    return {
      repoRoot: path.dirname(path.dirname(normalizedPath)),
      workflowDirs: [normalizedPath],
    };
  }

  // GitHub Actions: .github directory
  if (baseName === ".github" && targetIsDir) {
    return {
      repoRoot: path.dirname(normalizedPath),
      workflowDirs: [path.join(normalizedPath, "workflows")],
    };
  }

  // GitHub Actions: specific workflow file
  if (
    parentName === "workflows" &&
    grandparentName === ".github" &&
    /\.(ya?ml)$/i.test(baseName) &&
    targetIsFile
  ) {
    return {
      repoRoot: path.dirname(path.dirname(path.dirname(normalizedPath))),
      workflowDirs: [path.dirname(normalizedPath)],
      selectedWorkflowFile: normalizedPath,
    };
  }

  // Depot CI: .depot/workflows directory
  if (baseName === "workflows" && parentName === ".depot" && targetIsDir) {
    return {
      repoRoot: path.dirname(path.dirname(normalizedPath)),
      workflowDirs: [normalizedPath],
    };
  }

  // Depot CI: .depot directory
  if (baseName === ".depot" && targetIsDir) {
    return {
      repoRoot: path.dirname(normalizedPath),
      workflowDirs: [path.join(normalizedPath, "workflows")],
    };
  }

  // Depot CI: specific workflow file
  if (
    parentName === "workflows" &&
    grandparentName === ".depot" &&
    /\.(ya?ml)$/i.test(baseName) &&
    targetIsFile
  ) {
    return {
      repoRoot: path.dirname(path.dirname(path.dirname(normalizedPath))),
      workflowDirs: [path.dirname(normalizedPath)],
      selectedWorkflowFile: normalizedPath,
    };
  }

  // Avrea CI: .avrea/workflows directory
  if (baseName === "workflows" && parentName === ".avrea" && targetIsDir) {
    return {
      repoRoot: path.dirname(path.dirname(normalizedPath)),
      workflowDirs: [normalizedPath],
    };
  }

  // Avrea CI: .avrea directory
  if (baseName === ".avrea" && targetIsDir) {
    return {
      repoRoot: path.dirname(normalizedPath),
      workflowDirs: [path.join(normalizedPath, "workflows")],
    };
  }

  // Avrea CI: specific workflow file
  if (
    parentName === "workflows" &&
    grandparentName === ".avrea" &&
    /\.(ya?ml)$/i.test(baseName) &&
    targetIsFile
  ) {
    return {
      repoRoot: path.dirname(path.dirname(path.dirname(normalizedPath))),
      workflowDirs: [path.dirname(normalizedPath)],
      selectedWorkflowFile: normalizedPath,
    };
  }

  // CircleCI: specific .circleci/config.yml file
  if (
    (baseName === "config.yml" || baseName === "config.yaml") &&
    parentName === ".circleci" &&
    targetIsFile
  ) {
    return {
      repoRoot: path.dirname(path.dirname(normalizedPath)),
      workflowDirs: [],
      rootWorkflowFiles: [normalizedPath],
    };
  }

  // CircleCI: .circleci directory
  if (baseName === ".circleci" && targetIsDir) {
    const configYml = path.join(normalizedPath, "config.yml");
    const configYaml = path.join(normalizedPath, "config.yaml");
    const [hasYml, hasYaml] = await Promise.all([isFile(configYml), isFile(configYaml)]);
    const cfgFiles: string[] = [];
    if (hasYml) {
      cfgFiles.push(configYml);
    }
    if (hasYaml) {
      cfgFiles.push(configYaml);
    }
    return {
      repoRoot: path.dirname(normalizedPath),
      workflowDirs: [],
      rootWorkflowFiles: cfgFiles.length > 0 ? cfgFiles : undefined,
    };
  }

  // GitLab CI: specific .gitlab-ci.yml file
  if (/\.gitlab-ci\.(ya?ml)$/i.test(baseName) && targetIsFile) {
    return {
      repoRoot: path.dirname(normalizedPath),
      workflowDirs: [],
      rootWorkflowFiles: [normalizedPath],
    };
  }

  const buildkiteDirectory = buildkiteDirectoryForPath(normalizedPath);
  if (buildkiteDirectory && (targetIsDir || /\.(?:ya?ml|json)$/i.test(baseName))) {
    return {
      repoRoot: path.dirname(buildkiteDirectory),
      workflowDirs: [targetIsDir ? normalizedPath : path.dirname(normalizedPath)],
      selectedWorkflowFile: targetIsFile ? normalizedPath : undefined,
    };
  }

  // Default: scan repo root for CI dirs and repo-root CI files
  const ciDirs = await findCiDirs(normalizedPath);
  const gitlabCiYml = path.join(normalizedPath, ".gitlab-ci.yml");
  const gitlabCiYaml = path.join(normalizedPath, ".gitlab-ci.yaml");
  const circleCiCfg = path.join(normalizedPath, ".circleci", "config.yml");
  const circleCiCfgYaml = path.join(normalizedPath, ".circleci", "config.yaml");
  const [hasGlYml, hasGlYaml, hasCcYml, hasCcYaml] = await Promise.all([
    isFile(gitlabCiYml),
    isFile(gitlabCiYaml),
    isFile(circleCiCfg),
    isFile(circleCiCfgYaml),
  ]);
  const rootFiles: string[] = [];
  if (hasGlYml) {
    rootFiles.push(gitlabCiYml);
  }
  if (hasGlYaml) {
    rootFiles.push(gitlabCiYaml);
  }
  if (hasCcYml) {
    rootFiles.push(circleCiCfg);
  }
  if (hasCcYaml) {
    rootFiles.push(circleCiCfgYaml);
  }
  return {
    repoRoot: normalizedPath,
    workflowDirs: ciDirs.length > 0 ? ciDirs : [path.join(normalizedPath, ".github", "workflows")],
    rootWorkflowFiles: rootFiles.length > 0 ? rootFiles : undefined,
  };
}

async function listWorkflowFiles(workflowDir: string): Promise<string[]> {
  if (
    ![".github", ".depot", ".avrea"].includes(path.basename(path.dirname(workflowDir))) &&
    buildkiteDirectoryForPath(workflowDir)
  ) {
    return collectBuildkiteWorkflowFiles(workflowDir);
  }
  const entries = await readdir(workflowDir, { withFileTypes: true }).catch(() => []);
  const filePattern = /\.(ya?ml)$/i;

  return entries
    .filter((entry) => entry.isFile() && filePattern.test(entry.name))
    .map((entry) => path.join(workflowDir, entry.name))
    .sort((left, right) => left.localeCompare(right));
}

export async function collectWorkflowInputs(
  target: WorkflowTarget,
  warnings: AnalysisWarning[] = [],
): Promise<WorkflowInput[]> {
  const allFiles: string[] = target.selectedWorkflowFile ? [target.selectedWorkflowFile] : [];
  if (!target.selectedWorkflowFile) {
    for (const workflowDir of target.workflowDirs) {
      const files = await listWorkflowFiles(workflowDir);
      allFiles.push(...files);
    }

    if (target.rootWorkflowFiles) {
      allFiles.push(...target.rootWorkflowFiles);
    }
  }
  const inputs = new Map<string, WorkflowInput>(
    allFiles.map((file) => [file, { path: file, kind: ciKindForPath(file) }]),
  );
  for (const file of allFiles) {
    if (ciKindForPath(file) === "circleci") {
      for (const config of await collectCircleciConfigs(file, target.repoRoot, warnings)) {
        inputs.set(config.path, { ...config, kind: "circleci" });
      }
      continue;
    }
    if (ciKindForPath(file) !== "gitlab-ci") {
      continue;
    }
    for (const included of await collectGitlabLocalIncludes(file, target.repoRoot, warnings)) {
      inputs.set(included, { path: included, kind: "gitlab-ci" });
    }
  }
  return [...inputs.values()].sort((a, b) => a.path.localeCompare(b.path));
}

export async function collectWorkflowFiles(target: WorkflowTarget): Promise<string[]> {
  return (await collectWorkflowInputs(target)).map((input) => input.path);
}
