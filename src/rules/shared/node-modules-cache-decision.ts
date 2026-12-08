export interface NodeModulesCacheDecisionInput {
  restoresNodeModules: boolean;
  runsNpmCi: boolean;
  npmCiGuarded: boolean;
}

/**
 * Pure per-job decision for node-modules-cache-with-npm-ci. Kept separate so
 * the Boolean contract can be compared with a Z3 model.
 */
export function shouldFlagNodeModulesCache(input: NodeModulesCacheDecisionInput): boolean {
  return input.restoresNodeModules && input.runsNpmCi && !input.npmCiGuarded;
}
