import type { SourceLocation } from "../types.ts";
import type { RepositoryPrecedentSignals } from "../repository-similar-workflows.ts";

export interface RepositorySignals {
  primaryWorkflowPath?: string;
  workflowCount: number;
  heavyWorkflowCount: number;
  reusableWorkflowJobCount: number;
  compositeActionCount: number;
  hasMonorepoMarkers: boolean;
  looksLargeOrComplex: boolean;
  docker: {
    hasBakeFile: boolean;
  };
  stackedDiffs: {
    likelyUsed: boolean;
    provider?: "ghstack" | "github" | "graphite" | "unknown";
    evidence: string[];
  };
  similarWorkflows: {
    concurrency: {
      workflowPath: string;
      peerCount: number;
      peerWorkflowPaths: string[];
    }[];
    timeoutMinutes: {
      workflowPath: string;
      jobId: string;
      peerCount: number;
      peerJobLabels: string[];
    }[];
    dependencyCache: {
      workflowPath: string;
      jobId: string;
      peerCount: number;
      peerJobLabels: string[];
    }[];
    deepCheckout: {
      workflowPath: string;
      jobId: string;
      peerCount: number;
      peerJobLabels: string[];
    }[];
    pathsFilter: {
      workflowPath: string;
      peerCount: number;
      peerWorkflowPaths: string[];
    }[];
    nonCodeIgnore: {
      workflowPath: string;
      peerCount: number;
      peerWorkflowPaths: string[];
    }[];
    index: {
      concurrency: ReadonlyMap<
        string,
        {
          workflowPath: string;
          peerCount: number;
          peerWorkflowPaths: string[];
        }
      >;
      timeoutMinutes: ReadonlyMap<
        string,
        ReadonlyMap<
          string,
          {
            workflowPath: string;
            jobId: string;
            peerCount: number;
            peerJobLabels: string[];
          }
        >
      >;
      dependencyCache: ReadonlyMap<
        string,
        ReadonlyMap<
          string,
          {
            workflowPath: string;
            jobId: string;
            peerCount: number;
            peerJobLabels: string[];
          }
        >
      >;
      deepCheckout: ReadonlyMap<
        string,
        ReadonlyMap<
          string,
          {
            workflowPath: string;
            jobId: string;
            peerCount: number;
            peerJobLabels: string[];
          }
        >
      >;
      pathsFilter: ReadonlyMap<
        string,
        {
          workflowPath: string;
          peerCount: number;
          peerWorkflowPaths: string[];
        }
      >;
      nonCodeIgnore: ReadonlyMap<
        string,
        {
          workflowPath: string;
          peerCount: number;
          peerWorkflowPaths: string[];
        }
      >;
    };
  };
  repoPrecedents: RepositoryPrecedentSignals;
  eslint: {
    usesEslint: boolean;
    usesOxlint: boolean;
    hasConfig: boolean;
    pluginNames: string[];
    unsupportedPluginNames: string[];
    usesCustomExtensions: boolean;
    usesPrettierPlugin: boolean;
    usesPrettierRecommendedConfig: boolean;
    usesPrettierRule: boolean;
    usesImportPlugin: boolean;
    usesImportXPlugin: boolean;
    usesNoBarrelFilesPlugin: boolean;
    usesBarrelFilesPlugin: boolean;
    eslintVersionSpec?: string;
    eslintMajor?: number;
    eslintMinor?: number;
    oxlintVersionSpec?: string;
    oxlintMajor?: number;
    oxlintMinor?: number;
    hasOxlintTypeAwareBackend: boolean;
  };
  prettier: {
    usesPrettier: boolean;
    usesOxfmt: boolean;
    usesBunFmt: boolean;
    hasConfig: boolean;
    pluginNames: string[];
    usesPrettierEslint: boolean;
  };
  python: {
    usesBlack: boolean;
    usesIsort: boolean;
    usesRuff: boolean;
    usesTox: boolean;
    usesNox: boolean;
    versionOccurrences: {
      versionSpec: string;
      major?: number;
      minor?: number;
      path: string;
      line: number;
    }[];
  };
  nativePackages: {
    node: string[];
    python: string[];
  };
  npm: {
    packageManager?: "npm" | "pnpm" | "yarn" | "bun";
    npmrcFiles: string[];
    npmrcRelevantSettings: string[];
    lifecycleHookScripts: string[];
    packageScriptEnvReferences: string[];
    workflowEnvReferences: string[];
  };
  frameworks: {
    usesNextjs: boolean;
    nextjsVersionSpec?: string;
    nextjsMajor?: number;
    nextjsMinor?: number;
    nextjsPatch?: number;
    usesStorybook: boolean;
    storybookVersionSpec?: string;
    usesPlaywright: boolean;
    storybookMajor?: number;
    storybookMinor?: number;
    storybookPatch?: number;
    usesVite: boolean;
    usesAstro: boolean;
    usesSvelteKit: boolean;
    usesSolidStart: boolean;
    usesTurbo: boolean;
    usesNx: boolean;
    usesLerna: boolean;
    usesGradle: boolean;
    gradleBuildCacheConfigured: boolean;
    testWorkerTuningConfigured: Partial<
      Record<"jest" | "vitest" | "playwright" | "pytest", string[]>
    >;
    usesAngularCli: boolean;
    angularCliCacheEnabledForCi: boolean;
    usesRails: boolean;
    railsVersionSpec?: string;
    railsMajor?: number;
    railsMinor?: number;
    railsPatch?: number;
    rubyVersionSpec?: string;
    rubyMajor?: number;
    rubyMinor?: number;
  };
  typescript: {
    versionSpec?: string;
    major?: number;
    minor?: number;
    /** Manifest that declared the resolved TypeScript version. */
    manifestPath?: string;
    isPublishingTypeDefinitions: boolean;
  };
  jest: {
    versionSpec?: string;
    major?: number;
    minor?: number;
    jsdomVersionSpec?: string;
    jsdomMajor?: number;
    jsdomEnvironmentVersionSpec?: string;
    jsdomEnvironmentMajor?: number;
  };
  tailwind: {
    usesTailwind: boolean;
    versionSpec?: string;
    major?: number;
    minor?: number;
    hasConfig: boolean;
    usesConfigPlugins: boolean;
    usesPostcssPlugin: boolean;
    usesVitePlugin: boolean;
    usesCliPackage: boolean;
    hasLegacyBrowserTargets: boolean;
  };
  husky: {
    usesHusky: boolean;
    usesLintStaged: boolean;
    hookFileCount: number;
    nonPreCommitHookCount: number;
    totalHookCommandCount: number;
    multiCommandHookCount: number;
    lintStagedPatternCount: number;
    lintStagedCommandCount: number;
    versionSpec?: string;
    major?: number;
    minor?: number;
    patch?: number;
    versionLocation?: SourceLocation;
    hookFiles: {
      path: string;
      content: string;
    }[];
  };
  rust: {
    hasCargoToml: boolean;
    hasWorkspace: boolean;
    workspaceMemberCount?: number;
    usesNextest: boolean;
  };
  hatch: {
    usesHatch: boolean;
    usesUvInstaller: boolean;
  };
  pdm: {
    usesPdm: boolean;
    usesUv: boolean;
  };
  babel: {
    usesBabel: boolean;
    versionSpec?: string;
    major?: number;
    hasConfig: boolean;
    configFileName?: string;
    presetNames: string[];
    pluginNames: string[];
    hasCustomPlugins: boolean;
    hasMacros: boolean;
    hasDecorators: boolean;
    hasEmotionPlugin: boolean;
    hasStyledComponentsPlugin: boolean;
    hasRelayPlugin: boolean;
    hasI18nPlugin: boolean;
    hasCoreJs: boolean;
    hasLegacyBrowserTargets: boolean;
  };
  elixir: {
    hasMixExs: boolean;
    hasToolVersions: boolean;
    erlangVersion?: string;
    elixirVersion?: string;
  };
  jvm: {
    buildRoots?: string[];
    usesJvm: boolean;
    usesJava: boolean;
    usesKotlin: boolean;
    usesScala: boolean;
    usesGroovy: boolean;
    usesSpringBoot: boolean;
    usesMaven: boolean;
    usesGradle: boolean;
  };
}
