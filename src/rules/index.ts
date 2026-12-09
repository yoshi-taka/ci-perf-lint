/* oxlint-disable typescript/prefer-for-of */
import type { AnyRuleModule, RulesByKind } from "../rule-engine/types.ts";
import type { RuleMeta, RequiredFeatures } from "../types.ts";
import type { RegisteredRuleId } from "../rule-engine/rule-id.ts";
import { RULE_REGISTRY } from "../rule-engine/rule-id.ts";
import { validateImpliedChecks } from "./validate-implied-checks.ts";
import { repositoryDiagnosticCollectors } from "../repository-diagnostics/index.ts";
import { avreaDockerCacheUrlV2Rule } from "./avrea-docker-cache-url-v2.ts";
import { avreaDuplicateDeployWorkflowRule } from "./avrea-duplicate-deploy-workflow.ts";
import { avreaMissingGithubTokenRule } from "./avrea-missing-github-token.ts";
import { avreaNonAvreaRunnerLabelRule } from "./avrea-non-avrea-runner-label.ts";
import { avreaRunIdAsGithubIdRule } from "./avrea-run-id-as-github-id.ts";
import { avreaUnsupportedTriggerRule } from "./avrea-unsupported-trigger.ts";
import { avreaWorkflowRunUnmatchedRule } from "./avrea-workflow-run-unmatched.ts";
import { avoidBroadUploadArtifactRule } from "./avoid-broad-upload-artifact.ts";
import { avoidBrewUpdateOnHostedMacosRule } from "./avoid-brew-update-on-hosted-macos.ts";
import { avoidCDriveOnWindowsRunnerRule } from "./avoid-c-drive-on-windows-runner.ts";
import { avoidDockerImageViaUsesRule } from "./avoid-docker-image-via-uses.ts";
import { avoidDuplicatePrettierCheckRule } from "./avoid-duplicate-prettier-check.ts";
import { avoidEslintPluginPrettierRule } from "./avoid-eslint-plugin-prettier.ts";
import { avoidPrettierEslintRule } from "./avoid-prettier-eslint.ts";
import { avoidPrismaMigrateDevInCiRule } from "./avoid-prisma-migrate-dev-in-ci.ts";
import { repeatedBootstrapSetupRule } from "./repeated-bootstrap-setup.ts";
import { avoidXcodeInstallOnHostedMacosRule } from "./avoid-xcode-install-on-hosted-macos.ts";
import { buildkiteDockerComposeRunWithoutPrebuildRule } from "./buildkite-docker-compose-run-without-prebuild.ts";
import { buildkiteNodeModulesCacheWithNpmCiRule } from "./buildkite-node-modules-cache-with-npm-ci.ts";
import { buildkiteParallelismWithoutTestSplittingRule } from "./buildkite-parallelism-without-test-splitting.ts";
import { blacksmithDockerBuilderMissingRule } from "./blacksmith-docker-builder-missing.ts";
import { blacksmithDockerCacheExportRule } from "./blacksmith-docker-cache-export.ts";
import { blacksmithStickyDiskCacheOverlapRule } from "./blacksmith-sticky-disk-cache-overlap.ts";
import { cacheHitComparedToFalseRule } from "./cache-hit-compared-to-false.ts";
import { cacheKeyMissingRunnerOsRule } from "./cache-key-missing-runner-os.ts";
import { cacheKeyPerRunValueRule } from "./cache-key-per-run-value.ts";
import { cacheTerraformProvidersRule } from "./cache-terraform-providers.ts";
import { cargoBuildBeforeTestRule } from "./cargo-build-before-test.ts";
import { circleciCheckoutUsesFullCloneRule } from "./circleci-checkout-uses-full-clone.ts";
import { circleciCheckoutWithFullWorkspaceRule } from "./circleci-checkout-with-full-workspace.ts";
import { circleciDuplicateTestAcrossJobsRule } from "./circleci-duplicate-test-across-jobs.ts";
import { circleciJestWithoutMaxWorkersRule } from "./circleci-jest-without-max-workers.ts";
import { circleciLegacyConvenienceImageRule } from "./circleci-legacy-convenience-image.ts";
import { circleciNodeModulesCacheWithNpmCiRule } from "./circleci-node-modules-cache-with-npm-ci.ts";
import { circleciParallelismWithoutTestSplittingRule } from "./circleci-parallelism-without-test-splitting.ts";
import { circleciUnnecessarySetupRemoteDockerRule } from "./circleci-unnecessary-setup-remote-docker.ts";
import { collapseMultipleGoBuildsInJobRule } from "./collapse-multiple-go-builds-in-job.ts";
import { considerCachingOsPackagesOrUsingACustomImageRule } from "./consider-caching-os-packages-or-using-a-custom-image.ts";
import { considerFilterBlobNoneForReleaseMetadataRule } from "./consider-filter-blob-none-for-release-metadata.ts";
import { considerRustNightlyParallelFrontendRule } from "./consider-rust-nightly-parallel-frontend.ts";
import { considerDynamodbLocalInMemoryRule } from "./consider-dynamodb-local-in-memory.ts";
import { considerSlimOverAlpineForCiRule } from "./consider-slim-over-alpine-for-ci.ts";
import { cudaTorchInstallOnCpuRunnerRule } from "./cuda-torch-install-on-cpu-runner.ts";
import { dockerBuildCacheDisabledInCiRule } from "./docker-build-cache-disabled-in-ci.ts";
import { dockerBuildLoadTrueUnnecessaryRule } from "./docker-build-load-true-unnecessary.ts";
import { dockerBuildWithoutLayerCacheRule } from "./docker-build-without-layer-cache.ts";
import { dockerCacheExportWithoutImportRule } from "./docker-cache-export-without-import.ts";
import { dockerGhaCacheScopeCollisionRule } from "./docker-gha-cache-scope-collision.ts";
import { dockerBakeFileUnusedInCiRule } from "./docker-bake-file-unused-in-ci.ts";
import { duplicateCheckoutInSameWorkflowRule } from "./duplicate-checkout-in-same-workflow.ts";
import { duplicateInstallOrLintRule } from "./duplicate-install-or-lint.ts";
import { deepCheckoutExcessiveDepthRule } from "./deep-checkout-excessive-depth.ts";
import { deepCheckoutWithoutNeedRule } from "./deep-checkout-without-need.ts";
import { depotBuildGhaCacheExportRule } from "./depot-build-gha-cache-export.ts";
import { depotXcodeDeriveddataRestoreRule } from "./depot-xcode-deriveddata-restore.ts";
import { depotXcodeXcconfigOverrideRule } from "./depot-xcode-xcconfig-override.ts";
import { elixirOtpVersionPerformanceRule } from "./elixir-otp-version-performance.ts";
import { fixedSleepWithServiceContainersRule } from "./fixed-sleep-with-service-containers.ts";
import { hatchWithoutUvInstallerRule } from "./hatch-without-uv-installer.ts";
import { ineffectiveConcurrencyGroupRule } from "./ineffective-concurrency-group.ts";
import { ineffectiveCacheSaveConditionRule } from "./ineffective-cache-save-condition.ts";
import { pushAndPullRequestDoubleRunRule } from "./push-and-pull-request-double-run.ts";
import {
  goBuildBeforeRaceTestRule,
  goTestBroadPackageSerialPOneRule,
  goTestInstallFlagRemovedRule,
  goTestRepeatsVetAfterGoVetRule,
} from "./go-test-efficiency.ts";
import { missingConcurrencyRule } from "./missing-concurrency.ts";
import { githubMacosConcurrencyBottleneckRule } from "./github-macos-concurrency-bottleneck.ts";
import { missingDependencyCacheRule } from "./missing-dependency-cache.ts";
import { missingDependencyCacheBuildkiteRule } from "./missing-dependency-cache-buildkite.ts";
import { missingIfChangedRule } from "./missing-if-changed.ts";
import { missingFailFastCancellationRule } from "./missing-fail-fast-cancellation.ts";
import { missingCancelOnBuildFailingRule } from "./missing-cancel-on-build-failing.ts";
import { missingAngularCliCacheRule } from "./missing-angular-cli-cache.ts";
import { nodeModulesCacheWithNpmCiRule } from "./node-modules-cache-with-npm-ci.ts";
import { noxWithoutUvBackendRule } from "./nox-without-uv-backend.ts";
import { npmCiOverNpmInstallRule } from "./npm-ci-over-npm-install.ts";
import { pdmWithoutUseUvRule } from "./pdm-without-use-uv.ts";
import { missingGradleBuildCacheRule } from "./missing-gradle-build-cache.ts";
import { missingMakeJFlagRule } from "./missing-make-j-flag.ts";
import { missingNextBuildCacheRule } from "./missing-next-build-cache.ts";
import { missingPathIgnoreForNonCodeRule } from "./missing-path-ignore-for-non-code.ts";
import { missingPathsFilterRule } from "./missing-paths-filter.ts";
import { missingReleaseDownstreamSuccessGuardRule } from "./missing-release-downstream-success-guard.ts";
import { missingTimeoutInMinutesBuildkiteRule } from "./missing-timeout-in-minutes-buildkite.ts";
import { missingTimeoutInMinutesGitlabCiRule } from "./missing-timeout-in-minutes-gitlab-ci.ts";
import { missingTimeoutMinutesRule } from "./missing-timeout-minutes.ts";
import { missingTurboCacheRule } from "./missing-turbo-cache.ts";
import { matrixArtifactNameCollisionRule } from "./matrix-artifact-name-collision.ts";
import { matrixShardDenominatorMismatchRule } from "./matrix-shard-denominator-mismatch.ts";
import { matrixTestJobWithoutTestShardingRule } from "./matrix-test-job-without-test-sharding.ts";
import { npmAuditInCiRule } from "./npm-audit-in-ci.ts";
import { missingTestWorkerTuningForStandardRunnerRule } from "./missing-test-worker-tuning-for-standard-runner.ts";
import { namespaceArtifactActionsRule } from "./namespace-artifact-actions.ts";
import { namespaceBuildGhaCacheExportRule } from "./namespace-build-gha-cache-export.ts";
import { namespaceCacheAfterInstallRule } from "./namespace-cache-after-install.ts";
import { namespaceCacheBeforeCheckoutRule } from "./namespace-cache-before-checkout.ts";
import { namespaceCacheBeforeToolchainRule } from "./namespace-cache-before-toolchain.ts";
import { namespaceRedundantBuildxSetupRule } from "./namespace-redundant-buildx-setup.ts";
import { namespaceRedundantQemuSetupRule } from "./namespace-redundant-qemu-setup.ts";
import { namespaceRedundantSetupCacheRule } from "./namespace-redundant-setup-cache.ts";
import { namespaceUnbalancedRunnerShapeRule } from "./namespace-unbalanced-runner-shape.ts";
import { nativeDependencyMayFallBackToSourceBuildRule } from "./native-dependency-may-fall-back-to-source-build.ts";
import { outdatedDatadogLambdaExtensionRule } from "./outdated-datadog-lambda-extension.ts";
import { outdatedSetupActionWithoutCacheRule } from "./outdated-setup-action-without-cache.ts";
import { preferUv012Rule } from "./prefer-uv-0-12.ts";
import { preferUvPipOverPipRule } from "./prefer-uv-pip-over-pip.ts";
import { preferWorkflowDispatchRunDetailsRule } from "./prefer-workflow-dispatch-run-details.ts";
import { preferBuildxBuildOverDockerBuildRule } from "./prefer-buildx-build-over-docker-build.ts";
import { preferCacheAptPkgsAction131Rule } from "./prefer-cache-apt-pkgs-action-1-3-1.ts";
import { preferAwsCdkCli21125ForHotswapRule } from "./prefer-aws-cdk-cli-2-1125-for-hotswap.ts";
import { preferAzurite336Rule } from "./prefer-azurite-3-36.ts";
import { preferCdkExpressModeInDevelopmentRule } from "./prefer-cdk-express-mode-in-development.ts";
import { preferCdkMethodDirectInDevelopmentRule } from "./prefer-cdk-method-direct-in-development.ts";
import { preferCcacheAction1220OnWindowsRule } from "./prefer-ccache-action-1-2-20-on-windows.ts";
import { dbIoReduceRule } from "./db-io-reduce.ts";
import { preferDirectUploadForCompressedArtifactsRule } from "./prefer-direct-upload-for-compressed-artifacts.ts";
import { preferDornyPathsFilterForScopedJobsRule } from "./prefer-dorny-paths-filter-for-scoped-jobs.ts";
import { preferDownloadArtifactV8ForArchivesRule } from "./prefer-download-artifact-v8-for-archives.ts";
import { preferDynamodbLocal31Rule } from "./prefer-dynamodb-local-3-1.ts";
import { preferElixirParallelDepsCompileRule } from "./prefer-elixir-parallel-deps-compile.ts";
import { preferElasticmq135Rule, preferElasticmqNativeImageRule } from "./elasticmq-performance.ts";
import { preferInstallAction238ForNextestRule } from "./prefer-install-action-2-38-for-nextest.ts";
import { preferLefthookForComplexGitHooksRule } from "./prefer-lefthook-for-complex-git-hooks.ts";
import { preferLocalstackAlternativesRule } from "./prefer-localstack-alternatives.ts";
import { preferLocalstackPerformanceMilestoneRule } from "./prefer-localstack-performance-milestone.ts";
import { preferMiseOverNvmInCiRule } from "./prefer-mise-over-nvm-in-ci.ts";
import { preferMoto5121Rule } from "./prefer-moto-5-1-21.ts";
import {
  preferMockserver91Rule,
  preferWiremock311Rule,
} from "./mock-server-performance-milestones.ts";
import { preferJest30ForJest29Rule } from "./prefer-jest-30-for-jest-29.ts";
import { preferRuffFormatOverBlackRule } from "./prefer-ruff-format-over-black.ts";
import { preferEslintConcurrencyRule } from "./prefer-eslint-concurrency.ts";
import { preferOxlintOverEslintRule } from "./prefer-oxlint-over-eslint.ts";
import { preferOxlintTypeCheckOverTscRule } from "./prefer-oxlint-type-check-over-tsc.ts";
import { preferBunFmtOverPrettierRule } from "./prefer-bun-fmt-over-prettier.ts";
import { preferOxfmtOverPrettierRule } from "./prefer-oxfmt-over-prettier.ts";
import { preferPnpm1210Rule } from "./prefer-pnpm-12-10.ts";
import { preferPnpmSetupForStoreOnlyCacheRule } from "./prefer-pnpm-setup-for-store-only-cache.ts";
import { preferPrekOverPreCommitRule } from "./prefer-prek-over-pre-commit.ts";
import { preferPulumiActions42Rule } from "./prefer-pulumi-actions-4-2.ts";
import {
  preferNextjs12MinorPerformanceMilestoneRule,
  preferNextjs13MinorPerformanceMilestoneRule,
  preferNextjs14MinorPerformanceMilestoneRule,
  preferNextjs16MinorPerformanceMilestoneRule,
} from "./prefer-nextjs-minor-performance-milestone.ts";
import {
  preferStorybook6MinorPerformanceMilestoneRule,
  preferStorybook7MinorPerformanceMilestoneRule,
} from "./prefer-storybook-minor-performance-milestone.ts";
import { preferStorybookTestFlagRule } from "./prefer-storybook-test-flag.ts";
import { preferTailwindV4UpgradeToolRule } from "./prefer-tailwind-v4-upgrade-tool.ts";
import { preferNativeArmRunnerOverQemuRule } from "./prefer-native-arm-runner-over-qemu.ts";
import { preferFrozenLockfileRule } from "./prefer-frozen-lockfile.ts";
import { preferNodeRunOverNpmRunRule } from "./prefer-node-run-over-npm-run.ts";
import { preferNextestForHeavyRustTestsRule } from "./prefer-nextest-for-heavy-rust-tests.ts";
import { preferBuildxBakeForMultipleImagesRule } from "./prefer-buildx-bake-for-multiple-images.ts";
import { preferSparseCheckoutForScopedWorkflowRule } from "./prefer-sparse-checkout-for-scoped-workflow.ts";
import { preferStandardArmRunnerForApiCliRule } from "./prefer-standard-arm-runner-for-api-cli.ts";
import { preferStandardArmRunnerForPortableToolingRule } from "./prefer-standard-arm-runner-for-portable-tooling.ts";
import { preferSetupBunForLightweightNodeToolingRule } from "./prefer-setup-bun-for-lightweight-node-tooling.ts";
import { preferSetupGradle62ForEnhancedCacheRule } from "./prefer-setup-gradle-6-2-for-enhanced-cache.ts";
import { preferSetupJavaV6Rule } from "./prefer-setup-java-v6.ts";
import { preferSetupMinicondaV4Rule } from "./prefer-setup-miniconda-v4.ts";
import { preferSetupUvForLightweightPythonToolingRule } from "./prefer-setup-uv-for-lightweight-python-tooling.ts";
import { preferSetupUvV9ForVersionResolutionRule } from "./prefer-setup-uv-v9-for-version-resolution.ts";
import { preferZstdCompressionForPushedDockerImagesRule } from "./prefer-zstd-compression-for-pushed-docker-images.ts";
import { railsDbSchemaLoadOverMigrateRule } from "./rails-db-schema-load-over-migrate.ts";
import { preferPython311Rule } from "./prefer-python-3-11.ts";
import { preferRailsPerformanceMilestoneRule } from "./prefer-rails-performance-milestone.ts";
import { preferRuby3YjitRule } from "./prefer-ruby-3-yjit.ts";
import { preferRustCache292Rule } from "./prefer-rust-cache-2-9-2.ts";
import { preferSccacheAction006Rule } from "./prefer-sccache-action-0-0-6.ts";
import { preferTestReporter23ForXmlRule } from "./prefer-test-reporter-2-3-for-xml.ts";
import { preferRuffImportSortingOverIsortRule } from "./prefer-ruff-import-sorting-over-isort.ts";
import { rubySetupRubyMissingBundlerCacheRule } from "./ruby-setup-ruby-missing-bundler-cache.ts";
import { redundantNpxOrBootstrapRule } from "./redundant-npx-or-bootstrap.ts";
import { redundantInstallForPreinstalledCliRule } from "./redundant-install-for-preinstalled-cli.ts";
import { redundantManualCacheWithSetupActionRule } from "./redundant-manual-cache-with-setup-action.ts";
import { repeatedBuildInSameWorkflowRule } from "./repeated-build-in-same-workflow.ts";
import { repeatedInstallInSameJobRule } from "./repeated-install-in-same-job.ts";
import { repeatedLintInSameWorkflowRule } from "./repeated-lint-in-same-workflow.ts";
import { reusableWorkflowDuplicateTriggerRule } from "./reusable-workflow-duplicate-trigger.ts";
import { reusableWorkflowRedundantMatrixRule } from "./reusable-workflow-redundant-matrix.ts";
import { scheduledHeavyWorkflowWithoutThrottlingRule } from "./scheduled-heavy-workflow-without-throttling.ts";
import { skipCheckoutOnAnnotationStepsRule } from "./skip-checkout-on-annotation-steps.ts";
import { stepOutputComparedToBooleanRule } from "./step-output-compared-to-boolean.ts";
import { ungatedHeavyJobRule } from "./ungated-heavy-job.ts";
import { ungatedPrCacheSaveRule } from "./ungated-pr-cache-save.ts";
import { ungatedPrDockerGhaExportRule } from "./ungated-pr-docker-gha-export.ts";
import { unnecessaryAppInstallForLintJobRule } from "./unnecessary-app-install-for-lint-job.ts";
import { unnecessaryNpmGlobalUpgradeBeforeNpmInstallRule } from "./unnecessary-npm-global-upgrade-before-npm-install.ts";
import { unnecessaryCheckoutWhenOnlyUsingArtifactsRule } from "./unnecessary-checkout-when-only-using-artifacts.ts";
import { toxWithoutToxUvRule } from "./tox-without-tox-uv.ts";
import { wastefulNpmGlobalInstallRule } from "./wasteful-npm-global-install.ts";
import { wastefulPackageInstallInContainerRule } from "./wasteful-package-install-in-container.ts";
import { workflowInputConditionTypeRule } from "./workflow-input-condition-type.ts";

