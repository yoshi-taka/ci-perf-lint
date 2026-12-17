import path from "node:path";
import type { RuleContext } from "../rule-engine.ts";
import type { Diagnostic, RuleMeta } from "../types.ts";
import type { WorkflowDocument, WorkflowJob } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { versionSpecIsBelow } from "../repository-dependency-versions.ts";
import { textRunsTool, toolInvocations } from "./shared/tool-command-evidence.ts";
import { repositoryCommandHead } from "./shared/repository-command-evidence.ts";
import { invocationWorkName } from "./shared/tooling-command-evidence.ts";
import { workflowWorkingDirectory } from "./shared/workflow-command-context.ts";
import { expandPackageScriptSegments, packageScriptMap } from "./shared/npm-script-expansion.ts";

// Sources:
// - https://jestjs.io/ja/docs/upgrading-to-jest30
// - https://oxc.rs/docs/guide/usage/linter/rules/jest/no-alias-methods
const meta = {
  id: "prefer-jest-30-for-jest-29",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/prefer-jest-30-for-jest-29.md",
} satisfies RuleMeta;

/** The script or command a package-manager invocation ultimately runs. */
function packageManagerWorkName(words: string[]): string | undefined {
  if (words[0] === "yarn" && words[1] === "workspace") {
    const rest = words.slice(3);
    return rest[0] === "run" ? rest[1] : rest[0];
  }
  return invocationWorkName(repositoryCommandHead(words));
}

async function jobRunsJest(
  workflow: WorkflowDocument,
  job: WorkflowJob,
  context: RuleContext,
): Promise<boolean> {
  for (const step of job.steps) {
    const run = step.run ?? "";
    if (textRunsTool(run, "jest")) {
      return true;
    }
    for (const words of toolInvocations(run)) {
      const head = repositoryCommandHead(words);
      if (!["npm", "pnpm", "yarn", "bun"].includes(head[0] ?? "")) {
        continue;
      }
      if (packageManagerWorkName(words) !== "test") {
        continue;
      }
      // `bun test` is Bun's own runner, not the package script.
      if (head[0] === "bun" && head[1] === "test" && !head.includes("run")) {
        continue;
      }
      if (await testScriptRunsJest(context, words, workflowWorkingDirectory(workflow, job, step))) {
        return true;
      }
    }
  }
  return false;
}

