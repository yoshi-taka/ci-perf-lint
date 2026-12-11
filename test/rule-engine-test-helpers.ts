import { testTempRoot } from "./temp-root.ts";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseWorkflow } from "../src/workflow.ts";
import type { RepositorySignals } from "../src/repository-signals/types.ts";
import type { Diagnostic } from "../src/types.ts";

export function createSignals(): RepositorySignals {
  return {
    workflowCount: 1,
    heavyWorkflowCount: 0,
    reusableWorkflowJobCount: 0,
    compositeActionCount: 0,
    hasMonorepoMarkers: false,
    looksLargeOrComplex: false,
    docker: { hasBakeFile: false },
    stackedDiffs: { likelyUsed: false, evidence: [] },
    similarWorkflows: {
      concurrency: [],
      timeoutMinutes: [],
      dependencyCache: [],
      deepCheckout: [],
      pathsFilter: [],
      nonCodeIgnore: [],
      index: {
        concurrency: new Map(),
        timeoutMinutes: new Map(),
        dependencyCache: new Map(),
        deepCheckout: new Map(),
        pathsFilter: new Map(),
        nonCodeIgnore: new Map(),
      },
    },
    repoPrecedents: {
      concurrency: [],
      timeoutMinutes: [],
      dependencyCache: [],
      shallowCheckout: [],
      pathsFilter: [],
      nonCodeIgnore: [],
      setupCache: [],
      releaseDownstreamSuccessGuard: [],
      blobNoneReleaseMetadata: [],
      blobNoneCheckouts: [],
      sparseCheckoutScoped: [],
      throttledHeavySchedule: [],
      lookups: {
        concurrency: new Map(),
        timeoutMinutes: new Map(),
        dependencyCache: new Map(),
        shallowCheckout: new Map(),
        pathsFilter: new Map(),
        nonCodeIgnore: new Map(),
        setupCache: new Map(),
        releaseDownstreamSuccessGuard: new Map(),
        blobNoneReleaseMetadata: new Map(),
        blobNoneCheckouts: new Map(),
        sparseCheckoutScoped: new Map(),
        throttledHeavySchedule: new Map(),
      },
    },
    eslint: {
      usesEslint: false,
      usesOxlint: false,
      hasConfig: false,
      pluginNames: [],
      unsupportedPluginNames: [],
      usesCustomExtensions: false,
      usesPrettierPlugin: false,
      usesPrettierRecommendedConfig: false,
      usesPrettierRule: false,
      usesImportPlugin: false,
      usesImportXPlugin: false,
      usesNoBarrelFilesPlugin: false,
      usesBarrelFilesPlugin: false,
      hasOxlintTypeAwareBackend: false,
    },
    prettier: {
      usesPrettier: false,
      usesOxfmt: false,
      usesBunFmt: false,
      hasConfig: false,
      pluginNames: [],
      usesPrettierEslint: false,
    },
    python: {
      usesBlack: false,
      usesIsort: false,
      usesRuff: false,
      usesTox: false,
      usesNox: false,
      versionOccurrences: [],
    },
    nativePackages: { node: [], python: [] },
    npm: {
      npmrcFiles: [],
      npmrcRelevantSettings: [],
      lifecycleHookScripts: [],
      packageScriptEnvReferences: [],
      workflowEnvReferences: [],
    },
    frameworks: {
      usesNextjs: false,
      usesStorybook: false,
      usesPlaywright: false,
      usesVite: false,
      usesAstro: false,
      usesSvelteKit: false,
      usesSolidStart: false,
      usesTurbo: false,
      usesNx: false,
      usesLerna: false,
      usesGradle: false,
      gradleBuildCacheConfigured: false,
      testWorkerTuningConfigured: {},
      usesAngularCli: false,
      angularCliCacheEnabledForCi: false,
      usesRails: false,
    },
    typescript: { isPublishingTypeDefinitions: false },
    jest: {},
    tailwind: {
      usesTailwind: false,
      hasConfig: false,
      usesConfigPlugins: false,
      usesPostcssPlugin: false,
      usesVitePlugin: false,
      usesCliPackage: false,
      hasLegacyBrowserTargets: false,
    },
    husky: {
      usesHusky: false,
      usesLintStaged: false,
      hookFileCount: 0,
      nonPreCommitHookCount: 0,
      totalHookCommandCount: 0,
      multiCommandHookCount: 0,
      lintStagedPatternCount: 0,
      lintStagedCommandCount: 0,
      hookFiles: [],
    },
    hatch: {
      usesHatch: false,
      usesUvInstaller: false,
    },
    pdm: {
      usesPdm: false,
      usesUv: false,
    },
    rust: {
      hasCargoToml: false,
      hasWorkspace: false,
      usesNextest: false,
    },
    babel: {
      usesBabel: false,
      hasConfig: false,
      presetNames: [],
      pluginNames: [],
      hasCustomPlugins: false,
      hasMacros: false,
      hasDecorators: false,
      hasEmotionPlugin: false,
      hasStyledComponentsPlugin: false,
      hasRelayPlugin: false,
      hasI18nPlugin: false,
      hasCoreJs: false,
      hasLegacyBrowserTargets: false,
    },
    elixir: {
      hasMixExs: false,
      hasToolVersions: false,
    },
    jvm: {
      usesJvm: false,
      usesJava: false,
      usesKotlin: false,
      usesScala: false,
      usesGroovy: false,
      usesSpringBoot: false,
      usesMaven: false,
      usesGradle: false,
    },
  };
}

export function diagnosticFingerprint(diagnostic: Diagnostic): string {
  return [
    diagnostic.workflow,
    diagnostic.ruleId,
    diagnostic.location.path,
    diagnostic.location.line,
    diagnostic.location.column,
    diagnostic.message,
    diagnostic.why,
    diagnostic.suggestion,
    diagnostic.aiHandoff,
    diagnostic.score,
    diagnostic.scope ?? "workflow",
  ].join("\u0000");
}

export function fingerprintDiagnostics(diagnostics: Diagnostic[]): string[] {
  return diagnostics.map(diagnosticFingerprint).sort();
}

export async function createWorkflowDoc(
  yaml: string,
): Promise<{ workflow: ReturnType<typeof parseWorkflow>; cleanup: () => Promise<void> }> {
  const tmpDir = await mkdtemp(path.join(testTempRoot(), "apl-rule-engine-"));
  const dir = path.join(tmpDir, ".github/workflows");
  await mkdir(dir, { recursive: true });
  const filePath = path.join(dir, "test.yml");
  await writeFile(filePath, yaml);
  const workflow = parseWorkflow(filePath, tmpDir, yaml);
  return {
    workflow,
    cleanup: async () => {
      await rm(tmpDir, { recursive: true, force: true });
    },
  };
}
