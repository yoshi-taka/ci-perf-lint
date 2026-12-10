#!/usr/bin/env bun
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const ruleId = process.argv[2];
if (!ruleId) {
  console.error("Usage: bun run scripts/new-rule.ts <rule-id>");
  process.exit(1);
}

const camelCaseId = ruleId.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
const ruleSymbol = `${camelCaseId}Rule`;
const title = ruleId
  .split("-")
  .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
  .join(" ");

const ruleFile = path.join("src/rules", `${ruleId}.ts`);
const docsFile = path.join("docs/rules", `${ruleId}.md`);
const rulesIndexFile = path.join("src/rules", "index.ts");

const ruleTemplate = `import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { WorkflowDocument } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";

const meta = {
  id: "${ruleId}",
  severity: "warning",
  confidence: "high",
  docsPath: "docs/rules/${ruleId}.md",
} satisfies RuleMeta;

export const ${ruleSymbol} = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext): Diagnostic[] {
    const findings: Diagnostic[] = [];

    for (const job of workflow.jobs) {
      for (const step of job.steps) {
        const run = step.run ?? "";
        // TODO: implement detection logic
        if (!run) {
          continue;
        }

        findings.push(
          buildDiagnostic(workflow, meta, step.runNode ?? step.node, {
            message: \`Job "\${job.id}" has a performance issue.\`,
            why: "Why it matters for CI performance or waste.",
            suggestion: "What to change.",
            measurementHint: "How to verify the change.",
            aiHandoff: \`Review \${workflow.relativePath} job "\${job.id}" and take suggested action.\`,
            score: 50,
          }),
        );
      }
    }

    return findings;
  },
};
`;

const docsTemplate = `# ${title}

One concrete sentence describing the waste this rule flags. This paragraph becomes the rule index summary.

## Why it matters

## What it flags

## Suggested action

## Verification

## Compatibility notes
`;

function registerRule(): void {
  const lines = readFileSync(rulesIndexFile, "utf8").split("\n");
  const importPattern = /^import \{ (\w+) \} from "\.\/[^"]+\.ts";$/;
  const importLine = `import { ${ruleSymbol} } from "./${ruleId}.ts";`;

  let importAt = -1;
  let lastImportAt = -1;
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i]!.match(importPattern);
    if (!match) {
      continue;
    }
    lastImportAt = i;
    if (importAt === -1 && match[1]! > ruleSymbol) {
      importAt = i;
    }
  }
  if (importAt === -1) {
    importAt = lastImportAt + 1;
  }
  lines.splice(importAt, 0, importLine);

  const allRulesStart = lines.findIndex((line) => line.startsWith("export const allRules = ["));
  if (allRulesStart === -1) {
    throw new Error("allRules array not found in src/rules/index.ts");
  }
  let ruleAt = -1;
  let allRulesEnd = -1;
  for (let i = allRulesStart + 1; i < lines.length; i++) {
    if (lines[i]!.startsWith("]")) {
      allRulesEnd = i;
      break;
    }
    const match = lines[i]!.match(/^  (\w+),$/);
    if (match && ruleAt === -1 && match[1]! > ruleSymbol) {
      ruleAt = i;
    }
  }
  if (allRulesEnd === -1) {
    throw new Error("allRules array end not found in src/rules/index.ts");
  }
  lines.splice(ruleAt === -1 ? allRulesEnd : ruleAt, 0, `  ${ruleSymbol},`);

  writeFileSync(rulesIndexFile, lines.join("\n"));
}

writeFileSync(ruleFile, ruleTemplate);
writeFileSync(docsFile, docsTemplate);
registerRule();

console.log(`Created ${ruleFile}`);
console.log(`Created ${docsFile}`);
console.log(`Registered ${ruleSymbol} in ${rulesIndexFile}`);
console.log("");
console.log("Next steps:");
console.log(`1. Add fixture paths to test/fixtures.ts if needed`);
console.log(`2. Add focused tests in test/analyze-repository-*.test.ts`);
console.log(`3. Update docs/rules/README.md (or run: bun run scripts/generate-rule-docs.ts)`);