function normalizeRelativeDirectory(value: string | undefined): string {
  const normalized = path.posix.normalize((value ?? ".").replace(/\\/g, "/"));
  return normalized === "." || normalized === "./"
    ? ""
    : normalized.replace(/^\.\//, "").replace(/\/$/, "");
}

function manifestDirectory(manifestPath: string): string {
  const directory = path.posix.dirname(manifestPath.replace(/\\/g, "/"));
  return directory === "." ? "" : directory;
}

/** `--workspace app`, `-w app`, `--filter app`, `yarn workspace app` and attached forms. */
function workspaceSelector(words: readonly string[]): string | undefined {
  if (words[0] === "yarn" && words[1] === "workspace") {
    return words[2];
  }
  for (let index = 0; index < words.length; index++) {
    const word = words[index]!;
    const attached = /^--(?:workspace|filter)=(.+)$/.exec(word) ?? /^-w=(.+)$/.exec(word);
    if (attached) {
      return attached[1];
    }
    if (["--workspace", "-w", "--filter"].includes(word)) {
      const value = words[index + 1];
      if (value && !value.startsWith("-")) {
        return value;
      }
    }
  }
  return undefined;
}

function directorySelector(words: readonly string[]): string | undefined {
  for (let index = 0; index < words.length; index++) {
    const word = words[index]!;
    const attached = /^--(?:prefix|cwd|dir)=(.+)$/.exec(word) ?? /^-C=(.+)$/.exec(word);
    if (attached) {
      return attached[1];
    }
    if (["--prefix", "--cwd", "--dir", "-C"].includes(word)) {
      const value = words[index + 1];
      if (value && !value.startsWith("-")) {
        return value;
      }
    }
  }
  return undefined;
}

/** Manifest whose test script the package-manager invocation actually runs. */
async function selectTestManifest(
  context: RuleContext,
  manifestPaths: readonly string[],
  words: readonly string[],
  workingDirectory: string,
): Promise<string> {
  const scanContext = context.scanContext;
  const entries = await Promise.all(
    manifestPaths.map(async (manifestPath) => ({
      manifestPath,
      packageJson: scanContext
        ? (await scanContext.loadPackageJson(manifestPath)).value
        : undefined,
    })),
  );

  const workspace = workspaceSelector(words);
  if (workspace !== undefined) {
    const wanted = normalizeRelativeDirectory(workspace);
    const match = entries.find((entry) => {
      const name = entry.packageJson?.name;
      const directory = manifestDirectory(entry.manifestPath);
      return (
        (typeof name === "string" && name === workspace) ||
        directory === wanted ||
        directory.endsWith(`/${wanted}`)
      );
    });
    if (match) {
      return match.manifestPath;
    }
  }

  const directory = normalizeRelativeDirectory(directorySelector(words) ?? workingDirectory);
  let selected: string | undefined;
  for (const entry of entries) {
    const manifestDir = manifestDirectory(entry.manifestPath);
    const inScope =
      directory === manifestDir ||
      directory.startsWith(manifestDir === "" ? "" : `${manifestDir}/`);
    if (
      inScope &&
      (selected === undefined || manifestDir.length > manifestDirectory(selected).length)
    ) {
      selected = entry.manifestPath;
    }
  }
  return selected ?? "package.json";
}

/** `npm test`-style commands only run Jest when the selected test script actually does. */
async function testScriptRunsJest(
  context: RuleContext,
  words: readonly string[],
  workingDirectory: string,
): Promise<boolean> {
  const scanContext = context.scanContext;
  const manifestPaths = scanContext
    ? [...new Set(["package.json", ...(await scanContext.workspacePackageJsonPaths())])]
    : ["package.json"];
  const manifestPath = await selectTestManifest(context, manifestPaths, words, workingDirectory);
  const packageJson = (await scanContext?.loadPackageJson(manifestPath))?.value;
  if (!packageJson) {
    return false;
  }
  const scripts = packageScriptMap(packageJson);
  const testScript = scripts.get("test");
  return testScript
    ? expandPackageScriptSegments(testScript, scripts).some((segment) =>
        textRunsTool(segment, "jest"),
      )
    : false;
}

function typescriptMeetsJest30Minimum(context: RuleContext): boolean {
  const { major, minor } = context.repository.typescript;
  return major !== undefined && (major > 5 || (major === 5 && minor !== undefined && minor >= 4));
}

function jsdomMeetsJest30Compatibility(context: RuleContext): boolean {
  const { jsdomMajor, jsdomEnvironmentMajor } = context.repository.jest;
  return (
    (jsdomMajor !== undefined && jsdomMajor >= 26) ||
    (jsdomEnvironmentMajor !== undefined && jsdomEnvironmentMajor >= 30)
  );
}

export const preferJest30ForJest29Rule = {
  meta,
  async check(workflow: WorkflowDocument, context: RuleContext) {
    const { versionSpec, major, minor } = context.repository.jest;
    const { versionSpec: typescriptVersionSpec } = context.repository.typescript;
    const { jsdomVersionSpec, jsdomEnvironmentVersionSpec } = context.repository.jest;
    if (!versionSpec) {
      return [];
    }

    const fromJest29 =
      major === 29 &&
      typescriptMeetsJest30Minimum(context) &&
      jsdomMeetsJest30Compatibility(context);
    const fromJest30x =
      major === 30 &&
      minor !== undefined &&
      minor < 5 &&
      versionSpecIsBelow(versionSpec, [30, 5, 0]) === true;
    if (!fromJest29 && !fromJest30x) {
      return [];
    }

    const findings: Diagnostic[] = [];
    for (const job of workflow.jobs) {
      if (!(await jobRunsJest(workflow, job, context))) {
        continue;
      }
      findings.push(
        buildDiagnostic(workflow, meta, job.idNode ?? job.node, {
          message: fromJest29
            ? `Job "${job.id}" runs Jest while the repository is on Jest ${versionSpec}; TypeScript ${typescriptVersionSpec} and JSDOM compatibility evidence are already sufficient for a Jest 30.5 migration review.`
            : `Job "${job.id}" runs Jest on Jest ${versionSpec}, below the Jest 30.5 performance release.`,
          why: "Jest 30 is a high-value major for test performance because Jest's packages are bundled into fewer files, reducing module loading overhead, and Jest 30.5 is the notable 30.x performance release: warm module resolution cost drops to roughly a third, per-require overhead in jest-runtime is cut, jest-snapshot lazy-loads babel, semver and synckit so every test process loads about 200 fewer modules, and jest-haste-map stops spawning watchman on warm runs. For a Jest 29 upgrade, the official guide also sets the TypeScript floor at 5.4 and moves the jsdom environment to JSDOM 26.",
          suggestion:
            "Upgrade straight to at least 30.5.1. Run Oxlint `jest/no-alias-methods` first to rewrite removed matcher aliases, follow the Jest 30 upgrade guide for CLI, config, snapshot, and mock API changes, and avoid stopping at 30.5.0 (it had an ESM `#imports` subpath regression fixed in 30.5.1).",
          measurementHint:
            "Compare Jest wall-clock time, startup time, worker memory, and module-load-heavy test jobs before and after upgrading to Jest 30.5.1 or later.",
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}" and upgrade Jest from ${versionSpec} to at least 30.5.1 (not just 30.0). TypeScript is ${typescriptVersionSpec}; JSDOM evidence is ${jsdomVersionSpec ?? jsdomEnvironmentVersionSpec}. Before the upgrade, run or enable Oxlint \`jest/no-alias-methods\` to replace removed matcher aliases, then use https://jestjs.io/ja/docs/upgrading-to-jest30 for the migration checklist, and confirm the run is on 30.5.1 or later.`,
          score: fromJest29 ? 71 : 60,
        }),
      );
    }
    return findings;
  },
};
