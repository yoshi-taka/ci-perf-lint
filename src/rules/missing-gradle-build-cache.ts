import type { RuleContext } from "../rule-engine.ts";
import type { RuleMeta } from "../types.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import {
  collectGradleCommands,
  findGradleBuildRoot,
  gradleBuildCacheConfiguredAt,
} from "./shared/gradle-commands.ts";
import { shellExecutionTexts } from "./shared/shell-execution-text.ts";
import { collectCommandEntries, type CIDocument } from "./shared/any-step.ts";
import { collectCircleCiGradleOrbInvocations } from "../circleci-gradle-evidence.ts";
import { jobRunsOnAvreaRunner } from "./shared/avrea.ts";

const meta = {
  id: "missing-gradle-build-cache",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/missing-gradle-build-cache.md",
  scope: "all",
} satisfies RuleMeta;

/** Build roots invoked by this command; each root has its own settings and properties. */
function gradleLifecycleDirectories(
  text: string,
  workingDirectory: string | undefined,
): (string | undefined)[] {
  return shellExecutionTexts(text).flatMap((source) =>
    collectGradleCommands(source, {}, workingDirectory)
      .filter(
        (command) =>
          command.lifecycle &&
          command.tasks.some((task) => /^(?:build|test|assemble|check)(?:[A-Z]\w*)?$/.test(task)),
      )
      .map((command) => command.directory),
  );
}

async function hasGradleBuildFile(context: RuleContext): Promise<boolean> {
  const scanContext = context.scanContext;
  if (!scanContext) {
    return true;
  }
  const candidates = ["settings.gradle", "settings.gradle.kts", "build.gradle", "build.gradle.kts"];
  const matches = await Promise.all(
    candidates.map((fileName) => scanContext.pathExists(scanContext.resolve(fileName))),
  );
  return matches.some(Boolean);
}

export const missingGradleBuildCacheRule = {
  meta,
  async check(doc: CIDocument, context: RuleContext) {
    if (!context.repository.frameworks.usesGradle) {
      return [];
    }

    const scanContext = context.scanContext;
    const rootHasCache = async (directory: string | undefined): Promise<boolean> => {
      if (!scanContext) {
        return context.repository.frameworks.gradleBuildCacheConfigured;
      }
      const root = await findGradleBuildRoot(scanContext, directory);
      if (root === undefined) {
        return context.repository.frameworks.gradleBuildCacheConfigured;
      }
      return gradleBuildCacheConfiguredAt(scanContext, root);
    };

    const jobs = new Map<string, Parameters<typeof buildDiagnostic>[2]>();
    for (const entry of collectCommandEntries(doc)) {
      if (jobs.has(entry.jobName)) {
        continue;
      }
      const directories = gradleLifecycleDirectories(entry.text, entry.workingDirectory);
      if (directories.length === 0) {
        continue;
      }
      for (const directory of directories) {
        if (!(await rootHasCache(directory))) {
          jobs.set(entry.jobName, entry.node);
          break;
        }
      }
    }

    if (jobs.size > 0) {
      return [...jobs].map(([jobName, node]) => {
        const job =
          doc.kind === "github-actions"
            ? doc.jobs.find((candidate) => candidate.id === jobName)
            : undefined;
        const onAvrea = job ? jobRunsOnAvreaRunner(job) : false;
        return buildDiagnostic(doc, meta, node, {
          message: onAvrea
            ? `Job "${jobName}" runs Gradle tasks on an Avrea runner; Avrea preconfigures a Gradle build cache.`
            : `Job "${jobName}" runs Gradle tasks without visible build cache configuration in the repository.`,
          why: onAvrea
            ? "Avrea injects Gradle HttpBuildCache configuration for supported builds, but repository settings control cache access and Linux job containers may need explicit setup. The workflow cannot resolve that setting or actual cache hits."
            : "Gradle build cache can reuse task outputs across builds, but no visible `buildCache` configuration was found in `settings.gradle`/`settings.gradle.kts`, and `org.gradle.caching=true` was not found in `gradle.properties`.",
          suggestion: onAvrea
            ? "Check Avrea's cache settings and the job log for Gradle build-cache hits before adding repository-level build cache configuration. For Linux job containers, verify the cache setup explicitly."
            : "If this repository repeats the same Gradle tasks in CI, configure Gradle build cache in the repository and keep it only if total job time improves.",
          measurementHint:
            "Compare Gradle task duration, reported build-cache hits, and total job time before and after enabling Gradle build cache.",
          aiHandoff: onAvrea
            ? `Review ${doc.relativePath} job "${jobName}". Check Avrea's cache settings and same-job logs for Gradle build-cache hits before changing repository build cache configuration. Preserve container-specific setup and other cache providers.`
            : `Review ${doc.relativePath} job "${jobName}" together with the repository's Gradle settings. If this CI path repeats the same Gradle tasks, test repository-level build cache configuration and keep it only when total time improves.`,
          score: onAvrea ? 32 : 51,
          ...(onAvrea ? { severity: "suggestion" as const } : {}),
        });
      });
    }

    if (
      doc.kind !== "circleci" ||
      !(await hasGradleBuildFile(context)) ||
      context.repository.frameworks.gradleBuildCacheConfigured
    ) {
      return [];
    }

    const inferred = new Map<
      string,
      { jobs: string[]; node: Parameters<typeof buildDiagnostic>[2] }
    >();
    for (const invocation of collectCircleCiGradleOrbInvocations(doc)) {
      const group = inferred.get(invocation.reference) ?? {
        jobs: [],
        node: invocation.node,
      };
      group.jobs.push(invocation.jobName);
      inferred.set(invocation.reference, group);
    }

    return [...inferred].map(([reference, group]) => {
      const jobLabel =
        group.jobs.length === 1
          ? `Job "${group.jobs[0]}" uses`
          : `Jobs "${group.jobs[0]}" and ${group.jobs.length - 1} more use`;
      return buildDiagnostic(doc, meta, group.node, {
        message: `${jobLabel} CircleCI Gradle orb ${reference} without visible build cache configuration in the repository.`,
        why: "Gradle build cache can reuse task outputs across builds, but no visible `buildCache` configuration was found in `settings.gradle`/`settings.gradle.kts`, and `org.gradle.caching=true` was not found in `gradle.properties`. The orb may already pass `--build-cache` or write `~/.gradle/gradle.properties`; confirm its implementation before changing repository settings.",
        suggestion:
          "Check the orb source or documentation first. If the orb does not enable build cache, configure Gradle build cache in the repository and keep it only if total job time improves.",
        measurementHint:
          "Compare Gradle task duration, reported build-cache hits, and total job time before and after enabling Gradle build cache.",
        aiHandoff: `Review ${doc.relativePath} jobs (${group.jobs.join(", ")}) and the CircleCI Gradle orb ${reference}. The orb may already set \`--build-cache\` or write \`~/.gradle/gradle.properties\`; verify that before adding repository-level build cache configuration.`,
        score: 51,
      });
    });
  },
};
