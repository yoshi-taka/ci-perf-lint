import path from "node:path";
import { renderGithubAnnotations } from "./reporters-github.ts";
import { renderGitlabCodeQuality } from "./reporters-gitlab.ts";
import { renderSarif } from "./reporters-sarif.ts";
import { summarizeLocations } from "./location-summary.ts";
import type {
  AggregatedFinding,
  Diagnostic,
  OutputFormat,
  RenderOptions,
  ReportData,
  WorkflowSummary,
} from "./types.ts";

const maxRenderedAffectedLocations = 5;
const publicDocsBaseUrl = "https://ci-perf-lint.veritycost.com";

const ESC = "\x1b";

function osc8Url(url: string): string {
  return `${ESC}]8;;${url}${ESC}\\`;
}

function osc8Link(url: string, text: string): string {
  return `${osc8Url(url)}${text}${osc8Url("")}`;
}

function maybeHyperlink(url: string, text: string, options: RenderOptions): string {
  return options.hyperlinks ? osc8Link(url, text) : text;
}

const ansi = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[90m",
  highlight: "\x1b[36m",
  code: "\x1b[32m",
  link: "\x1b[90m\x1b[4m",
  warning: "\x1b[93m",
};

function withColor(code: string, text: string): string {
  return `${code}${text}${ansi.reset}`;
}

function maybeColor(code: string, text: string, options: RenderOptions): string {
  return options.colors ? withColor(code, text) : text;
}

const inlineCodeRe = /`([^`]+)`/g;
const quotedIdentRe = /"([\w@./-]+)"/g;

function highlightInlineCode(text: string, options: RenderOptions): string {
  if (!options.colors) {
    return text;
  }
  return text.replace(inlineCodeRe, (_m, code: string) => {
    return `\`${withColor(ansi.code, code)}\``;
  });
}

function highlightQuotedIdents(text: string, options: RenderOptions): string {
  if (!options.colors) {
    return text;
  }
  return text.replace(quotedIdentRe, (_m, ident: string) => {
    return `"${withColor(ansi.code, ident)}"`;
  });
}

function highlightMessage(text: string, options: RenderOptions): string {
  if (!options.colors) {
    return text;
  }
  const withPaths = text.replace(filePathRe, (_m, fp: string) => {
    return withColor(ansi.dim, fp);
  });
  return highlightQuotedIdents(highlightInlineCode(withPaths, options), options);
}

const filePathRe = /([\w./@-]+\/(?:[\w.-]+\.(?:ya?ml|json|ts|js|tsx|jsx|md|toml|lock|txt))\b)/g;

function hyperlinkFilePath(fp: string, options: RenderOptions): string {
  if (!options.hyperlinks || !options.cwd) {
    return withColor(ansi.dim, fp);
  }
  const absPath = path.resolve(options.cwd, fp);
  return osc8Link(`file://${absPath}`, withColor(ansi.dim, fp));
}

function highlightAiHandoff(text: string, options: RenderOptions): string {
  if (!options.colors) {
    return text;
  }
  const withPaths = text.replace(filePathRe, (_m, fp: string) => {
    return hyperlinkFilePath(fp, options);
  });
  return highlightQuotedIdents(highlightInlineCode(withPaths, options), options);
}

export function affectedLocationLimit(options: RenderOptions): number {
  return options.showAllLocations ? Number.POSITIVE_INFINITY : maxRenderedAffectedLocations;
}

export function renderBacktickedListWithRemainder(
  values: string[],
  limit = maxRenderedAffectedLocations,
  options?: RenderOptions,
): string {
  const visibleValues = values.slice(0, limit).map((value) => {
    const linked = hyperlinkLocationText(value, options);
    return `\`${linked}\``;
  });
  const remainingCount = values.length - visibleValues.length;
  if (remainingCount > 0) {
    visibleValues.push(`+${remainingCount} more`);
  }
  return visibleValues.join(", ");
}

