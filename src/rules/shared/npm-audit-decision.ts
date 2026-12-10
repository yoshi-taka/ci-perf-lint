export interface NpmAuditDecisionInput {
  isGithub: boolean;
  hasGithubPushOrPullRequest: boolean;
  workflowIsSecurityNamed: boolean;
  entryIsSecurityNamed: boolean;
  hasAuditCommand: boolean;
}

/**
 * Pure per-command decision for npm-audit-in-ci. GitHub trigger/name
 * exemptions apply only to GitHub documents; other CI formats are treated as
 * ordinary pipelines.
 */
export function shouldFlagNpmAudit(input: NpmAuditDecisionInput): boolean {
  if (!input.hasAuditCommand || input.entryIsSecurityNamed) {
    return false;
  }
  if (!input.isGithub) {
    return true;
  }
  return input.hasGithubPushOrPullRequest && !input.workflowIsSecurityNamed;
}
