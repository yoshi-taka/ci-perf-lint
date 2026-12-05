import path from "node:path";
import type { Diagnostic, RuleMeta } from "../types.ts";
import { cargoProjectIndex } from "../cargo-projects.ts";
import { buildRepositoryDiagnostic } from "./diagnostics.ts";
import { collectCargoAuditCoverage } from "./cargo-audit-coverage.ts";
import type { RepositoryDiagnosticContext } from "./collector-types.ts";

const meta = {
  id: "prefer-cargo-shear-in-ci",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/prefer-cargo-shear-in-ci.md",
} satisfies RuleMeta;

const CONFIG_FILE_NAMES = [".cargo-shear.toml", ".shear.toml", "shear.toml", ".machete.toml"];

async function hasConfigFile(context: RepositoryDiagnosticContext, directory: string) {
  const index = cargoProjectIndex(context.scanContext);
  for (const name of CONFIG_FILE_NAMES) {
    const relative = path.posix.join(directory, name);
    if (await context.scanContext.pathExists(context.scanContext.resolve(relative))) {
      return (await index.owned(relative)) ? true : undefined;
    }
  }
  return false;
}

export async function collectPreferCargoShearInCiDiagnostics(
  context: RepositoryDiagnosticContext,
): Promise<Diagnostic[]> {
  const coverage = await collectCargoAuditCoverage(context);
  const findings: Diagnostic[] = [];
  for (const workspace of coverage.workspaces) {
    const directory = workspace.directory;
    const configured = await hasConfigFile(context, directory);
    if (
      coverage.uncertain(directory) ||
      configured !== false ||
      workspace.metadata.workspaceAuditConfig
    ) {
      continue;
    }
    const uncovered = new Set<string>();
    if (
      Object.keys(workspace.metadata.workspaceDependencies).length &&
      !coverage.covered(directory, directory)
    ) {
      uncovered.add(directory);
    }
    let unknown = false;
    for (const member of workspace.packages) {
      if (
        !member.metadata.hasDependencies ||
        member.metadata.packageAuditConfig ||
        coverage.covered(directory, member.directory)
      ) {
        continue;
      }
      const configuredMember =
        member.directory === directory ? false : await hasConfigFile(context, member.directory);
      if (configuredMember === undefined) {
        unknown = true;
        break;
      }
      if (!configuredMember) {
        uncovered.add(member.directory);
      }
    }
    if (unknown || !uncovered.size) {
      continue;
    }
    findings.push(
      buildRepositoryDiagnostic(context.repository, meta, {
        location: { path: path.posix.join(directory, "Cargo.toml"), line: 1, column: 1 },
        message: `Rust project "${directory}" has dependency declarations without a visible covering unused-dependency check (cargo-shear or cargo-machete) in CI.`,
        why: "Unused dependencies can add compilation work and build-graph synchronization. A static dependency audit can identify candidates, but declared dependencies alone do not prove waste; generated imports, features and platforms need review.",
        suggestion: `If compatible, run cargo shear --deny-warnings (or an equivalent cargo-machete check) from project "${directory}". Review false positives and intentional exclusions before removing dependencies.`,
        measurementHint:
          "Compare equivalent cargo build/check time, dependency counts and target size after reviewing and removing confirmed-unused dependencies.",
        aiHandoff: `Review project "${directory}" and uncovered dependency declarations at ${[
          ...uncovered,
        ]
          .sort()
          .slice(0, 8)
          .map((dir) => path.posix.join(dir, "Cargo.toml"))
          .join(
            ", ",
          )}${uncovered.size > 8 ? ", ..." : ""}. Check actual CI cwd and checker scope. Workspace metadata applies to members; a member's package ignore does not configure siblings. Preserve macro-generated imports, feature-only dependencies, intentional exclusions and workspace-hack crates. Trial a covering audit with the same workspace/features, review each finding, then build and test. Do not edit unrelated root/sibling projects merely to clear this warning.`,
        score: 45,
      }),
    );
  }
  return findings;
}