function renderTopAvailabilityNote(report: ReportData, options: RenderOptions): string | undefined {
  const requestedTopCount = options.topCount;
  if (
    typeof requestedTopCount !== "number" ||
    report.topAggregatedFindings.length === 0 ||
    report.topAggregatedFindings.length >= requestedTopCount
  ) {
    return undefined;
  }

  const groupCount = report.topAggregatedFindings.length;
  const findingCount = report.findings.length;
  const groupLabel = groupCount === 1 ? "rule group" : "rule groups";
  const findingLabel = findingCount === 1 ? "finding" : "findings";
  return `Only ${groupCount} ${groupLabel} available in this scan mode (${findingCount} ${findingLabel} total).`;
}

function renderSourceLocation(finding: Diagnostic, options?: RenderOptions): string {
  const text = `${finding.location.path}:${finding.location.line}:${finding.location.column}`;
  return maybeFileLink(text, finding.location.path, finding.location.line, options);
}

function maybeFileLink(
  text: string,
  filePath: string,
  line: number,
  options?: RenderOptions,
): string {
  let linked = text;
  if (options?.hyperlinks && options.cwd) {
    const absPath = path.resolve(options.cwd, filePath);
    const url = `file://${absPath}#L${line}`;
    linked = osc8Link(url, text);
  }
  return maybeColor(ansi.dim, linked, options ?? {});
}

const locationPattern = /^(.+):(\d+):(\d+)$/;

function hyperlinkLocationText(locText: string, options?: RenderOptions): string {
  const opts = options ?? {};
  if (!opts.hyperlinks || !opts.cwd) {
    return maybeColor(ansi.dim, locText, opts);
  }
  const m = locText.match(locationPattern);
  if (!m) {
    return maybeColor(ansi.dim, locText, opts);
  }
  const absPath = path.resolve(opts.cwd, m[1]!);
  const url = `file://${absPath}#L${m[2]!}`;
  return osc8Link(url, maybeColor(ansi.dim, locText, opts));
}

function renderDocsLink(docsPath: string, options?: RenderOptions): string {
  const match = docsPath.match(/^docs\/rules\/(.+)\.md$/);
  if (!match) {
    const raw = options?.hyperlinks ? osc8Link(docsPath, docsPath) : docsPath;
    return maybeColor(ansi.link, raw, options ?? {});
  }

  const url = `${publicDocsBaseUrl}/rules/${match[1]}`;
  const raw = maybeHyperlink(url, url, options ?? {});
  return maybeColor(ansi.link, raw, options ?? {});
}

function affectedPackageCount(finding: AggregatedFinding): number {
  if (finding.scope !== "repository") {
    return 0;
  }
  return summarizeLocations(finding.locations).packageCount;
}

const packageDetailsHint =
  "Use --findings-only for individual findings or --show-all-locations for every affected path.";

function renderAggregatedContext(finding: AggregatedFinding): string {
  const { packageCount, otherLocationCount } = summarizeLocations(finding.locations);
  if (finding.scope === "repository" && packageCount >= 2) {
    return otherLocationCount > 0
      ? `${finding.ruleId} affects ${packageCount} packages across ${finding.locations.length} locations (${otherLocationCount} workflow/source location${otherLocationCount === 1 ? "" : "s"}); apply one consistent fix pattern where appropriate.`
      : `${finding.ruleId} affects ${packageCount} packages; apply one consistent fix pattern where appropriate.`;
  }
  if (
    finding.ruleId === "prefer-explicit-import-extensions" &&
    finding.scope === "repository" &&
    finding.locations.length >= 2
  ) {
    return `prefer-explicit-import-extensions appears in ${finding.locations.length} source/tooling locations. These are relative imports without a runtime file extension, such as \`./foo\` instead of \`./foo.ts\` or \`./foo.tsx\`; resolvers must probe candidate extensions and index files repeatedly, which can slow large Vite-family dev startup, transforms, tests, and builds.`;
  }

  if (finding.scope === "repository" && finding.locations.length >= 2) {
    return `${finding.ruleId} appears in ${finding.locations.length} source/tooling locations; apply one consistent fix pattern where appropriate.`;
  }

  if (finding.workflows.length >= 2 && finding.jobs.length >= 1) {
    return `repeated ${finding.ruleId} findings across multiple workflows; apply one consistent fix pattern where appropriate.`;
  }

  if (finding.workflows.length >= 2) {
    return `repeated ${finding.ruleId} findings surfaced across multiple workflows; apply one consistent fix pattern where appropriate.`;
  }

  if (finding.jobs.length >= 2) {
    return `repeated ${finding.ruleId} findings in ${finding.workflow}; apply one consistent fix pattern where appropriate.`;
  }

  if (finding.locations.length >= 2) {
    return `repeated ${finding.ruleId} findings across ${finding.locations.length} locations; apply one consistent fix pattern where appropriate.`;
  }

  return finding.messages[0] ?? "";
}

