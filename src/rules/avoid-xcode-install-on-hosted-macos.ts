import type { RuleContext } from "../rule-engine.ts";
import type { Diagnostic, RuleMeta } from "../types.ts";
import type { WorkflowDocument, WorkflowStep } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { jobRunsOnHostedMacos, jobUsesContainer } from "./shared/workflow-jobs.ts";
import { shellInvocations } from "./shared/shell-invocations.ts";
import { downloadCommandUrls } from "./shared/download-command-arguments.ts";

const meta = {
  id: "avoid-xcode-install-on-hosted-macos",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/avoid-xcode-install-on-hosted-macos.md",
} satisfies RuleMeta;

interface XcodeSetupCommand {
  readonly step: WorkflowStep;
  readonly command: string;
  /** Platform runtime downloaded by `xcodebuild -downloadPlatform`, when present. */
  readonly platform?: string;
}

function getXcodeInstallStep(steps: WorkflowStep[]): XcodeSetupCommand | undefined {
  for (const step of steps) {
    for (const [tool, action, ...args] of shellInvocations(step.run ?? "", false)) {
      if ([action, ...args].some((arg) => ["--help", "-h", "--version"].includes(arg ?? ""))) {
        continue;
      }
      if ((tool === "xcodes" || tool === "xcversion") && action === "install") {
        return { step, command: [tool, action, ...args].join(" ") };
      }
      if (tool === "mise" && action === "install" && args[0]?.startsWith("xcode@")) {
        return { step, command: [tool, action, ...args].join(" ") };
      }
      if (tool === "xcodebuild" && action === "-downloadPlatform") {
        const platform = args[0]?.startsWith("-") ? undefined : args[0];
        return { step, command: [tool, action, ...args].join(" "), platform };
      }
      if (
        tool === "xip" &&
        action === "--expand" &&
        /(?:^|\/)Xcode[^\s]*\.xip$/i.test(args[0] ?? "")
      ) {
        return { step, command: args[0]! };
      }
      const url = downloadCommandUrls([tool ?? "", action ?? "", ...args]).find((word) =>
        /^(?:https?|ftp):\/\/[^\s]*\/Xcode[^\s/?#]*\.xip(?:[?#].*)?$/i.test(word),
      );
      if (url) {
        return { step, command: url };
      }
    }
  }
  return undefined;
}

function getRequestedXcodeVersion(run: string): string | undefined {
  const versionPatterns = [
    /\b(?:xcodes|xcversion)\s+install\s+(?:--select\s+)?(?:--latest\s+)?(?:--experimental-unxip\s+)?(?:--no-superuser\s+)?(?:--path\s+\S+\s+)?(?:Xcode\s+)?v?(\d+(?:\.\d+){0,2}(?:\s*(?:beta|rc)\s*\d*)?)/i,
    /\bmise\s+install\s+xcode@v?(\d+(?:\.\d+){0,2}(?:[-_ ]?(?:beta|rc)\d*)?)/i,
    /\bXcode[_-](\d+(?:\.\d+){0,2}(?:[_-]?(?:beta|rc)\d*)?)[^ \n]*\.xip\b/i,
  ];

  for (const pattern of versionPatterns) {
    const match = run.match(pattern);
    if (match?.[1]) {
      return match[1].replace(/[_-]/g, " ").replace(/\s+/g, " ").trim();
    }
  }

  return undefined;
}

export const avoidXcodeInstallOnHostedMacosRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    const findings: Diagnostic[] = [];
    for (const job of workflow.jobs) {
      if (!jobRunsOnHostedMacos(job) || jobUsesContainer(job)) {
        continue;
      }

      const install = getXcodeInstallStep(job.steps);
      if (!install) {
        continue;
      }

      const { step: installStep, command, platform } = install;
      const requestedVersion = platform ? undefined : getRequestedXcodeVersion(command);
      const subject = platform
        ? `the ${platform} platform runtime`
        : requestedVersion
          ? `requested Xcode ${requestedVersion}`
          : "Xcode";

      findings.push(
        buildDiagnostic(workflow, meta, installStep.runNode ?? installStep.node, {
          message: `Job "${job.id}" installs or downloads ${subject} on a GitHub-hosted macOS runner.`,
          why: platform
            ? "Platform runtimes are large downloads. GitHub-hosted macOS runner images usually include the runtimes for their preinstalled Xcode versions, so downloading one during CI can add several minutes unless the requested runtime is missing."
            : "GitHub-hosted macOS runner images usually include multiple Xcode versions. Installing Xcode during CI can add very large setup time unless the requested version is not present on the selected runner image.",
          suggestion: platform
            ? "Check the runner image's Included Software list. If the platform runtime is already present, remove the download. If it is not, keep it only when the job needs that platform and the setup time is acceptable."
            : "Check the runner image's Included Software list. If the requested Xcode version is already present, replace the install with xcode-select or DEVELOPER_DIR. If it is not present, pin the runner label and keep the install only if the extra setup time is acceptable.",
          measurementHint: `Compare ${
            platform ? "platform download" : "Xcode setup"
          } time and total job duration before and after ${
            platform
              ? "removing the download"
              : "replacing the install with a preinstalled Xcode selection"
          }.`,
          aiHandoff: platform
            ? `Review ${workflow.relativePath} job "${job.id}", check whether the ${platform} platform runtime is already included on the selected macOS runner image, and remove the xcodebuild -downloadPlatform command when it is.`
            : `Review ${workflow.relativePath} job "${job.id}", check whether ${subject} is already included on the selected macOS runner image, and replace the install or download with xcode-select or DEVELOPER_DIR when possible.`,
          score: 58,
        }),
      );
    }
    return findings;
  },
};
