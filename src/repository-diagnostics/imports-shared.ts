import { packageJsonHasDependency } from "../repository-package-helpers.ts";
import type { RepositorySignals } from "../repository-signals/types.ts";
import type { WorkflowDocument } from "../workflow.ts";
import type { RepositoryScanContext } from "../repository-scan-context.ts";
import { largeFileCandidateIndex } from "./large-file-candidates.ts";
import { workflowStepTextMatches } from "../rules/shared/workflow-analysis.ts";
import { type GradedEvidence, strong, medium, weak } from "../rules/shared/evidence.ts";

export async function looksLikeJavaScriptRepository(
  scanContext: RepositoryScanContext,
): Promise<GradedEvidence<boolean>> {
  const rootEntries = await scanContext.readDirectoryEntries(scanContext.repoRoot);
  const rootNames = new Set(rootEntries.map((entry) => entry.name));
  if (rootNames.has("package.json")) {
    return strong(true, "package.json at root");
  }
  if (rootNames.has("tsconfig.json")) {
    return strong(true, "tsconfig.json at root");
  }
  if (rootNames.has("jsconfig.json")) {
    return strong(true, "jsconfig.json at root");
  }

  for (const name of ["vercel.json", "wrangler.toml", "amplify.yml", "amplify.yaml"] as const) {
    if (rootNames.has(name)) {
      return medium(true, `${name} at root`);
    }
  }

  for (const entry of rootEntries) {
    if (!entry.isDirectory()) {
      continue;
    }
    const subEntries = await scanContext.readDirectoryEntries(scanContext.resolve(entry.name));
    const subNames = new Set(subEntries.map((e) => e.name));
    if (subNames.has("package.json")) {
      return medium(true, `package.json in ${entry.name}/`);
    }
    if (subNames.has("tsconfig.json")) {
      return medium(true, `tsconfig.json in ${entry.name}/`);
    }
    if (subNames.has("jsconfig.json")) {
      return medium(true, `jsconfig.json in ${entry.name}/`);
    }
  }

  return weak(false);
}

export async function looksLikeJavaScriptFrameworksRepository(
  scanContext: RepositoryScanContext,
): Promise<GradedEvidence<boolean>> {
  const packageJsonEntry = await scanContext.loadPackageJson();
  const packageJson = packageJsonEntry.value;
  if (!packageJson) {
    return weak(false);
  }

  if (packageJsonHasDependency(packageJson, "next")) {
    return strong(true, "next");
  }
  if (packageJsonHasDependency(packageJson, "tailwindcss")) {
    return strong(true, "tailwindcss");
  }
  if (packageJsonHasDependency(packageJson, "jest")) {
    return medium(true, "jest");
  }

  for (const pkg of [
    "@storybook/react",
    "@storybook/vue",
    "@storybook/angular",
    "@storybook/svelte",
    "@storybook/html",
    "@storybook/web-components",
  ] as const) {
    if (packageJsonHasDependency(packageJson, pkg)) {
      return medium(true, pkg);
    }
  }

  return weak(false);
}

export async function looksLikeRustRepository(
  scanContext: RepositoryScanContext,
): Promise<GradedEvidence<boolean>> {
  const exists = await scanContext.pathExists(scanContext.resolve("Cargo.toml"));
  return exists ? strong(true, "Cargo.toml") : weak(false);
}

export function isAllowedSvgComponentImporterPath(relativePath: string): boolean {
  const pathSegments = relativePath.replace(/\\/g, "/").split("/");
  return pathSegments.includes("icons") || pathSegments.includes("icon-components");
}

export async function repositoryUsesMui(scanContext: RepositoryScanContext): Promise<boolean> {
  const packageJsonEntry = await scanContext.loadPackageJson();
  const packageJson = packageJsonEntry.value;
  if (!packageJson) {
    return false;
  }

  return (
    packageJsonHasDependency(packageJson, "@mui/material") ||
    packageJsonHasDependency(packageJson, "@mui/icons-material") ||
    packageJsonHasDependency(packageJson, "@mui/system")
  );
}

export function nextjsHasAutomaticMuiImportOptimization(repository: RepositorySignals): boolean {
  const { nextjsMajor, nextjsMinor } = repository.frameworks;
  return (
    typeof nextjsMajor === "number" &&
    typeof nextjsMinor === "number" &&
    (nextjsMajor > 13 || (nextjsMajor === 13 && nextjsMinor >= 5))
  );
}

function repositoryUsesViteFamily(repository: RepositorySignals): boolean {
  const { usesVite, usesAstro, usesSvelteKit, usesSolidStart } = repository.frameworks;
  return usesVite || usesAstro || usesSvelteKit || usesSolidStart;
}

export async function shouldScanExplicitImportExtensions(
  repository: RepositorySignals,
  scanContext: RepositoryScanContext,
): Promise<boolean> {
  return (
    repository.looksLargeOrComplex &&
    repositoryUsesViteFamily(repository) &&
    Boolean(repository.primaryWorkflowPath) &&
    (await looksLikeJavaScriptRepository(scanContext)).value
  );
}

const pytestConfigFileNames = ["pytest.ini", "pyproject.toml", "setup.cfg", "tox.ini"] as const;

export async function repositoryLooksPytestHeavy(
  scanContext: RepositoryScanContext,
  workflows: WorkflowDocument[],
): Promise<GradedEvidence<boolean>> {
  for (const fileName of pytestConfigFileNames) {
    const filePath = scanContext.resolve(fileName);
    if (!(await scanContext.pathExists(filePath))) {
      continue;
    }
    if (fileName === "pytest.ini") {
      return strong(true, "pytest.ini at root");
    }
    // A pyproject/tox/setup file exists in almost every Python project. Only
    // treat it as pytest evidence when it actually mentions pytest.
    const text = await scanContext.readTextFileOrWarn(filePath);
    if (text && /\bpytest\b/i.test(text)) {
      return strong(true, `${fileName} mentions pytest`);
    }
  }

  for (const workflow of workflows) {
    if (workflowStepTextMatches(workflow, /\bpytest\b/)) {
      return medium(true, "pytest in workflow");
    }
  }

  return weak(false);
}

export async function repositoryLooksLargeFilesHeavy(
  scanContext: RepositoryScanContext,
): Promise<GradedEvidence<boolean>> {
  if ((await largeFileCandidateIndex(scanContext).gate()).length > 0) {
    return strong(true, "large file suffix found");
  }
  return weak(false);
}