function renderNoFindingsSummary(report: ReportData, options?: RenderOptions): string[] {
  return [
    "No actionable findings in the current scan mode.",
    `Repo: ${report.targetPath}`,
    `Workflows scanned: ${report.workflowCount}`,
    `Scan time: ${report.scannedAt}`,
    "Next step: no workflow changes are suggested from this scan.",
    options?.colors
      ? `If you want advisory suggestions too, rerun with ${withColor(ansi.code, "--mode exploratory")}.`
      : "If you want advisory suggestions too, rerun with --mode exploratory.",
    ...compatibilityNote(report),
  ];
}

function compatibilityNote(report: ReportData): string[] {
  const count = report.compatibilityFindings?.length ?? 0;
  return count
    ? [
        `Recognized ${count} compatibility-test target(s), excluded from upgrade warnings. Use --findings-only or --format json for details.`,
      ]
    : [];
}

function renderFindingText(finding: Diagnostic, index?: number, options?: RenderOptions): string {
  const prefix = typeof index === "number" ? `${index + 1}. ` : "- ";
  const scopeNote = finding.scope === "repository" ? " [repository-wide source/tooling]" : "";
  const ruleId = maybeColor(ansi.highlight, finding.ruleId, options ?? {});

  return [
    `${prefix}${ruleId} (${renderSourceLocation(finding, options)})${scopeNote}`,
    `   ${highlightMessage(finding.message, options ?? {})}`,
    `   ${maybeColor(ansi.dim, "Why it matters:", options ?? {})} ${highlightMessage(finding.why, options ?? {})}`,
    `   ${maybeColor(ansi.dim, "Suggested action:", options ?? {})} ${highlightMessage(finding.suggestion, options ?? {})}`,
    `   ${maybeColor(ansi.dim, "Measurement hint:", options ?? {})} ${highlightMessage(finding.measurementHint, options ?? {})}`,
    `   ${maybeColor(ansi.dim, "Rule docs:", options ?? {})} ${renderDocsLink(finding.docsPath, options)}`,
  ].join("\n");
}

