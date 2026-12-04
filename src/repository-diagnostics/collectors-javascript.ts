import type { RepositoryDiagnosticCollector } from "./collector-types.ts";
import { gateKeys } from "./gates.ts";
import {
  collectExplicitImportExtensionDiagnostics,
  collectRestrictedImportRepositoryDiagnostics,
} from "./imports.ts";
import { collectLargeBarrelFileDiagnostics } from "./large-barrel.ts";
import { collectLargeJestSnapshotDiagnostics } from "./jest-snapshot.ts";
import { collectPackageJsonNodeRunDiagnostics } from "./package-json-node-run.ts";
import { collectPackageJsonPnpmVersionDiagnostics } from "./package-json-pnpm-version.ts";
import { collectPreferEslintConcurrencyDiagnostics } from "./package-json-eslint-concurrency.ts";
import { collectPackageJsonCdkExpressDiagnostics } from "./package-json-cdk-express.ts";
import { collectPackageJsonCdkHotswapVersionDiagnostics } from "./package-json-cdk-hotswap-version.ts";
import { collectPackageJsonCdkMethodDirectDiagnostics } from "./package-json-cdk-method-direct.ts";
import { collectPackageJsonOxlintTypeCheckDiagnostics } from "./package-json-oxlint-type-check.ts";
import { collectPreferTsrsOverTsgolintDiagnostics } from "./package-json-prefer-tsrs.ts";
import { collectCypressGithubActionNpmRunDiagnostics } from "./cypress-github-action-npm-run.ts";
import { collectPlaywrightConfigNpmRunDiagnostics } from "./playwright-config-npm-run.ts";
import { collectPlaywrightRouteDisablesHttpCacheDiagnostics } from "./playwright-route-disables-http-cache.ts";
import { collectTestcontainersNodeFixedSleepDiagnostics } from "./testcontainers-node.ts";
import { collectSetupNodeCacheDependencyPathUnsetDiagnostics } from "./setup-node-cache-dependency-path-unset.ts";
import { collectConsiderMsw3UpgradeDiagnostics } from "./consider-msw-3-upgrade.ts";
import { collectConsiderEslintWarningRulesOffInCiDiagnostics } from "./consider-eslint-warning-rules-off-in-ci.ts";
import { collectConsiderOxlintWarningRulesOffInCiDiagnostics } from "./consider-oxlint-warning-rules-off-in-ci.ts";
import { collectPreferVitestPerformanceMilestoneDiagnostics } from "./prefer-vitest-performance-milestone.ts";
import { collectPreferNockMemoryFixDiagnostics } from "./prefer-nock-memory-fixes.ts";
import { collectPreferMsw2MemoryFixDiagnostics } from "./prefer-msw-2-memory-fixes.ts";
import { collectPreferAzurite336Diagnostics } from "./prefer-azurite-3-36.ts";
import {
  collectPreferPrisma4MinorPerformanceMilestoneDiagnostics,
  collectPreferPrisma5MinorPerformanceMilestoneDiagnostics,
  collectPreferPrisma6MinorPerformanceMilestoneDiagnostics,
  collectPreferPrisma7MinorPerformanceMilestoneDiagnostics,
} from "./prisma-performance-milestones.ts";
import { collectRecommendModernTestRunnerDiagnostics } from "./recommend-modern-test-runner.ts";
import { collectPreferCargoShearInCiDiagnostics } from "./prefer-cargo-shear-in-ci.ts";
import { collectPreferUnusedCodeCheckInCiDiagnostics } from "./prefer-unused-code-check-in-ci.ts";
import { collectTypeScriptMilestoneDiagnostics } from "./typescript-5-milestone.ts";
import { collectPreferTypeScript7NativeCompilerDiagnostics } from "./typescript-7-native-compiler.ts";
import { collectAvoidEslintPluginPrettierDiagnostics } from "./avoid-eslint-plugin-prettier.ts";
import { collectAvoidPrettierEslintDiagnostics } from "./avoid-prettier-eslint.ts";
import { collectPreferEslintPluginImportXDiagnostics } from "./prefer-eslint-plugin-import-x.ts";
import { collectPreferJest30ForJest29Diagnostics } from "./prefer-jest-30-for-jest-29.ts";
import { collectPreferLefthookForComplexGitHooksDiagnostics } from "./prefer-lefthook-for-complex-git-hooks.ts";
import { collectPreferNextestForHeavyRustTestsDiagnostics } from "./prefer-nextest-for-heavy-rust-tests.ts";
import {
  collectPreferNextjs12MinorPerformanceMilestoneDiagnostics,
  collectPreferNextjs13MinorPerformanceMilestoneDiagnostics,
  collectPreferNextjs14MinorPerformanceMilestoneDiagnostics,
} from "./prefer-nextjs-minor-performance-milestone.ts";
import { collectPreferOxlintOverEslintDiagnostics } from "./prefer-oxlint-over-eslint.ts";
import { collectPreferBunFmtOverPrettierDiagnostics } from "./prefer-bun-fmt-over-prettier.ts";
import { collectPreferOxfmtOverPrettierDiagnostics } from "./prefer-oxfmt-over-prettier.ts";
import {
  collectPreferStorybook6MinorPerformanceMilestoneDiagnostics,
  collectPreferStorybook7MinorPerformanceMilestoneDiagnostics,
} from "./prefer-storybook-minor-performance-milestone.ts";
import { collectPreferTailwindV4UpgradeToolDiagnostics } from "./prefer-tailwind-v4-upgrade-tool.ts";
import { collectPreferTurborepoOverNpmWorkspacesDiagnostics } from "./prefer-turborepo-over-npm-workspaces.ts";
import { collectOutdatedHuskyVersionDiagnostics } from "./outdated-husky-version.ts";
import { collectRedundantBootstrapInHuskyHookDiagnostics } from "./redundant-bootstrap-in-husky-hook.ts";
import { collectRecommendWebpack4LatestPatchDiagnostics } from "./recommend-webpack-4-latest-patch.ts";
import { collectRecommendWebpack5LatestPatchDiagnostics } from "./recommend-webpack-5-latest-patch.ts";
import { collectRecommendRspackOverWebpackDiagnostics } from "./recommend-rspack-over-webpack.ts";
import { collectRecommendSwcOverBabelDiagnostics } from "./recommend-swc-over-babel.ts";
import { collectTsLoaderForkTsCheckerDiagnostics } from "./ts-loader-fork-ts-checker.ts";
import { collectTailwindContentConfigDiagnostics } from "./tailwind-content-config.ts";
import { collectRenovateAwsSdkGroupingDiagnostics } from "./renovate-aws-sdk-grouping.ts";
import { collectRenovateCdkDepsGroupingDiagnostics } from "./renovate-cdk-deps-grouping.ts";
import { collectRenovateRebaseWhenDiagnostics } from "./renovate-rebase-when.ts";
import { collectVercelJsonDiagnostics } from "./vercel-json.ts";
import { collectWranglerTomlDiagnostics } from "./wrangler-toml.ts";
import { collectAmplifyYmlDiagnostics } from "./amplify-yml.ts";

