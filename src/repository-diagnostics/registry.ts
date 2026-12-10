import { collectBundlerExternalSubpathLeakDiagnostics } from "./bundler-external-subpath-leak.ts";
import { collectConsiderFasterCiProviderDiagnostics } from "./consider-faster-ci-provider.ts";
import { collectGradleBuildCacheNotConfiguredDiagnostics } from "./gradle-build-cache-not-configured.ts";
import { collectGradleFormatterApplyInCompileDiagnostics } from "./gradle-formatter-apply-in-compile.ts";
import { collectGradleParallelNotEnabledDiagnostics } from "./gradle-parallel-not-enabled.ts";
import { collectGradleRepositoriesWithoutContentFilterDiagnostics } from "./gradle-repositories-without-content-filter.ts";
import { collectJvmCdsOpportunityDiagnostics } from "./jvm-cds-opportunity.ts";
import { collectMavenParallelNotEnabledDiagnostics } from "./maven-parallel-not-enabled.ts";
import { collectPreferInnerLoopChecksDiagnostics } from "./prefer-inner-loop-checks.ts";
import {
  collectTestcontainersFixedSleepDiagnostics,
  collectTestcontainersSharedLifecycleDiagnostics,
} from "./testcontainers-java.ts";
import type { Diagnostic } from "../types.ts";
import type { GatedContext, GateKey, RepositoryDiagnosticContext } from "./collector-types.ts";
import { assertGateProof, buildTypedContext } from "./collector-types.ts";
import type { GateExpr } from "./gate-expr.ts";
import { cdkDiagnosticCollectors } from "./collectors-cdk.ts";
import {
  datadogDiagnosticCollectors,
  dockerDiagnosticCollectors,
  elixirDiagnosticCollectors,
  largeFileDiagnosticCollectors,
  toolDiagnosticCollectors,
} from "./collectors-foundation.ts";
import { javascriptDiagnosticCollectors } from "./collectors-javascript.ts";
import { pytestDiagnosticCollectors, pythonDiagnosticCollectors } from "./collectors-python.ts";
import { terraformDiagnosticCollectors } from "./collectors-terraform.ts";
import type { buildGateProofs } from "./gates.ts";
import { gateKeys } from "./gates.ts";

export const repositoryDiagnosticCollectors = [
  ...javascriptDiagnosticCollectors,
  ...dockerDiagnosticCollectors,
  ...largeFileDiagnosticCollectors,
  ...datadogDiagnosticCollectors,
  ...terraformDiagnosticCollectors,
  ...pytestDiagnosticCollectors,
  ...pythonDiagnosticCollectors,
  ...cdkDiagnosticCollectors,
  ...elixirDiagnosticCollectors,
  ...toolDiagnosticCollectors,
  {
    id: "bundler-external-subpath-leak",
    gate: gateKeys.javascriptTooling,
    collect: (context: GatedContext<"hasJavaScriptTooling">) =>
      collectBundlerExternalSubpathLeakDiagnostics(context),
  } as const,
  {
    id: "consider-testcontainers-shared-lifecycle",
    gate: gateKeys.jvm,
    collect: collectTestcontainersSharedLifecycleDiagnostics,
  } as const,
  {
    id: "gradle-build-cache-not-configured",
    gate: gateKeys.gradle,
    collect: (context: GatedContext<"hasGradle">) =>
      collectGradleBuildCacheNotConfiguredDiagnostics(context),
  } as const,
  {
    id: "gradle-formatter-apply-in-compile",
    gate: gateKeys.gradle,
    collect: (context: GatedContext<"hasGradle">) =>
      collectGradleFormatterApplyInCompileDiagnostics(context),
  } as const,
  {
    id: "gradle-parallel-not-enabled",
    gate: gateKeys.gradle,
    collect: (context: GatedContext<"hasGradle">) =>
      collectGradleParallelNotEnabledDiagnostics(context),
  } as const,
  {
    id: "gradle-repositories-without-content-filter",
    gate: gateKeys.gradle,
    collect: (context: GatedContext<"hasGradle">) =>
      collectGradleRepositoriesWithoutContentFilterDiagnostics(context),
  } as const,
  {
    id: "jvm-cds-opportunity-for-repeated-startup",
    gate: gateKeys.jvm,
    collect: (context: GatedContext<"hasJvm">) => collectJvmCdsOpportunityDiagnostics(context),
  } as const,
  {
    id: "maven-parallel-not-enabled",
    gate: gateKeys.jvm,
    collect: (context: GatedContext<"hasJvm">) =>
      collectMavenParallelNotEnabledDiagnostics(context),
  } as const,
  {
    id: "consider-faster-ci-provider",
    collect: collectConsiderFasterCiProviderDiagnostics,
  } as const,
  {
    id: "prefer-inner-loop-checks",
    collect: collectPreferInnerLoopChecksDiagnostics,
  } as const,
  {
    id: "testcontainers-fixed-sleep-after-start",
    gate: gateKeys.jvm,
    collect: collectTestcontainersFixedSleepDiagnostics,
  } as const,
] as const;

export interface CollectorLike {
  id: string;
  gate?: GateKey;
  gates?: readonly GateKey[];
  gateExpr?: GateExpr<GateKey>;
  collect: (ctx: RepositoryDiagnosticContext) => Diagnostic[] | Promise<Diagnostic[]>;
}

export function runRepositoryDiagnosticCollector(
  collector: CollectorLike,
  context: RepositoryDiagnosticContext,
  proofs: ReturnType<typeof buildGateProofs>,
): Diagnostic[] | Promise<Diagnostic[]> {
  if (collector.gate) {
    const gateTrue = assertGateProof(collector.gate, proofs);
    return collector.collect(buildTypedContext(context, collector.gate, gateTrue.__proof));
  }
  if (collector.gates) {
    for (const g of collector.gates) {
      assertGateProof(g, proofs);
    }
  }
  return collector.collect(context);
}