function renderText(report: ReportData, options: RenderOptions = {}): string {
  if (report.topAggregatedFindings.length === 0) {
    return renderNoFindingsSummary(report, options).join("\n");
  }

  const lines: string[] = [];

  const header = maybeColor(ansi.bold, "ci-perf-lint", options);
  lines.push(header);
  lines.push(`Repository: ${report.targetPath}`);
  lines.push(`Workflows scanned: ${report.workflowCount}`);
  lines.push("");
  lines.push(maybeColor(ansi.bold, "Top findings:", options));
  report.topAggregatedFindings.forEach((finding, index) => {
    const prefix = `${index + 1}. `;
    const ruleId = maybeColor(ansi.highlight, finding.ruleId, options);
    const scopeNote = finding.scope === "repository" ? " [repository-wide source/tooling]" : "";
    const renderedLocation =
      finding.locations.length === 1
        ? (finding.locations[0] ?? "")
        : `${finding.locations[0] ?? ""} +${finding.locations.length - 1} more`;
    const context = highlightMessage(renderAggregatedContext(finding), options);
    lines.push(
      [
        `${prefix}${ruleId} (${hyperlinkLocationText(renderedLocation, options)})${scopeNote}`,
        `   ${context}`,
        `   ${maybeColor(ansi.dim, "Suggested action:", options)} ${highlightMessage(finding.suggestion, options)}`,
        `   ${maybeColor(ansi.dim, "Measurement hint:", options)} ${highlightMessage(finding.measurementHint, options)}`,
        `   ${maybeColor(ansi.dim, "Rule docs:", options)} ${renderDocsLink(finding.docsPath, options)}`,
      ].join("\n"),
    );
    if (affectedPackageCount(finding) >= 2) {
      lines.push(
        `   ${maybeColor(ansi.dim, "Affected locations:", options)} ${renderBacktickedListWithRemainder(finding.locations, affectedLocationLimit(options), options)}`,
      );
      lines.push(`   ${maybeColor(ansi.dim, packageDetailsHint, options)}`);
    }
  });
  const availabilityNote = renderTopAvailabilityNote(report, options);
  if (availabilityNote) {
    lines.push("");
    lines.push(maybeColor(ansi.dim, availabilityNote, options));
  }

  if (report.remediationChecks.length > 0) {
    lines.push("");
    lines.push(maybeColor(ansi.bold, "Remediation stability checks:", options));
    for (const check of report.remediationChecks) {
      lines.push(`   ${check.sourceRuleId} → ${check.impliedRuleId}: ${check.reason}`);
    }
  }

  const abstentionLines = renderAbstentionSummary(report, options);
  if (abstentionLines.length > 0) {
    lines.push("");
    lines.push(...abstentionLines);
  }
  lines.push(...compatibilityNote(report));

  return lines.join("\n");
}

function findingsOnlyList(report: ReportData, options: RenderOptions): Diagnostic[] {
  const findings = [...report.findings, ...(report.compatibilityFindings ?? [])];
  return options.topCountExplicit && typeof options.topCount === "number"
    ? findings.slice(0, options.topCount)
    : findings;
}

function renderFindingsOnlyText(report: ReportData, options?: RenderOptions): string {
  const findings = findingsOnlyList(report, options ?? {});
  if (findings.length === 0) {
    return "No findings in the current scan mode.";
  }

  return findings.map((finding, index) => renderFindingText(finding, index, options)).join("\n");
}

