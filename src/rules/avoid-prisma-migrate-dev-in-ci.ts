import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { CIDocument, CommandEntry } from "./shared/any-step.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { collectCommandEntries } from "./shared/any-step.ts";
import { shellCommands } from "./shared/command-patterns.ts";

const meta = {
  id: "avoid-prisma-migrate-dev-in-ci",
  severity: "warning",
  confidence: "high",
  docsPath: "docs/rules/avoid-prisma-migrate-dev-in-ci.md",
  scope: "all",
} satisfies RuleMeta;

const PRINTED_COMMANDS = new Set(["echo", "printf"]);

function commandUsesPrismaMigrateDev(tokens: readonly string[]): boolean {
  if (tokens.length === 0) {
    return false;
  }
  const first = tokens[0]!.toLowerCase();
  if (PRINTED_COMMANDS.has(first)) {
    return false;
  }
  if (tokens.includes("--create-only")) {
    return false;
  }
  for (let index = 0; index < tokens.length - 2; index++) {
    // `npx prisma@5.20.0 migrate dev` names the CLI with a version suffix.
    if (
      /^prisma(?:@[^@\s]+)?$/i.test(tokens[index]!) &&
      tokens[index + 1]!.toLowerCase() === "migrate" &&
      tokens[index + 2]!.toLowerCase() === "dev"
    ) {
      return true;
    }
  }
  return false;
}

function textUsesPrismaMigrateDev(text: string): boolean {
  for (const command of shellCommands(text)) {
    if (commandUsesPrismaMigrateDev(command)) {
      return true;
    }
  }
  return false;
}

export const avoidPrismaMigrateDevInCiRule = {
  meta,
  check(doc: CIDocument, _context: RuleContext): Diagnostic[] {
    const findings: Diagnostic[] = [];
    const entries = collectCommandEntries(doc);

    const byJob = new Map<string, CommandEntry[]>();
    for (const entry of entries) {
      if (!textUsesPrismaMigrateDev(entry.text)) {
        continue;
      }
      const group = byJob.get(entry.jobName) ?? [];
      group.push(entry);
      byJob.set(entry.jobName, group);
    }

    for (const [jobName, offending] of byJob) {
      const node = offending[0]!.node;
      findings.push(
        buildDiagnostic(doc, meta, node, {
          message: `Job "${jobName}" uses \`prisma migrate dev\` in CI.`,
          why: "`prisma migrate dev` is a development command: it creates a shadow database, runs drift detection, and can prompt for input. In CI it is slower and less predictable than applying already-reviewed migrations.",
          suggestion:
            "Use `prisma migrate deploy` to apply committed migrations in CI, or `prisma migrate diff` / `prisma validate` for verification. Reserve `prisma migrate dev` for local development.",
          measurementHint:
            "Compare CI database setup time before and after switching from `prisma migrate dev` to `prisma migrate deploy`.",
          aiHandoff: `Review ${doc.relativePath} job "${jobName}" and replace \`prisma migrate dev\` with \`prisma migrate deploy\` (or a verification-only command) where appropriate. Keep \`--create-only\` only for migration-generation checks.`,
          score: 60,
        }),
      );
    }

    return findings;
  },
};
