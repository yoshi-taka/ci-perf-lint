/* oxlint-disable typescript/prefer-for-of */
import type { AnyRuleModule, RulesByKind } from "../rule-engine/types.ts";
import type { RuleMeta, RequiredFeatures } from "../types.ts";
import { RULE_REGISTRY } from "../rule-engine/rule-id.ts";
import { allRules } from "./registry.generated.ts";
export { allRules };
import { validateImpliedChecks } from "./validate-implied-checks.ts";
import { repositoryDiagnosticCollectors } from "../repository-diagnostics/index.ts";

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

function applyFeaturePredicates(rules: readonly AnyRuleModule[]): void {
  for (const rule of rules) {
    if (rule.meta.requiredFeatures && !rule.meta.featurePredicate) {
      rule.meta.featurePredicate = _compileMask(rule.meta.requiredFeatures);
    }
  }
}

for (const rules of [_mergedGA, _mergedBuildkite, _mergedGitlab, _mergedCircle]) {
  applyFeaturePredicates(rules);
}

export const rulesByKind: RulesByKind = {
  "github-actions": _mergedGA,
  buildkite: _mergedBuildkite,
  "gitlab-ci": _mergedGitlab,
  circleci: _mergedCircle,
} as const;