function renderMarkdown(report: ReportData, options: RenderOptions = {}): string {
  if (report.topAggregatedFindings.length === 0) {
    const lines = ["# ci-perf-lint", ""];
    for (const line of renderNoFindingsSummary(report, options)) {
      lines.push(`- ${line}`);
    }
    return lines.join("\n");
  }

  const lines: string[] = [];

  lines.push("# ci-perf-lint");
  lines.push("");
  lines.push(`- Repository: \`${report.targetPath}\``);
  lines.push(`- Workflows scanned: ${report.workflowCount}`);
  lines.push(`- Scan time: ${report.scannedAt}`);
  lines.push("");
  lines.push("## What To Fix First");
  lines.push("");

  report.fixFirst.forEach((item, index) => lines.push(`${index + 1}. ${item}`));
  const availabilityNote = renderTopAvailabilityNote(report, options);
  if (availabilityNote) {
    lines.push("");
    lines.push(`_${availabilityNote}_`);
  }

  lines.push("");
  lines.push("## Top Findings");
  lines.push("");

  report.topAggregatedFindings.forEach((finding) => {
    lines.push(`### ${finding.ruleId}`);
    lines.push("");
    if (finding.scope !== "repository") {
      lines.push(`- Workflow: \`${finding.workflow}\``);
    }
    lines.push(`- Location: \`${finding.locations[0]}\``);
    if (finding.scope === "repository") {
      lines.push("- Scope: `repository-wide source/tooling`");
    }
    if (finding.scope === "repository" && finding.locations.length >= 2) {
      lines.push(
        `- Affected locations: ${renderBacktickedListWithRemainder(finding.locations, affectedLocationLimit(options))}`,
      );
    }
    if (finding.workflows.length >= 2) {
      lines.push(
        `- Affected workflows: ${finding.workflows.map((workflow) => `\`${workflow}\``).join(", ")}`,
      );
      lines.push(
        `- Affected locations: ${renderBacktickedListWithRemainder(finding.locations, affectedLocationLimit(options))}`,
      );
    }
    if (finding.jobs.length >= 1) {
      lines.push(`- Affected jobs: ${finding.jobs.map((job) => `"${job}"`).join(", ")}`);
    }
    if (
      finding.locations.length >= 2 &&
      finding.scope !== "repository" &&
      finding.workflows.length < 2
    ) {
      lines.push(
        `- Affected locations: ${renderBacktickedListWithRemainder(finding.locations, affectedLocationLimit(options))}`,
      );
    }
    lines.push(`- Rule docs: \`${renderDocsLink(finding.docsPath)}\``);
    lines.push(`- Context: ${renderAggregatedContext(finding)}`);
    lines.push(`- Suggested action: ${finding.suggestion}`);
    lines.push(`- Measurement hint: ${finding.measurementHint}`);
    if (affectedPackageCount(finding) >= 2) {
      lines.push(`- ${packageDetailsHint}`);
    }
    lines.push("");
  });

  if (report.remediationChecks.length > 0) {
    lines.push("## Remediation Stability");
    lines.push("");
    lines.push(
      "Fixing some findings may surface new issues. Review the following implied checks after remediation:",
    );
    lines.push("");
    for (const check of report.remediationChecks) {
      lines.push(`- \`${check.sourceRuleId}\` → \`${check.impliedRuleId}\`: ${check.reason}`);
    }
    lines.push("");
  }

  lines.push("## AI Handoff");
  lines.push("");
  if (report.aiHandoff.length === 0) {
    lines.push("- No findings.");
  } else {
    report.aiHandoff.forEach((item) => lines.push(`- ${item}`));
  }
  lines.push(...compatibilityNote(report));

  return lines.join("\n");
}

function renderFindingsOnlyMarkdown(report: ReportData, options: RenderOptions): string {
  const findings = findingsOnlyList(report, options);
  const lines = ["# Findings", ""];

  if (findings.length === 0) {
    lines.push("- No findings in the current scan mode.");
    return lines.join("\n");
  }

  findings.forEach((finding) => {
    lines.push(`## ${finding.ruleId}`);
    lines.push("");
    if (finding.scope !== "repository") {
      lines.push(`- Workflow: \`${finding.workflow}\``);
    }
    lines.push(
      `- Location: \`${finding.location.path}:${finding.location.line}:${finding.location.column}\``,
    );
    lines.push(`- Severity: \`${finding.severity}\``);
    lines.push(`- Confidence: \`${finding.confidence}\``);
    if (finding.scope === "repository") {
      lines.push("- Scope: `repository-wide source/tooling`");
    }
    lines.push(`- Rule docs: \`${renderDocsLink(finding.docsPath)}\``);
    lines.push(`- Message: ${finding.message}`);
    lines.push(`- Why it matters: ${finding.why}`);
    lines.push(`- Suggested action: ${finding.suggestion}`);
    lines.push(`- Measurement hint: ${finding.measurementHint}`);
    lines.push("");
  });

  return lines.join("\n");
}

