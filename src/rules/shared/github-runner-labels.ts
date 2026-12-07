import { isStandardHostedLabelList } from "./runs-on-facts.ts";

/** Labels added after the original standard set; keep larger runners out. */
const additionalStandardLabels = new Set([
  "ubuntu-slim",
  "windows-11-arm",
  "windows-11-vs2026-arm",
  "windows-2025-vs2026",
  "xcode-27",
]);

export function isStandardGitHubRunnerLabel(label: string): boolean {
  const lowered = label.toLowerCase();
  return additionalStandardLabels.has(lowered) || isStandardHostedLabelList([lowered]);
}

/** `macos-15-xlarge`, `ubuntu-24.04-8core`, `windows-2022-32-cores`, `ubuntu-22.04-4core-spin`, ... */
const largerRunnerPattern = /(?:^|-)(?:\d+-?cores?(?:-|$)|x{0,2}large$)/;

/**
 * Estimates whether a fully static label names a GitHub larger runner.
 * Custom larger-runner names are arbitrary, so a positive result is always an
 * estimate and never proof.
 */
export function isGitHubLargerRunnerLabel(label: string): boolean {
  const lowered = label.toLowerCase();
  if (lowered.includes("${{")) {
    return false;
  }
  if (isStandardGitHubRunnerLabel(lowered)) {
    return false;
  }
  return largerRunnerPattern.test(lowered);
}

/** Fixed text around expressions, used only to estimate a larger runner. */
export function fixedLabelText(label: string): string {
  return label.replace(/\$\{\{[^}]*\}\}/g, "x").toLowerCase();
}