export const allRules = [
  avreaDockerCacheUrlV2Rule,
  avreaDuplicateDeployWorkflowRule,
  avreaMissingGithubTokenRule,
  avreaNonAvreaRunnerLabelRule,
  avreaRunIdAsGithubIdRule,
  avreaUnsupportedTriggerRule,
  avreaWorkflowRunUnmatchedRule,
  avoidBroadUploadArtifactRule,
  avoidBrewUpdateOnHostedMacosRule,
  avoidCDriveOnWindowsRunnerRule,
  avoidDockerImageViaUsesRule,
  avoidDuplicatePrettierCheckRule,
  avoidEslintPluginPrettierRule,
  avoidPrettierEslintRule,
  avoidPrismaMigrateDevInCiRule,
  avoidXcodeInstallOnHostedMacosRule,
  blacksmithDockerBuilderMissingRule,
  blacksmithDockerCacheExportRule,
  blacksmithStickyDiskCacheOverlapRule,
  buildkiteDockerComposeRunWithoutPrebuildRule,
  buildkiteNodeModulesCacheWithNpmCiRule,
  buildkiteParallelismWithoutTestSplittingRule,
  cacheHitComparedToFalseRule,
  cacheKeyMissingRunnerOsRule,
  cacheKeyPerRunValueRule,
  cacheTerraformProvidersRule,
  cargoBuildBeforeTestRule,
  circleciCheckoutUsesFullCloneRule,
  circleciCheckoutWithFullWorkspaceRule,
  circleciDuplicateTestAcrossJobsRule,
  circleciJestWithoutMaxWorkersRule,
  circleciLegacyConvenienceImageRule,
  circleciNodeModulesCacheWithNpmCiRule,
  circleciParallelismWithoutTestSplittingRule,
  circleciUnnecessarySetupRemoteDockerRule,
  collapseMultipleGoBuildsInJobRule,
  considerCachingOsPackagesOrUsingACustomImageRule,
  considerDynamodbLocalInMemoryRule,
  considerFilterBlobNoneForReleaseMetadataRule,
  considerRustNightlyParallelFrontendRule,
  considerSlimOverAlpineForCiRule,
  cudaTorchInstallOnCpuRunnerRule,
  dockerBuildCacheDisabledInCiRule,
  dockerBuildLoadTrueUnnecessaryRule,
  dockerBuildWithoutLayerCacheRule,
  dockerCacheExportWithoutImportRule,
  dockerGhaCacheScopeCollisionRule,
  dockerBakeFileUnusedInCiRule,
  ineffectiveConcurrencyGroupRule,
  ineffectiveCacheSaveConditionRule,
  pushAndPullRequestDoubleRunRule,
  missingConcurrencyRule,
  githubMacosConcurrencyBottleneckRule,
  missingIfChangedRule,
  missingPathsFilterRule,
  missingDependencyCacheRule,
  missingDependencyCacheBuildkiteRule,
  missingFailFastCancellationRule,
  missingCancelOnBuildFailingRule,
  missingAngularCliCacheRule,
  missingGradleBuildCacheRule,
  missingMakeJFlagRule,
  missingNextBuildCacheRule,
  missingPathIgnoreForNonCodeRule,
  matrixArtifactNameCollisionRule,
  matrixShardDenominatorMismatchRule,
  matrixTestJobWithoutTestShardingRule,
  missingReleaseDownstreamSuccessGuardRule,
  missingTestWorkerTuningForStandardRunnerRule,
  missingTurboCacheRule,
  namespaceArtifactActionsRule,
  namespaceBuildGhaCacheExportRule,
  namespaceCacheAfterInstallRule,
  namespaceCacheBeforeCheckoutRule,
  namespaceCacheBeforeToolchainRule,
  namespaceRedundantSetupCacheRule,
  namespaceUnbalancedRunnerShapeRule,
  namespaceRedundantBuildxSetupRule,
  namespaceRedundantQemuSetupRule,
  nativeDependencyMayFallBackToSourceBuildRule,
  npmAuditInCiRule,
  outdatedDatadogLambdaExtensionRule,
  outdatedSetupActionWithoutCacheRule,
  nodeModulesCacheWithNpmCiRule,
  noxWithoutUvBackendRule,
  npmCiOverNpmInstallRule,
  pdmWithoutUseUvRule,
  ungatedHeavyJobRule,
  ungatedPrCacheSaveRule,
  ungatedPrDockerGhaExportRule,
  unnecessaryAppInstallForLintJobRule,
  unnecessaryNpmGlobalUpgradeBeforeNpmInstallRule,
  unnecessaryCheckoutWhenOnlyUsingArtifactsRule,
  deepCheckoutExcessiveDepthRule,
  deepCheckoutWithoutNeedRule,
  depotBuildGhaCacheExportRule,
  depotXcodeDeriveddataRestoreRule,
  depotXcodeXcconfigOverrideRule,
  missingTimeoutInMinutesBuildkiteRule,
  missingTimeoutInMinutesGitlabCiRule,
  missingTimeoutMinutesRule,
  redundantNpxOrBootstrapRule,
  redundantInstallForPreinstalledCliRule,
  redundantManualCacheWithSetupActionRule,
  preferLefthookForComplexGitHooksRule,
  preferDornyPathsFilterForScopedJobsRule,
  preferJest30ForJest29Rule,
  preferLocalstackAlternativesRule,
  preferLocalstackPerformanceMilestoneRule,
  preferMiseOverNvmInCiRule,
  preferMockserver91Rule,
  preferMoto5121Rule,
  preferBuildxBuildOverDockerBuildRule,
  preferAwsCdkCli21125ForHotswapRule,
  preferAzurite336Rule,
  preferCacheAptPkgsAction131Rule,
  preferCcacheAction1220OnWindowsRule,
  preferCdkExpressModeInDevelopmentRule,
  preferCdkMethodDirectInDevelopmentRule,
  dbIoReduceRule,
  preferDirectUploadForCompressedArtifactsRule,
  preferDownloadArtifactV8ForArchivesRule,
  preferDynamodbLocal31Rule,
  preferElasticmq135Rule,
  preferElasticmqNativeImageRule,
  preferElixirParallelDepsCompileRule,
  preferEslintConcurrencyRule,
  preferInstallAction238ForNextestRule,
  preferOxlintOverEslintRule,
  preferOxlintTypeCheckOverTscRule,
  preferOxfmtOverPrettierRule,
  preferBunFmtOverPrettierRule,
  preferPnpm1210Rule,
  preferPnpmSetupForStoreOnlyCacheRule,
  preferPrekOverPreCommitRule,
  preferPulumiActions42Rule,
  preferNextjs12MinorPerformanceMilestoneRule,
  preferNextjs13MinorPerformanceMilestoneRule,
  preferNextjs14MinorPerformanceMilestoneRule,
  preferNextjs16MinorPerformanceMilestoneRule,
  preferPython311Rule,
  preferRailsPerformanceMilestoneRule,
  preferRuby3YjitRule,
  preferRustCache292Rule,
  preferSccacheAction006Rule,
  preferStorybook6MinorPerformanceMilestoneRule,
  preferStorybook7MinorPerformanceMilestoneRule,
  preferStorybookTestFlagRule,
  preferTailwindV4UpgradeToolRule,
  preferTestReporter23ForXmlRule,
  preferNativeArmRunnerOverQemuRule,
  preferFrozenLockfileRule,
  preferNodeRunOverNpmRunRule,
  preferNextestForHeavyRustTestsRule,
  preferBuildxBakeForMultipleImagesRule,
  preferSparseCheckoutForScopedWorkflowRule,
  preferStandardArmRunnerForApiCliRule,
  preferStandardArmRunnerForPortableToolingRule,
  preferSetupBunForLightweightNodeToolingRule,
  preferSetupGradle62ForEnhancedCacheRule,
  preferSetupJavaV6Rule,
  preferSetupMinicondaV4Rule,
  preferSetupUvForLightweightPythonToolingRule,
  preferSetupUvV9ForVersionResolutionRule,
  preferUv012Rule,
  preferUvPipOverPipRule,
  preferWiremock311Rule,
  preferWorkflowDispatchRunDetailsRule,
  preferZstdCompressionForPushedDockerImagesRule,
  railsDbSchemaLoadOverMigrateRule,
  rubySetupRubyMissingBundlerCacheRule,
  preferRuffFormatOverBlackRule,
  preferRuffImportSortingOverIsortRule,
  repeatedInstallInSameJobRule,
  repeatedLintInSameWorkflowRule,
  repeatedBootstrapSetupRule,
  repeatedBuildInSameWorkflowRule,
  reusableWorkflowDuplicateTriggerRule,
  reusableWorkflowRedundantMatrixRule,
  scheduledHeavyWorkflowWithoutThrottlingRule,
  skipCheckoutOnAnnotationStepsRule,
  stepOutputComparedToBooleanRule,
  duplicateCheckoutInSameWorkflowRule,
  duplicateInstallOrLintRule,
  elixirOtpVersionPerformanceRule,
  fixedSleepWithServiceContainersRule,
  goBuildBeforeRaceTestRule,
  hatchWithoutUvInstallerRule,
  toxWithoutToxUvRule,
  wastefulNpmGlobalInstallRule,
  wastefulPackageInstallInContainerRule,
  workflowInputConditionTypeRule,
  goTestBroadPackageSerialPOneRule,
  goTestInstallFlagRemovedRule,
  goTestRepeatsVetAfterGoVetRule,
] satisfies readonly (AnyRuleModule & {
  meta: { impliedChecks?: readonly RegisteredRuleId[] };
})[];

