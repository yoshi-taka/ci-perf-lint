import { findingFingerprint } from "./reporters-fingerprint.ts";
import type { Confidence, Diagnostic, Severity } from "./types.ts";
import pkg from "../package.json" with { type: "json" };

const publicDocsBaseUrl = "https://ci-perf-lint.veritycost.com";
const sarifSchemaUrl = "https://json.schemastore.org/sarif-2.1.0.json";

type SarifLevel = "error" | "warning" | "note";

interface SarifRule {
  id: string;
  name: string;
  shortDescription: { text: string };
  fullDescription: { text: string };
  helpUri?: string;
  help: { text: string; markdown?: string };
  defaultConfiguration: { level: SarifLevel };
  properties: {
    precision: "very-high" | "high" | "medium" | "low";
    "problem.severity": "error" | "warning" | "recommendation";
  };
}

interface SarifResult {
  ruleId: string;
  ruleIndex: number;
  level: SarifLevel;
  message: { text: string };
  locations: {
    physicalLocation: {
      artifactLocation: { uri: string };
      region: { startLine: number; startColumn: number };
    };
  }[];
  partialFingerprints: { primaryLocationLineHash: string };
}

interface SarifLog {
  $schema: string;
  version: "2.1.0";
  runs: {
    tool: {
      driver: {
        name: string;
        version: string;
        informationUri: string;
        rules: SarifRule[];
      };
    };
    results: SarifResult[];
  }[];
}

function sarifLevel(severity: Severity): SarifLevel {
  switch (severity) {
    case "error":
      return "error";
    case "warning":
      return "warning";
    case "suggestion":
      return "note";
  }
}

function sarifPrecision(confidence: Confidence): SarifRule["properties"]["precision"] {
  switch (confidence) {
    case "high":
      return "high";
    case "medium":
      return "medium";
    case "low":
      return "low";
  }
}

function sarifProblemSeverity(severity: Severity): SarifRule["properties"]["problem.severity"] {
  switch (severity) {
    case "error":
      return "error";
    case "warning":
      return "warning";
    case "suggestion":
      return "recommendation";
  }
}

function ruleDocsUrl(docsPath: string): string | undefined {
  const match = docsPath.match(/^docs\/rules\/(.+)\.md$/);
  return match ? `${publicDocsBaseUrl}/rules/${match[1]}` : undefined;
}

function buildRule(finding: Diagnostic): SarifRule {
  const docsUrl = ruleDocsUrl(finding.docsPath);
  const helpText = docsUrl ?? finding.docsPath;

  return {
    id: finding.ruleId,
    name: finding.ruleId,
    shortDescription: { text: finding.message },
    fullDescription: { text: finding.why },
    ...(docsUrl ? { helpUri: docsUrl } : {}),
    help: {
      text: `Rule documentation: ${helpText}`,
      ...(docsUrl ? { markdown: `[Rule documentation](${docsUrl})` } : {}),
    },
    defaultConfiguration: { level: sarifLevel(finding.severity) },
    properties: {
      precision: sarifPrecision(finding.confidence),
      "problem.severity": sarifProblemSeverity(finding.severity),
    },
  };
}

function artifactUri(filePath: string): string {
  return filePath
    .replaceAll("\\", "/")
    .replace(/^\.\//, "")
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function resultMessage(finding: Diagnostic): string {
  return [
    finding.message,
    `Why it matters: ${finding.why}`,
    `Suggested action: ${finding.suggestion}`,
    `Measurement hint: ${finding.measurementHint}`,
  ].join("\n\n");
}

export function renderSarif(findings: readonly Diagnostic[]): string {
  const rules: SarifRule[] = [];
  const ruleIndexById = new Map<string, number>();
  const results: SarifResult[] = [];

  for (const finding of findings) {
    let ruleIndex = ruleIndexById.get(finding.ruleId);
    if (ruleIndex === undefined) {
      ruleIndex = rules.length;
      ruleIndexById.set(finding.ruleId, ruleIndex);
      rules.push(buildRule(finding));
    }

    results.push({
      ruleId: finding.ruleId,
      ruleIndex,
      level: sarifLevel(finding.severity),
      message: { text: resultMessage(finding) },
      locations: [
        {
          physicalLocation: {
            artifactLocation: { uri: artifactUri(finding.location.path) },
            region: {
              startLine: Math.max(1, finding.location.line),
              startColumn: Math.max(1, finding.location.column),
            },
          },
        },
      ],
      partialFingerprints: {
        primaryLocationLineHash: `${findingFingerprint(finding).slice(0, 16)}:1`,
      },
    });
  }

  const log: SarifLog = {
    $schema: sarifSchemaUrl,
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "ci-perf-lint",
            version: pkg.version,
            informationUri: publicDocsBaseUrl,
            rules,
          },
        },
        results,
      },
    ],
  };

  return JSON.stringify(log, null, 2);
}