function renderHandoff(report: ReportData, options: RenderOptions): string {
  if (report.findings.length === 0) {
    return renderNoFindingsSummary(report, options).join("\n");
  }

  const lines: string[] = [];
  const topCount = options.topCount ?? report.topAggregatedFindings.length;
  const mode = options.mode ?? "strict";

  lines.push(
    maybeColor(ansi.bold, "Update this repository using the performance findings below.", options),
  );
  lines.push("");
  lines.push(
    maybeColor(
      ansi.dim,
      `Repo: ${report.targetPath} | Workflows: ${report.workflowCount} | Scan: ${report.scannedAt}`,
      options,
    ),
  );
  lines.push(
    `Scope of this handoff: top ${topCount} findings from ${mode} mode, sorted by score with deterministic tie-breakers, not the full finding list. Use --top <n> to change this.`,
  );
  const availabilityNote = renderTopAvailabilityNote(report, options);
  if (availabilityNote) {
    lines.push(maybeColor(ansi.dim, availabilityNote, options));
  }
  lines.push(...compatibilityNote(report));
  lines.push("");
  lines.push(maybeColor(ansi.bold, "Before editing:", options));

  if (report.aiHandoff.length === 0) {
    lines.push("- No findings.");
  } else {
    report.aiHandoff.forEach((item) =>
      lines.push(`${maybeColor(ansi.dim, "-", options)} ${highlightAiHandoff(item, options)}`),
    );
  }

  lines.push("");
  lines.push(maybeColor(ansi.bold, "Address these findings first:", options));

  if (report.topAggregatedFindings.length === 0) {
    lines.push("- No findings.");
  } else {
    report.topAggregatedFindings.forEach((finding, index) => {
      const renderedLocations =
        finding.locations.length === 1
          ? (finding.locations[0] ?? "")
          : `${finding.locations[0] ?? ""} +${finding.locations.length - 1} more`;
      const ruleId = maybeColor(ansi.highlight, finding.ruleId, options);
      const num = maybeColor(ansi.warning, `${index + 1}.`, options);
      lines.push(
        `${num} ${ruleId} (${hyperlinkLocationText(renderedLocations, options)}, ${renderDocsLink(finding.docsPath, options)})`,
      );
      if (finding.scope === "repository") {
        lines.push(`   ${maybeColor(ansi.dim, "Scope:", options)} repository-wide source/tooling.`);
      }
      if (finding.scope === "repository" && finding.locations.length >= 2) {
        lines.push(
          `   ${maybeColor(ansi.dim, "Affected locations:", options)} ${renderBacktickedListWithRemainder(finding.locations, affectedLocationLimit(options), options)}`,
        );
        lines.push(
          `   ${maybeColor(ansi.dim, "Context:", options)} ${highlightMessage(renderAggregatedContext(finding), options)}`,
        );
      } else if (finding.workflows.length >= 2 && finding.jobs.length >= 1) {
        lines.push(
          `   ${maybeColor(ansi.dim, "Affected workflows:", options)} ${finding.workflows.map((wf) => `\`${maybeColor(ansi.dim, wf, options)}\``).join(", ")}`,
        );
        lines.push(
          `   ${maybeColor(ansi.dim, "Affected locations:", options)} ${renderBacktickedListWithRemainder(finding.locations, affectedLocationLimit(options), options)}`,
        );
        lines.push(
          `   ${maybeColor(ansi.dim, "Affected jobs:", options)} ${finding.jobs.map((job) => `"${job}"`).join(", ")}`,
        );
        lines.push(
          `   ${maybeColor(ansi.dim, "Context:", options)} ${highlightMessage(renderAggregatedContext(finding), options)}`,
        );
      } else if (finding.workflows.length >= 2) {
        lines.push(
          `   ${maybeColor(ansi.dim, "Affected workflows:", options)} ${finding.workflows.map((wf) => `\`${maybeColor(ansi.dim, wf, options)}\``).join(", ")}`,
        );
        lines.push(
          `   ${maybeColor(ansi.dim, "Context:", options)} ${highlightMessage(renderAggregatedContext(finding), options)}`,
        );
      } else if (finding.jobs.length >= 2) {
        lines.push(
          `   ${maybeColor(ansi.dim, "Affected jobs:", options)} ${finding.jobs.map((job) => `"${job}"`).join(", ")}`,
        );
        lines.push(
          `   ${maybeColor(ansi.dim, "Context:", options)} ${highlightMessage(renderAggregatedContext(finding), options)}`,
        );
      } else if (finding.scope !== "repository" && finding.locations.length >= 2) {
        lines.push(
          `   ${maybeColor(ansi.dim, "Affected locations:", options)} ${renderBacktickedListWithRemainder(finding.locations, affectedLocationLimit(options), options)}`,
        );
        lines.push(
          `   ${maybeColor(ansi.dim, "Context:", options)} ${highlightMessage(renderAggregatedContext(finding), options)}`,
        );
      } else {
        lines.push(
          `   ${maybeColor(ansi.dim, "Context:", options)} ${highlightMessage(renderAggregatedContext(finding), options)}`,
        );
      }
      lines.push(
        `   ${maybeColor(ansi.dim, "Why it matters:", options)} ${highlightMessage(finding.why, options)}`,
      );
      lines.push(
        `   ${maybeColor(ansi.dim, "Suggested action:", options)} ${highlightMessage(finding.suggestion, options)}`,
      );
      lines.push(
        `   ${maybeColor(ansi.dim, "Verify:", options)} ${highlightMessage(finding.measurementHint, options)}`,
      );
      if (affectedPackageCount(finding) >= 2) {
        lines.push(`   ${maybeColor(ansi.dim, packageDetailsHint, options)}`);
      }
    });
  }

  lines.push("");
  lines.push(maybeColor(ansi.bold, "Constraints:", options));
  lines.push("- Keep unrelated jobs and release/deployment behavior unchanged.");
  lines.push(
    "- Prefer minimal edits. If repo intent is unclear, confirm from git history or prior discussion first.",
  );
  lines.push("");
  lines.push(
    maybeColor(
      ansi.dim,
      "After editing: report what changed, which findings were addressed, which were deferred with reasons, and how you verified each change. Compare before/after using the measurement hints plus MCP, CI observability links, or logs when available.",
      options,
    ),
  );

  return lines.join("\n");
}

function renderFindingsOnlyHandoff(report: ReportData, options: RenderOptions): string {
  const findings = findingsOnlyList(report, options);
  if (findings.length === 0) {
    return "No findings in the current scan mode.";
  }

  const mode = options.mode ?? "strict";
  const scopeLabel =
    options.topCountExplicit && typeof options.topCount === "number"
      ? `top ${options.topCount} findings from ${mode} mode`
      : `full finding list from ${mode} mode`;
  const lines = [`Findings: ${scopeLabel}.`, ""];
  findings.forEach((finding, index) => {
    const ruleId = maybeColor(ansi.highlight, finding.ruleId, options);
    lines.push(`${index + 1}. ${ruleId} at ${renderSourceLocation(finding, options)}`);
    if (finding.scope === "repository") {
      lines.push(`   ${maybeColor(ansi.dim, "Scope:", options)} repository-wide source/tooling.`);
    }
    lines.push(
      `   ${maybeColor(ansi.dim, "Message:", options)} ${highlightMessage(finding.message, options)}`,
    );
    lines.push(
      `   ${maybeColor(ansi.dim, "Why:", options)} ${highlightMessage(finding.why, options)}`,
    );
    lines.push(
      `   ${maybeColor(ansi.dim, "Suggested action:", options)} ${highlightMessage(finding.suggestion, options)}`,
    );
    lines.push(
      `   ${maybeColor(ansi.dim, "Measurement hint:", options)} ${highlightMessage(finding.measurementHint, options)}`,
    );
    lines.push(
      `   ${maybeColor(ansi.dim, "Rule docs:", options)} ${renderDocsLink(finding.docsPath, options)}`,
    );
  });

  return lines.join("\n");
}

function stripDiagnosticSource(diagnostic: Diagnostic): Diagnostic {
  // Edits are an internal fix representation; keep the JSON report stable.
  const { source: _source, edits: _edits, ...rest } = diagnostic;
  return rest;
}

function stripWorkflowSummarySources(summary: WorkflowSummary): WorkflowSummary {
  return {
    ...summary,
    findings: summary.findings.map(stripDiagnosticSource),
  };
}

function sanitizeReportForJson(report: ReportData): ReportData {
  return {
    ...report,
    topFindings: report.topFindings.map(stripDiagnosticSource),
    findings: report.findings.map(stripDiagnosticSource),
    ...(report.compatibilityFindings
      ? {
          compatibilityFindings: report.compatibilityFindings.map(stripDiagnosticSource),
        }
      : {}),
    workflows: report.workflows.map(stripWorkflowSummarySources),
  };
}

export function renderReport(
  report: ReportData,
  format: OutputFormat,
  options: RenderOptions = {},
): string {
  if (format === "sarif") {
    return renderSarif(findingsOnlyList(report, options));
  }

  if (format === "github") {
    return renderGithubAnnotations(findingsOnlyList(report, options));
  }

  if (format === "gitlab") {
    return renderGitlabCodeQuality(findingsOnlyList(report, options));
  }

  if (format === "markdown" || format === "json") {
    const plainOptions: RenderOptions = {
      findingsOnly: options.findingsOnly,
      topCount: options.topCount,
      topCountExplicit: options.topCountExplicit,
      mode: options.mode,
      showAllLocations: options.showAllLocations,
    };
    if (options.findingsOnly) {
      switch (format) {
        case "json":
          return JSON.stringify(
            findingsOnlyList(report, options).map(stripDiagnosticSource),
            null,
            2,
          );
        case "markdown":
        default:
          return renderFindingsOnlyMarkdown(report, options);
      }
    }
    switch (format) {
      case "json":
        return JSON.stringify(sanitizeReportForJson(report), null, 2);
      case "markdown":
      default:
        return renderMarkdown(report, plainOptions);
    }
  }

  if (options.findingsOnly) {
    switch (format) {
      case "handoff":
        return renderFindingsOnlyHandoff(report, options);
      case "text":
      default:
        return renderFindingsOnlyText(report, options);
    }
  }

  switch (format) {
    case "handoff":
      return renderHandoff(report, options);
    case "text":
    default:
      return renderText(report, options);
  }
}

function renderAbstentionSummary(report: ReportData, options: RenderOptions): string[] {
  const abstentions = report.measureCompleteness?.abstentions;
  if (!abstentions || abstentions.length === 0) {
    return [];
  }

  const lines: string[] = [];
  const unknownCount = abstentions.filter((a) => a.epistemicStatus === "unknown").length;
  const knownAbsentCount = abstentions.filter((a) => a.epistemicStatus === "known-absent").length;

  lines.push(maybeColor(ansi.bold, "Analysis coverage:", options));

  if (unknownCount > 0) {
    const opaqueCount = abstentions.filter((a) => a.reason === "opaque-body").length;
    const dynamicCount = abstentions.filter((a) => a.reason === "dynamic-value").length;
    const externalCount = abstentions.filter((a) => a.reason === "external-dependency").length;
    const crossBoundaryCount = abstentions.filter((a) => a.reason === "cross-boundary").length;

    const hints: string[] = [];
    if (opaqueCount > 0) {
      hints.push(`${opaqueCount} opaque scripts`);
    }
    if (dynamicCount > 0) {
      hints.push(`${dynamicCount} dynamic values`);
    }
    if (externalCount > 0) {
      hints.push(`${externalCount} external dependencies`);
    }
    if (crossBoundaryCount > 0) {
      hints.push(`${crossBoundaryCount} cross-boundary references`);
    }

    lines.push(
      `   ${maybeColor(ansi.warning, `${unknownCount} unknown`, options)} — could not fully analyze: ${hints.join(", ")}.`,
    );
  }

  if (knownAbsentCount > 0) {
    const byReason = new Map<string, number>();
    for (const a of abstentions) {
      if (a.epistemicStatus === "known-absent") {
        byReason.set(a.reason, (byReason.get(a.reason) ?? 0) + 1);
      }
    }
    const details = [...byReason.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([reason, count]) => `${count} ${reason.replace("-", " ")}`)
      .join(", ");
    lines.push(
      `   ${maybeColor(ansi.dim, `${knownAbsentCount} skipped (intentionally)`, options)} — ${details}.`,
    );
  }

  lines.push("");
  return lines;
}