const _repoIds = repositoryDiagnosticCollectors.map((c) => c.id);
const _validation = validateImpliedChecks(allRules, _repoIds);
for (const { sourceId, targetId } of _validation.missingTargets) {
  console.warn(
    `[validate-implied-checks] Rule "${sourceId}" references non-existent implied check "${targetId}".`,
  );
}
for (const ruleId of _validation.unregisteredRules) {
  console.warn(`[validate-implied-checks] Rule "${ruleId}" is not registered in RULE_REGISTRY.`);
}
for (const { sourceId, targetId } of _validation.unregisteredImplications) {
  console.warn(
    `[validate-implied-checks] Implication from "${sourceId}" to unregistered rule "${targetId}".`,
  );
}

const ruleIds = new Set(allRules.map((r) => r.meta.id));
for (const [id, entry] of Object.entries(RULE_REGISTRY)) {
  if (entry.kind === "workflow" && !ruleIds.has(id)) {
    console.warn(
      `[validate-implied-checks] Registered rule "${id}" is not present in allRules — possible orphan.`,
    );
  }
}

const _gaRules = allRules.filter(
  (rule) => ((rule.meta as RuleMeta).scope ?? "github-actions") === "github-actions",
);
const _buildkiteRules = allRules.filter((rule) => (rule.meta as RuleMeta).scope === "buildkite");
const _gitlabRules = allRules.filter((rule) => (rule.meta as RuleMeta).scope === "gitlab-ci");
const _circleRules = allRules.filter((rule) => (rule.meta as RuleMeta).scope === "circleci");
const _allScopeRules = allRules.filter((rule) => (rule.meta as RuleMeta).scope === "all");