export const javascriptDiagnosticCollectors = [
  {
    id: "avoid-eslint-plugin-prettier",
    gate: gateKeys.javascriptHeavy,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectAvoidEslintPluginPrettierDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "avoid-prettier-eslint",
    gate: gateKeys.javascriptHeavy,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectAvoidPrettierEslintDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "prefer-azurite-3-36",
    gate: gateKeys.javascriptHeavy,
    collect: collectPreferAzurite336Diagnostics,
  },
  {
    id: "prefer-prisma-4-minor-performance-milestone",
    gate: gateKeys.javascriptHeavy,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectPreferPrisma4MinorPerformanceMilestoneDiagnostics(
        repoRoot,
        repository,
        warnings,
        scanContext,
      ),
  },
  {
    id: "prefer-prisma-5-minor-performance-milestone",
    gate: gateKeys.javascriptHeavy,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectPreferPrisma5MinorPerformanceMilestoneDiagnostics(
        repoRoot,
        repository,
        warnings,
        scanContext,
      ),
  },
  {
    id: "prefer-prisma-6-minor-performance-milestone",
    gate: gateKeys.javascriptHeavy,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectPreferPrisma6MinorPerformanceMilestoneDiagnostics(
        repoRoot,
        repository,
        warnings,
        scanContext,
      ),
  },
  {
    id: "prefer-prisma-7-minor-performance-milestone",
    gate: gateKeys.javascriptHeavy,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectPreferPrisma7MinorPerformanceMilestoneDiagnostics(
        repoRoot,
        repository,
        warnings,
        scanContext,
      ),
  },
  {
    id: "prefer-eslint-concurrency",
    gate: gateKeys.javascriptLinting,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectPreferEslintConcurrencyDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "prefer-eslint-plugin-import-x",
    gate: gateKeys.javascriptLinting,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectPreferEslintPluginImportXDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "prefer-bun-fmt-over-prettier",
    gate: gateKeys.javascriptHeavy,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectPreferBunFmtOverPrettierDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "prefer-oxfmt-over-prettier",
    gate: gateKeys.javascriptHeavy,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectPreferOxfmtOverPrettierDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "prefer-oxlint-over-eslint",
    gate: gateKeys.javascriptLinting,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectPreferOxlintOverEslintDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "detected-large-barrel-file",
    gate: gateKeys.javascriptHeavy,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectLargeBarrelFileDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "playwright-config-uses-npm-run",
    gate: gateKeys.javascriptTooling,
    collect: (context) => collectPlaywrightConfigNpmRunDiagnostics(context),
  },
  {
    id: "playwright-route-disables-http-cache",
    gate: gateKeys.playwright,
    collect: (context) => collectPlaywrightRouteDisablesHttpCacheDiagnostics(context),
  },
  {
    id: "cypress-github-action-uses-npm-run",
    gate: gateKeys.javascriptTooling,
    collect: (context) => collectCypressGithubActionNpmRunDiagnostics(context),
  },
  {
    id: "prefer-aws-cdk-cli-2-1125-for-hotswap",
    gate: gateKeys.javascriptPackageScripts,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectPackageJsonCdkHotswapVersionDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "prefer-cdk-express-mode-in-development",
    gate: gateKeys.javascriptPackageScripts,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectPackageJsonCdkExpressDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "prefer-cdk-method-direct-in-development",
    gate: gateKeys.javascriptPackageScripts,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectPackageJsonCdkMethodDirectDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "prefer-msw-2-memory-fixes",
    gate: gateKeys.javascriptHeavy,
    collect: collectPreferMsw2MemoryFixDiagnostics,
  },
  {
    id: "prefer-nock-memory-fixes",
    gate: gateKeys.javascriptHeavy,
    collect: collectPreferNockMemoryFixDiagnostics,
  },
  {
    id: "prefer-node-run-over-npm-run",
    gate: gateKeys.javascriptPackageScripts,
    collect: ({ repoRoot, repository, warnings, scanContext, workflows }) =>
      collectPackageJsonNodeRunDiagnostics(repoRoot, repository, warnings, scanContext, workflows),
  },
  {
    id: "prefer-oxlint-type-check-over-tsc",
    gate: gateKeys.javascriptLinting,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectPackageJsonOxlintTypeCheckDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "prefer-tsrs-over-tsgolint",
    gate: gateKeys.javascriptLinting,
    collect: (context) => collectPreferTsrsOverTsgolintDiagnostics(context),
  },
  {
    id: "prefer-pnpm-12-10",
    gate: gateKeys.javascriptTooling,
    collect: (context) => collectPackageJsonPnpmVersionDiagnostics(context),
  },
  {
    id: "prefer-explicit-import-extensions",
    gate: gateKeys.javascriptHeavy,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectExplicitImportExtensionDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "large-jest-snapshot",
    gate: gateKeys.javascriptHeavy,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectLargeJestSnapshotDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "restricted-import-diagnostics",
    gate: gateKeys.javascriptHeavy,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectRestrictedImportRepositoryDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "testcontainers-node-fixed-sleep-after-start",
    gate: gateKeys.javascriptHeavy,
    collect: collectTestcontainersNodeFixedSleepDiagnostics,
  },
  {
    id: "setup-node-cache-dependency-path-unset",
    gate: gateKeys.javascriptHeavy,
    collect: (context) => collectSetupNodeCacheDependencyPathUnsetDiagnostics(context),
  },
  {
    id: "consider-eslint-warning-rules-off-in-ci",
    gate: gateKeys.javascriptLinting,
    collect: (context) => collectConsiderEslintWarningRulesOffInCiDiagnostics(context),
  },
  {
    id: "consider-msw-3-upgrade",
    gate: gateKeys.javascriptTooling,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectConsiderMsw3UpgradeDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "consider-oxlint-warning-rules-off-in-ci",
    gate: gateKeys.javascriptLinting,
    collect: (context) => collectConsiderOxlintWarningRulesOffInCiDiagnostics(context),
  },
  {
    id: "prefer-vitest-performance-milestone",
    gate: gateKeys.javascriptTooling,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectPreferVitestPerformanceMilestoneDiagnostics(
        repoRoot,
        repository,
        warnings,
        scanContext,
      ),
  },
  {
    id: "recommend-modern-test-runner",
    gate: gateKeys.javascriptTooling,
    collect: (context) => collectRecommendModernTestRunnerDiagnostics(context),
  },
  {
    id: "prefer-typescript-5-performance-milestone",
    gate: gateKeys.javascriptTooling,
    collect: ({ repoRoot, repository, warnings, scanContext, workflows }) =>
      collectTypeScriptMilestoneDiagnostics(repoRoot, repository, warnings, scanContext, workflows),
  },
  {
    id: "prefer-typescript-7-native-compiler",
    gate: gateKeys.javascriptHeavy,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectPreferTypeScript7NativeCompilerDiagnostics(
        repoRoot,
        repository,
        warnings,
        scanContext,
      ),
  },
  {
    id: "prefer-unused-code-check-in-ci",
    gate: gateKeys.javascriptTooling,
    collect: (context) => collectPreferUnusedCodeCheckInCiDiagnostics(context),
  },
  {
    id: "recommend-webpack-4-latest-patch",
    gate: gateKeys.javascriptBuildConfig,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectRecommendWebpack4LatestPatchDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "recommend-webpack-5-latest-patch",
    gate: gateKeys.javascriptBuildConfig,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectRecommendWebpack5LatestPatchDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "prefer-turborepo-over-npm-workspaces",
    gate: gateKeys.javascriptBuildConfig,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectPreferTurborepoOverNpmWorkspacesDiagnostics(
        repoRoot,
        repository,
        warnings,
        scanContext,
      ),
  },
  {
    id: "recommend-rspack-over-webpack",
    gate: gateKeys.javascriptBuildConfig,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectRecommendRspackOverWebpackDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "recommend-swc-over-babel",
    gate: gateKeys.javascriptBuildConfig,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectRecommendSwcOverBabelDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "ts-loader-fork-ts-checker",
    gate: gateKeys.javascriptBuildConfig,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectTsLoaderForkTsCheckerDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "tailwind-content-config",
    gate: gateKeys.javascriptHeavy,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectTailwindContentConfigDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "renovate-rebase-when-unconfigured",
    gate: gateKeys.renovate,
    collect: ({ repoRoot, repository, workflows, warnings, scanContext }) =>
      collectRenovateRebaseWhenDiagnostics(repoRoot, repository, workflows, warnings, scanContext),
  },
  {
    id: "renovate-aws-sdk-grouping",
    gate: gateKeys.renovate,
    collect: ({ repoRoot, repository, workflows, warnings, scanContext }) =>
      collectRenovateAwsSdkGroupingDiagnostics(
        repoRoot,
        repository,
        workflows,
        warnings,
        scanContext,
      ),
  },
  {
    id: "renovate-cdk-deps-grouping",
    gate: gateKeys.renovate,
    collect: ({ repoRoot, repository, workflows, warnings, scanContext }) =>
      collectRenovateCdkDepsGroupingDiagnostics(
        repoRoot,
        repository,
        workflows,
        warnings,
        scanContext,
      ),
  },
  {
    id: "outdated-husky-version",
    gate: gateKeys.husky,
    collect: ({ repoRoot, repository }) =>
      collectOutdatedHuskyVersionDiagnostics(repoRoot, repository),
  },
  {
    id: "prefer-lefthook-for-complex-git-hooks",
    gateExpr: {
      kind: "or",
      left: { kind: "atom", gate: gateKeys.husky },
      right: { kind: "atom", gate: gateKeys.javascriptTooling },
    },
    collect: ({ repoRoot, repository }) =>
      collectPreferLefthookForComplexGitHooksDiagnostics(repoRoot, repository),
  },
  {
    id: "redundant-bootstrap-in-husky-hook",
    gate: gateKeys.husky,
    collect: ({ repoRoot, repository }) =>
      collectRedundantBootstrapInHuskyHookDiagnostics(repoRoot, repository),
  },
  {
    id: "prefer-jest-30-for-jest-29",
    gate: gateKeys.javascriptFrameworks,
    collect: ({ repoRoot, repository, warnings }) =>
      collectPreferJest30ForJest29Diagnostics(repoRoot, repository, warnings),
  },
  {
    id: "prefer-nextjs-12-minor-performance-milestone",
    gate: gateKeys.javascriptFrameworks,
    collect: ({ repoRoot, repository, warnings }) =>
      collectPreferNextjs12MinorPerformanceMilestoneDiagnostics(repoRoot, repository, warnings),
  },
  {
    id: "prefer-nextjs-13-minor-performance-milestone",
    gate: gateKeys.javascriptFrameworks,
    collect: ({ repoRoot, repository, warnings }) =>
      collectPreferNextjs13MinorPerformanceMilestoneDiagnostics(repoRoot, repository, warnings),
  },
  {
    id: "prefer-nextjs-14-minor-performance-milestone",
    gate: gateKeys.javascriptFrameworks,
    collect: ({ repoRoot, repository, warnings }) =>
      collectPreferNextjs14MinorPerformanceMilestoneDiagnostics(repoRoot, repository, warnings),
  },
  {
    id: "prefer-storybook-6-minor-performance-milestone",
    gate: gateKeys.javascriptFrameworks,
    collect: ({ repoRoot, repository, warnings }) =>
      collectPreferStorybook6MinorPerformanceMilestoneDiagnostics(repoRoot, repository, warnings),
  },
  {
    id: "prefer-storybook-7-minor-performance-milestone",
    gate: gateKeys.javascriptFrameworks,
    collect: ({ repoRoot, repository, warnings }) =>
      collectPreferStorybook7MinorPerformanceMilestoneDiagnostics(repoRoot, repository, warnings),
  },
  {
    id: "prefer-tailwind-v4-upgrade-tool",
    gate: gateKeys.javascriptFrameworks,
    collect: ({ repoRoot, repository, warnings }) =>
      collectPreferTailwindV4UpgradeToolDiagnostics(repoRoot, repository, warnings),
  },
  {
    id: "prefer-nextest-for-heavy-rust-tests",
    gate: gateKeys.rust,
    collect: ({ repoRoot, repository, warnings }) =>
      collectPreferNextestForHeavyRustTestsDiagnostics(repoRoot, repository, warnings),
  },
  {
    id: "prefer-cargo-shear-in-ci",
    gate: gateKeys.rust,
    collect: (context) => collectPreferCargoShearInCiDiagnostics(context),
  },
  {
    id: "vercel-json-commands",
    gate: gateKeys.javascriptPackageScripts,
    collect: (context) => collectVercelJsonDiagnostics(context),
  },
  {
    id: "wrangler-toml-commands",
    gate: gateKeys.javascriptPackageScripts,
    collect: (context) => collectWranglerTomlDiagnostics(context),
  },
  {
    id: "amplify-yml-commands",
    gate: gateKeys.javascriptPackageScripts,
    collect: (context) => collectAmplifyYmlDiagnostics(context),
  },
] satisfies readonly RepositoryDiagnosticCollector[];