const _mergedGA = (_gaRules as AnyRuleModule[]).concat(_allScopeRules);
const _mergedBuildkite = (_buildkiteRules as AnyRuleModule[]).concat(_allScopeRules);
const _mergedGitlab = (_gitlabRules as AnyRuleModule[]).concat(_allScopeRules);
const _mergedCircle = (_circleRules as AnyRuleModule[]).concat(_allScopeRules);

function _compileMask(
  features: RequiredFeatures | undefined,
): ((state: Record<string, unknown>) => boolean) | undefined {
  if (!features) {
    return undefined;
  }
  const checks: ((state: Record<string, unknown>) => boolean)[] = [];
  if (features.workflowFacts) {
    for (const [key, required] of Object.entries(features.workflowFacts)) {
      checks.push((state) => state[key] === required);
    }
  }
  if (features.toolPresence) {
    for (const [key, required] of Object.entries(features.toolPresence)) {
      checks.push(
        (state) => (state.toolPresence as ReadonlyMap<string, boolean>).get(key) === required,
      );
    }
  }
  if (checks.length === 0) {
    return undefined;
  }
  return (state) => {
    for (let i = 0; i < checks.length; i++) {
      if (!checks[i]!(state)) {
        return false;
      }
    }
    return true;
  };
}

for (const rule of _mergedGA) {
  if (rule.meta.requiredFeatures && !rule.meta.featurePredicate) {
    rule.meta.featurePredicate = _compileMask(rule.meta.requiredFeatures);
  }
}
for (const rule of _mergedBuildkite) {
  if (rule.meta.requiredFeatures && !rule.meta.featurePredicate) {
    rule.meta.featurePredicate = _compileMask(rule.meta.requiredFeatures);
  }
}
for (const rule of _mergedGitlab) {
  if (rule.meta.requiredFeatures && !rule.meta.featurePredicate) {
    rule.meta.featurePredicate = _compileMask(rule.meta.requiredFeatures);
  }
}
for (const rule of _mergedCircle) {
  if (rule.meta.requiredFeatures && !rule.meta.featurePredicate) {
    rule.meta.featurePredicate = _compileMask(rule.meta.requiredFeatures);
  }
}

export const rulesByKind: RulesByKind = {
  "github-actions": _mergedGA,
  buildkite: _mergedBuildkite,
  "gitlab-ci": _mergedGitlab,
  circleci: _mergedCircle,
} as const;
