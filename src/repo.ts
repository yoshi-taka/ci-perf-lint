import path from "node:path";
import { readTextFile } from "./read-text-file.ts";
import { buildAiHandoff } from "./ai-handoff.ts";
import { parsePipeline } from "./buildkite-workflow.ts";
import { parseGitlabCi } from "./gitlab-ci-workflow.ts";
import { prepareGitlabIncludeDocuments } from "./gitlab-ci-include-context.ts";
import { prepareDiscoveredCircleciConfig } from "./circleci-config-discovery.ts";
import { parseCircleCi } from "./circleci-workflow.ts";
import { expandCircleCiCommands } from "./circleci-command-expansion.ts";
import { expandCompositeActionSteps } from "./composite-actions.ts";
import { buildReusableWorkflowGraph, type ReusableWorkflowGraph } from "./reusable-workflows.ts";
import { toastifySource } from "./toastify.ts";
import {
  collectWorkflowInputs,
  discoverWorkspaceRepositories,
  resolveWorkflowTarget,
} from "./fs.ts";
import { aggregateFindingsWithMembers } from "./reporters.ts";
import { RepositoryScanContext, LruMap } from "./repository-scan-context.ts";
import type {
  AnalysisWarning,
  AuditMode,
  Diagnostic,
  EpistemicStatus,
  MeasureCompleteness,
  MeasureCompletenessTracker,
  ReportData,
  RuleAbstention,
  WorkflowSummary,
} from "./types.ts";
import { parseWorkflow, type WorkflowDocument } from "./workflow.ts";
import type { AnyWorkflowDocument, CiKind } from "./ci-types.ts";
import type { DiagnosticSource } from "./diagnostic-source.ts";
import { collectRepositorySignals } from "./repository-signals/collect.ts";
import { collectJobSummaries } from "./repository-similar-workflows-job-summaries.ts";
import type { JobSummary } from "./repository-similar-workflows-job-summaries.ts";
import type { RepositorySignals } from "./repository-signals/types.ts";
import { evaluateRules, evaluateRulesCoarseToFine } from "./rule-engine.ts";
import { buildWorkflowSemantics } from "./rules/shared/workflow-semantics.ts";
import type { WorkflowSemantics } from "./rules/shared/workflow-semantics.ts";
import { buildRepositoryPrecedentIndex } from "./rules/shared/repository-precedent-index.ts";
import { buildRepositoryPredicateIndex } from "./rules/shared/repository-predicate-index.ts";
import { buildRepositoryFileIndex } from "./rules/shared/repository-file-index.ts";
import { buildRepositoryCorpusIndex } from "./rules/shared/repository-corpus-index.ts";
import {
  collectRepositoryDiagnostics,
  repositoryDiagnosticCollectors,
} from "./repository-diagnostics/index.ts";
import { buildPropagationClusters } from "./repository-diagnostics/repository-propagation.ts";
import { buildRepositoryFeatureIndex } from "./repository-diagnostics/repository-feature-index.ts";
import { aggregateSharedDiagnostics } from "./repository-diagnostics/shared-diagnostics.ts";
import {
  buildInferenceGraph,
  computeImpliedChecks,
  registerAllRuleMetaForRemediation,
} from "./rules/shared/remediation-checks.ts";
import {
  computeScheduling,
  buildImplicationObservability,
  validateImplications,
} from "./rule-engine/implication.ts";
import { RULE_REGISTRY } from "./rule-engine/rule-id.ts";
import { getDiagnosticTransformMetadata } from "./rules/shared/diagnostic-transform.ts";
import { allRules } from "./rules/index.ts";
import { PhaseTimer } from "./repo-timer.ts";
import { stderrWarn } from "./stderr-warn.ts";
import {
  composePipeline,
  repositoryScopeFixMap,
  modeFilter,
  actionsPriorityListOp,
  findingSorter,
} from "./refiner-pipeline.ts";
import { applySeverityPromotion } from "./severity-promotion.ts";
import { findingIncludedInScope } from "./repo-finding-utils.ts";

type ParsedWorkflowDocument = AnyWorkflowDocument;

const HUGE_REPO_FILE_THRESHOLD = 80_000;

const parsedWorkflowCache = new LruMap<
  string,
  {
    source: string;
    parsedWorkflow: Promise<ParsedWorkflowDocument>;
  }
>(256);

interface AnalyzeOptions {
  cwd: string;
  targetPath: string;
  topCount: number;
  mode?: AuditMode;
  workflowOnly?: boolean;
  repositoryOnly?: boolean;
  repositoryVisibility?: "private" | "public";
  /** Test seam for GitHub telemetry; production callers leave this unset. */
  innerLoopActivity?: {
    env?: NodeJS.ProcessEnv;
    request?: typeof fetch;
    now?: number;
  };
}

interface ScannedRepo {
  readonly parsedWorkflows: readonly ParsedWorkflowDocument[];
  readonly githubWorkflows: readonly WorkflowDocument[];
  readonly reusableWorkflowGraph: ReusableWorkflowGraph;
  readonly jobSummaries: JobSummary[];
  readonly signals: RepositorySignals;
  readonly scanContext: RepositoryScanContext;
  readonly repoRoot: string;
  readonly analysisWarnings: AnalysisWarning[];
  readonly workflowOnly: boolean;
  readonly repositoryOnly: boolean;
  readonly repositoryVisibility?: "private" | "public";
  readonly innerLoopActivity?: {
    env?: NodeJS.ProcessEnv;
    request?: typeof fetch;
    now?: number;
  };
  readonly timer: PhaseTimer;
  readonly mode: AuditMode;
  readonly topCount: number;
  readonly inputPath: string;
  readonly measureCompleteness: MeasureCompletenessTracker;
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values)];
}

function uniqueWarnings(warnings: AnalysisWarning[]): AnalysisWarning[] {
  const seen = new Set<string>();
  const deduped: AnalysisWarning[] = [];

  for (const warning of warnings) {
    const key = `${warning.kind}\n${warning.source}\n${warning.message}`;
    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    deduped.push(warning);
  }

  return deduped;
}

async function parseWorkflowFile(
  workflowPath: string,
  repoRoot: string,
  kind: CiKind,
  circleciJobName?: string,
): Promise<ParsedWorkflowDocument> {
  const source = await readTextFile(workflowPath);
  const cacheKey = `${repoRoot}\0${kind}\0${workflowPath}\0${circleciJobName ?? ""}`;
  const cached = parsedWorkflowCache.get(cacheKey);
  if (cached?.source === source) {
    return cached.parsedWorkflow;
  }

  // eslint-disable-next-line typescript-eslint/require-await
  const parsedWorkflow = (async () => {
    switch (kind) {
      case "buildkite":
        return parsePipeline(workflowPath, repoRoot, source);
      case "gitlab-ci":
        return parseGitlabCi(workflowPath, repoRoot, source);
      case "circleci":
        return parseCircleCi(workflowPath, repoRoot, source, circleciJobName);
      default:
        return parseWorkflow(workflowPath, repoRoot, source);
    }
  })();

  // TOAST: compress source after parsing, decompress lazily on first access
  const wrapped = parsedWorkflow
    .then((doc) => {
      toastifySource(doc, source);
      return doc;
    })
    .catch((error) => {
      const current = parsedWorkflowCache.get(cacheKey);
      if (current?.parsedWorkflow === wrapped) {
        parsedWorkflowCache.delete(cacheKey);
      }
      throw error;
    });

  parsedWorkflowCache.set(cacheKey, { source, parsedWorkflow: wrapped });
  return wrapped;
}

async function scanRepo(options: AnalyzeOptions): Promise<ScannedRepo> {
  const timer = new PhaseTimer("analyzeRepository");
  const mode: AuditMode = options.mode ?? "strict";
  let workflowOnly = options.workflowOnly ?? false;
  const repositoryOnly = options.repositoryOnly ?? false;
  const inputPath = path.resolve(options.cwd, options.targetPath);
  const target = await resolveWorkflowTarget(inputPath);
  timer.mark("resolve-target");
  const analysisWarnings: AnalysisWarning[] = [];
  const scanContext = new RepositoryScanContext(target.repoRoot, []);
  scanContext.warmup();
  if (!repositoryOnly && !workflowOnly) {
    const fileCount = await scanContext.estimatedFileCount();
    if (fileCount !== null && fileCount > HUGE_REPO_FILE_THRESHOLD) {
      workflowOnly = true;
      stderrWarn(
        `[repo] Large repository detected (~${(fileCount / 1000).toFixed(0)}k files). Falling back to workflow-only analysis. Use --repository-only to force repository-wide diagnostics.\n`,
      );
    }
  }

  const workflowInputs = await collectWorkflowInputs(target, analysisWarnings);
  const allWorkflowFiles = workflowInputs.map((input) => input.path);
  timer.mark("list-workflows");

  const measureCompleteness: MeasureCompletenessTracker = {
    totalWorkflows: allWorkflowFiles.length,
    evaluatedWorkflowPaths: new Set<string>(),
    skippedRepositoryDiagnostics: false,
    skippedGates: new Set<string>(),
    maxFindingsHitRules: new Set<string>(),
    parserFailures: new Set<string>(),
    workflowOnlyRules: new Set<string>(),
    abstentions: [],
    abstain(
      abstention: Omit<RuleAbstention, "epistemicStatus">,
      status: EpistemicStatus = "unknown",
    ): void {
      this.abstentions.push({ ...abstention, epistemicStatus: status });
    },
  };

  const parsedWorkflowResults: PromiseSettledResult<ParsedWorkflowDocument>[] = new Array(
    allWorkflowFiles.length,
  );
  const CONCURRENCY = 32;
  for (let i = 0; i < allWorkflowFiles.length; i += CONCURRENCY) {
    const end = Math.min(i + CONCURRENCY, allWorkflowFiles.length);
    const results = await Promise.allSettled(
      workflowInputs
        .slice(i, end)
        .map((input) =>
          parseWorkflowFile(input.path, target.repoRoot, input.kind, input.circleciJobName),
        ),
    );
    for (let j = 0; j < results.length; j++) {
      parsedWorkflowResults[i + j] = results[j]!;
    }
  }
  timer.mark("parse-workflows");

  const parsedWorkflows: ParsedWorkflowDocument[] = [];
  const discoveredCircleciPaths = new Set(
    workflowInputs.filter((input) => input.circleciDiscovered).map((input) => input.path),
  );
  for (const [index, result] of parsedWorkflowResults.entries()) {
    if (result.status === "fulfilled") {
      parsedWorkflows.push(result.value);
    } else {
      const detail = result.reason instanceof Error ? result.reason.message : String(result.reason);
      analysisWarnings.push({
        kind: "parser-error",
        source: allWorkflowFiles[index] ?? "unknown",
        message: `Failed to parse workflow: ${detail}`,
      });
      measureCompleteness.parserFailures.add(allWorkflowFiles[index] ?? "unknown");
    }
  }

  const expandedWorkflows = parsedWorkflows.map((doc) => {
    if (doc.kind !== "circleci") {
      return doc;
    }
    const expanded = expandCircleCiCommands(doc, analysisWarnings);
    return discoveredCircleciPaths.has(doc.path)
      ? prepareDiscoveredCircleciConfig(expanded, analysisWarnings)
      : expanded;
  });
  const preparedWorkflows = prepareGitlabIncludeDocuments(expandedWorkflows, analysisWarnings);
  const compositeExpandedWorkflows = await expandCompositeActionSteps(
    preparedWorkflows,
    target.repoRoot,
  );
  const githubWorkflows = compositeExpandedWorkflows.filter(
    (w): w is WorkflowDocument => w.kind === "github-actions",
  );
  const reusableWorkflowGraph = buildReusableWorkflowGraph(githubWorkflows);

  const jobSummaries = collectJobSummaries(githubWorkflows);
  const repositoryAnalysis = await collectRepositorySignals(
    target.repoRoot,
    githubWorkflows,
    jobSummaries,
    scanContext,
    { additionalDocuments: preparedWorkflows, workflowOnly },
  );
  timer.mark("collect-repository-signals");
  analysisWarnings.push(...repositoryAnalysis.warnings);

  return {
    parsedWorkflows: compositeExpandedWorkflows,
    githubWorkflows,
    reusableWorkflowGraph,
    jobSummaries,
    signals: repositoryAnalysis.signals,
    repositoryVisibility: options.repositoryVisibility,
    innerLoopActivity: options.innerLoopActivity,
    scanContext,
    repoRoot: target.repoRoot,
    analysisWarnings,
    workflowOnly,
    repositoryOnly,
    timer,
    mode,
    topCount: options.topCount,
    inputPath,
    measureCompleteness,
  };
}

async function lintRepo(scanned: ScannedRepo): Promise<ReportData> {
  const {
    parsedWorkflows,
    githubWorkflows,
    signals,
    scanContext,
    repoRoot,
    analysisWarnings,
    workflowOnly,
    repositoryOnly,
    measureCompleteness,
    timer,
    mode,
    topCount,
    inputPath,
  } = scanned;
  if (!workflowOnly) {
    // Explicitly finish discovery before copying its dedicated warning snapshot.
    // Do not forward unrelated warnings from background/prewarm work.
    await scanContext.workspacePackageJsonPaths();
    analysisWarnings.push(...scanContext.workspaceDiscoveryWarnings);
  }
  const ruleFindingCounts = new Map<string, number>();
  const repositoryScopeWorkflowRuleIds = new Set([
    "prefer-oxlint-over-eslint",
    "prefer-lefthook-for-complex-git-hooks",
  ]);

  const wfList = [...parsedWorkflows];

  const precedentIndex = buildRepositoryPrecedentIndex(githubWorkflows);
  const predicateIndex = buildRepositoryPredicateIndex(githubWorkflows);
  const featureIndex = buildRepositoryFeatureIndex(githubWorkflows, parsedWorkflows);
  const corpusIndex = buildRepositoryCorpusIndex(githubWorkflows);
  const fileIndex = buildRepositoryFileIndex(scanContext);
  const ruleContext = {
    repository: signals,
    scanContext,
    precedentIndex,
    fileIndex,
    measureCompleteness,
    allWorkflows: githubWorkflows,
    reusableWorkflowGraph: scanned.reusableWorkflowGraph,
    abstain(
      abstention: Omit<RuleAbstention, "epistemicStatus">,
      status: EpistemicStatus = "unknown",
    ): void {
      measureCompleteness.abstentions.push({ ...abstention, epistemicStatus: status });
    },
  };

  const semanticsByWorkflow = new Map<AnyWorkflowDocument, WorkflowSemantics>();
  for (const workflow of wfList) {
    if (workflow.kind === "github-actions") {
      semanticsByWorkflow.set(workflow, buildWorkflowSemantics(workflow));
    }
  }

  const [wfFindings, repoDiagnostics] = await Promise.all([
    Promise.all(
      wfList.map((workflow) =>
        evaluateRules(
          workflow,
          {
            ...ruleContext,
            workflowSemantics: semanticsByWorkflow.get(workflow),
          },
          analysisWarnings,
          ruleFindingCounts,
          repositoryOnly
            ? (rule) => repositoryScopeWorkflowRuleIds.has(rule.meta.id)
            : (rule) => !rule.meta.precheck,
        ).then((findings) =>
          findings.filter((finding) =>
            findingIncludedInScope(finding, workflowOnly, repositoryOnly),
          ),
        ),
      ),
    )
      .then((results) => results.flat())
      .then((workflowFindings) =>
        repositoryOnly
          ? workflowFindings
          : evaluateRulesCoarseToFine(
              wfList,
              {
                ...ruleContext,
                workflowSemantics: semanticsByWorkflow,
              },
              analysisWarnings,
              ruleFindingCounts,
              (rule) => !!rule.meta.precheck,
            )
              .then((findings) =>
                findings.filter((finding) =>
                  findingIncludedInScope(finding, workflowOnly, repositoryOnly),
                ),
              )
              .then((precheckedFindings) => [...workflowFindings, ...precheckedFindings]),
      ),
    workflowOnly
      ? (() => {
          analysisWarnings.push({
            kind: "workflow-only",
            source: "collectRepositoryDiagnostics",
            message: "Repository diagnostics were skipped because workflowOnly=true.",
          });
          measureCompleteness.skippedRepositoryDiagnostics = true;
          for (const collector of repositoryDiagnosticCollectors) {
            measureCompleteness.workflowOnlyRules.add(collector.id);
          }
          return [] as Diagnostic[];
        })()
      : collectRepositoryDiagnostics({
          repositoryVisibility: scanned.repositoryVisibility,
          innerLoopActivity: scanned.innerLoopActivity,
          repoRoot,
          repository: ruleContext.repository,
          workflows: githubWorkflows as WorkflowDocument[],
          documents: parsedWorkflows,
          workflowSemantics: semanticsByWorkflow as ReadonlyMap<
            WorkflowDocument,
            WorkflowSemantics
          >,
          warnings: analysisWarnings,
          scanContext,
          fileIndex,
          predicateIndex,
          featureIndex,
          corpusIndex,
          measureCompleteness,
        }).then((diags) =>
          diags.filter((finding) => findingIncludedInScope(finding, workflowOnly, repositoryOnly)),
        ),
  ]);

  const evaluatedFindings = [...wfFindings, ...repoDiagnostics];
  const compatibilityFindings = evaluatedFindings
    .filter((finding) => finding.compatibilityTest !== undefined)
    .sort((left, right) => findingSorter().compare(left, right));
  const allFindings = evaluatedFindings.filter(
    (finding) => finding.compatibilityTest === undefined,
  );
  timer.mark("evaluate-rules-and-diagnostics");

  registerAllRuleMetaForRemediation(allRules);
  const remediationChecks = computeImpliedChecks(allFindings);
  timer.mark("compute-remediation-checks");

  const propagationClusters = await buildPropagationClusters(
    allFindings,
    [...githubWorkflows],
    repoRoot,
  );
  timer.mark("build-propagation-clusters");

  const enableSharedDiagnostics = process.env.CI_PERF_LINT_SHARED_DIAGNOSTICS === "1";
  let sharedResult: {
    shared: {
      kind: "shared";
      ruleId: string;
      sourceRuleId: string;
      memberWorkflows: string[];
      confidence: "low" | "medium" | "high";
      representativeWorkflow: string;
      representativeLocation: { path: string; line: number; column: number };
      representativeMessage: string;
      severity: "error" | "warning" | "suggestion";
      score: number;
      why: string;
      suggestion: string;
      measurementHint: string;
      docsPath: string;
    }[];
    unique: typeof allFindings;
  };
  if (enableSharedDiagnostics) {
    sharedResult = aggregateSharedDiagnostics(allFindings, propagationClusters);
  } else {
    sharedResult = { shared: [], unique: allFindings };
  }
  timer.mark("aggregate-shared-diagnostics");

  scanContext.clearCaches();

  const findingsPromoted = applySeverityPromotion(allFindings, mode);
  const pipeline = composePipeline({
    maps: [repositoryScopeFixMap()],
    filters: [modeFilter(mode)],
    listOps: [actionsPriorityListOp()],
    sorter: findingSorter(),
  });
  let findings = pipeline.refine(findingsPromoted, { mode });

  const findingsByWorkflow = new Map<string, Diagnostic[]>();

  for (const finding of findings) {
    const workflowFindings = findingsByWorkflow.get(finding.workflow);
    if (workflowFindings) {
      workflowFindings.push(finding);
    } else {
      findingsByWorkflow.set(finding.workflow, [finding]);
    }
  }

  const workflows: WorkflowSummary[] = wfList.map((workflow) => ({
    path: workflow.relativePath,
    name: workflow.name,
    findings: findingsByWorkflow.get(workflow.relativePath) ?? [],
  }));

  const aggregatedFindings = aggregateFindingsWithMembers(findings);
  const topAggregatedFindings = aggregatedFindings.aggregatedFindings.slice(0, topCount);
  const topFindings = findings.slice(0, topCount);
  const fixFirst = uniqueStrings(topAggregatedFindings.map((finding) => finding.suggestion)).slice(
    0,
    topCount,
  );
  const aiHandoff = buildAiHandoff(topAggregatedFindings);
  timer.mark("aggregate-report");
  timer.flush();

  const debugFindings = findings.map((finding) => {
    const transformMetadata = getDiagnosticTransformMetadata(finding);
    return transformMetadata ? { ...finding, transformMetadata } : finding;
  });

  // Native source collectors share a context whose warning sink differs from
  // collector warnings. Copy only their completed audit telemetry, not unrelated
  // background/prewarm warnings whose arrival order is nondeterministic.
  const uniqueAnalysisWarnings = uniqueWarnings([
    ...analysisWarnings,
    ...scanContext.warnings.filter((warning) => warning.source === "source-audit"),
  ]);
  const measureCompletenessReport: MeasureCompleteness = {
    totalWorkflows: measureCompleteness.totalWorkflows,
    evaluatedWorkflows: measureCompleteness.evaluatedWorkflowPaths.size,
    skippedRepositoryDiagnostics: measureCompleteness.skippedRepositoryDiagnostics,
    skippedGates: [...measureCompleteness.skippedGates].sort(),
    maxFindingsHitRules: [...measureCompleteness.maxFindingsHitRules].sort(),
    parserFailures:
      measureCompleteness.parserFailures.size > 0
        ? [...measureCompleteness.parserFailures].sort()
        : undefined,
    workflowOnlyRules:
      measureCompleteness.workflowOnlyRules.size > 0
        ? [...measureCompleteness.workflowOnlyRules].sort()
        : undefined,
    abstentions:
      measureCompleteness.abstentions.length > 0 ? measureCompleteness.abstentions : undefined,
  };
  if (process.env.CI_PERF_LINT_DUMP_STATE === "1") {
    const inferenceGraph = buildInferenceGraph(allRules);
    const workflowDocKinds: Record<string, number> = {};
    for (const wf of wfList) {
      const kind: string = wf.kind;
      const key = kind;
      workflowDocKinds[key] = (workflowDocKinds[key] ?? 0) + 1;
    }
    const directEdgeCount = [...inferenceGraph.forwards.values()].reduce(
      (acc, ids) => acc + ids.length,
      0,
    );
    const transitiveEdgeCount = [...inferenceGraph.transitiveForwards.values()].reduce(
      (acc, ids) => acc + ids.size,
      0,
    );
    const indirectEdgeCount = transitiveEdgeCount - directEdgeCount;
    const closureDebug = [...inferenceGraph.transitiveForwards]
      .filter(([, ids]) => ids.size > 0)
      .map(([source, ids]) => ({
        source,
        directRules: inferenceGraph.forwards.get(source) ?? [],
        transitiveRules: [...ids],
      }));
    const cycles: { involved: string[] }[] = [];
    for (const [source, ids] of inferenceGraph.transitiveForwards) {
      if (ids.has(source)) {
        cycles.push({ involved: [source, ...ids].sort() });
      }
    }

    process.stderr.write(
      JSON.stringify({
        type: "repo-analysis-state",
        workflowOnly,
        repositoryOnly,
        warningCount: uniqueAnalysisWarnings.length,
        warnings: uniqueAnalysisWarnings,
        findingCount: findings.length,
        aggregatedFindingCount: aggregatedFindings.aggregatedFindings.length,
        findings: debugFindings,
        measureCompleteness: measureCompletenessReport,
        remediationGraph: {
          directEdgeCount,
          transitiveEdgeCount,
          indirectEdgeCount,
          cycleCount: cycles.length,
          cycles: cycles.length > 0 ? cycles : undefined,
          closure: closureDebug,
        },
        ruleScheduling: (() => {
          const fired = new Set<string>();
          for (const wf of wfList) {
            for (const d of findings) {
              if ("relativePath" in wf && d.location.path.includes(wf.relativePath)) {
                fired.add(d.ruleId);
              }
            }
          }
          const sched = computeScheduling(allRules, fired);
          return {
            orderedRanks: sched.orderedRanks,
            skipped: sched.skipped,
            observability: buildImplicationObservability(inferenceGraph, sched),
          };
        })(),
        normalizationMetadata: {
          totalWorkflows: wfList.length,
          workflowDocKinds,
          semanticExtraction: {
            enabled: true,
            commandTypes: ["install", "lint", "test", "build", "setup", "other"],
            adapterVersion: "v1",
          },
        },
        ruleRegistry: {
          registeredIds: Object.keys(RULE_REGISTRY),
          registeredCount: Object.keys(RULE_REGISTRY).length,
          allRulesCount: allRules.length,
          validation: (() => {
            const repoIds = repositoryDiagnosticCollectors.map((c) => c.id);
            return validateImplications(allRules, repoIds);
          })(),
        },
      }),
    );
    process.stderr.write("\n");
  }

  return {
    targetPath: inputPath,
    workflowCount: workflows.length,
    scannedAt: new Date().toISOString(),
    topFindings,
    topAggregatedFindings,
    findings,
    workflows,
    ...(compatibilityFindings.length ? { compatibilityFindings } : {}),
    fixFirst,
    aiHandoff,
    analysisWarnings: uniqueAnalysisWarnings,
    measureCompleteness: measureCompletenessReport,
    propagationClusters,
    sharedDiagnostics: enableSharedDiagnostics ? sharedResult.shared : undefined,
    remediationChecks,
  };
}

function prefixedPath(value: string, repoRoot: string, prefix: string): string {
  if (!value) {
    return value;
  }
  const relative = path.isAbsolute(value) ? path.relative(repoRoot, value) : value;
  const normalized = relative.replace(/\\/g, "/");
  return normalized ? `${prefix}/${normalized}` : prefix;
}

function prefixedSource(
  source: DiagnosticSource,
  repoRoot: string,
  prefix: string,
): DiagnosticSource {
  if (source.kind === "composite") {
    return {
      ...source,
      sources: source.sources.map((entry) => prefixedSource(entry, repoRoot, prefix)),
    };
  }
  return {
    ...source,
    workflowPath: prefixedPath(source.workflowPath, repoRoot, prefix),
    location: {
      ...source.location,
      path: prefixedPath(source.location.path, repoRoot, prefix),
    },
  };
}

function prefixWorkspaceDiagnostic(
  finding: Diagnostic,
  repoRoot: string,
  prefix: string,
): Diagnostic {
  return {
    ...finding,
    workflow: prefixedPath(finding.workflow, repoRoot, prefix),
    location: {
      ...finding.location,
      path: prefixedPath(finding.location.path, repoRoot, prefix),
    },
    source: finding.source ? prefixedSource(finding.source, repoRoot, prefix) : undefined,
    ...(finding.edits
      ? {
          edits: finding.edits.map((edit) => ({
            ...edit,
            path: prefixedPath(edit.path, repoRoot, prefix),
          })),
        }
      : {}),
    ...(finding.compatibilityTest
      ? {
          compatibilityTest: {
            ...finding.compatibilityTest,
            workflow: prefixedPath(finding.compatibilityTest.workflow, repoRoot, prefix),
          },
        }
      : {}),
  };
}

function mergeMeasureCompleteness(reports: readonly ReportData[]): MeasureCompleteness | undefined {
  const present = reports
    .map((report) => report.measureCompleteness)
    .filter((entry): entry is MeasureCompleteness => entry !== undefined);
  if (present.length === 0) {
    return undefined;
  }
  const abstentions = present.flatMap((entry) => entry.abstentions ?? []);
  return {
    totalWorkflows: present.reduce((total, entry) => total + entry.totalWorkflows, 0),
    evaluatedWorkflows: present.reduce((total, entry) => total + entry.evaluatedWorkflows, 0),
    skippedRepositoryDiagnostics: present.some((entry) => entry.skippedRepositoryDiagnostics),
    skippedGates: [...new Set(present.flatMap((entry) => entry.skippedGates))].sort(),
    maxFindingsHitRules: [...new Set(present.flatMap((entry) => entry.maxFindingsHitRules))].sort(),
    parserFailures: (() => {
      const values = [...new Set(present.flatMap((entry) => entry.parserFailures ?? []))].sort();
      return values.length > 0 ? values : undefined;
    })(),
    workflowOnlyRules: (() => {
      const values = [...new Set(present.flatMap((entry) => entry.workflowOnlyRules ?? []))].sort();
      return values.length > 0 ? values : undefined;
    })(),
    abstentions: abstentions.length > 0 ? abstentions : undefined,
  };
}

function mergeWorkspaceReports(
  parentRoot: string,
  entries: readonly { repoRoot: string; report: ReportData }[],
  failures: readonly { repoRoot: string; message: string }[],
  topCount: number,
): ReportData {
  const prefixedReports = entries.map(({ report, repoRoot }) => ({
    report,
    repoRoot,
    prefix: path.relative(parentRoot, repoRoot).replace(/\\/g, "/"),
  }));

  const compareFindings = (left: Diagnostic, right: Diagnostic) =>
    findingSorter().compare(left, right);
  const findings = prefixedReports
    .flatMap(({ report, repoRoot, prefix }) =>
      report.findings.map((finding) => prefixWorkspaceDiagnostic(finding, repoRoot, prefix)),
    )
    .sort(compareFindings);
  const compatibilityFindings = prefixedReports
    .flatMap(({ report, repoRoot, prefix }) =>
      (report.compatibilityFindings ?? []).map((finding) =>
        prefixWorkspaceDiagnostic(finding, repoRoot, prefix),
      ),
    )
    .sort(compareFindings);

  const workflows = prefixedReports.flatMap(({ report, repoRoot, prefix }) =>
    report.workflows.map((workflow) => ({
      ...workflow,
      path: prefixedPath(workflow.path, repoRoot, prefix),
      findings: workflow.findings.map((finding) =>
        prefixWorkspaceDiagnostic(finding, repoRoot, prefix),
      ),
    })),
  );

  const aggregatedFindings = aggregateFindingsWithMembers(findings).aggregatedFindings;
  const topAggregatedFindings = aggregatedFindings.slice(0, topCount);
  const propagationClusters = prefixedReports.flatMap(({ report, repoRoot, prefix }) =>
    report.propagationClusters.map((cluster) => ({
      ...cluster,
      sourceWorkflow: prefixedPath(cluster.sourceWorkflow, repoRoot, prefix),
      memberWorkflows: cluster.memberWorkflows.map((workflow) =>
        prefixedPath(workflow, repoRoot, prefix),
      ),
      similarityEdges: cluster.similarityEdges.map((edge) => ({
        ...edge,
        source: prefixedPath(edge.source, repoRoot, prefix),
        target: prefixedPath(edge.target, repoRoot, prefix),
      })),
    })),
  );
  const sharedDiagnostics = prefixedReports.flatMap(({ report, repoRoot, prefix }) =>
    (report.sharedDiagnostics ?? []).map((finding) => ({
      ...finding,
      memberWorkflows: finding.memberWorkflows.map((workflow) =>
        prefixedPath(workflow, repoRoot, prefix),
      ),
      representativeWorkflow: prefixedPath(finding.representativeWorkflow, repoRoot, prefix),
      representativeLocation: {
        ...finding.representativeLocation,
        path: prefixedPath(finding.representativeLocation.path, repoRoot, prefix),
      },
    })),
  );
  const remediationChecks = [
    ...new Map(
      prefixedReports
        .flatMap(({ report }) => report.remediationChecks)
        .map((check) => [`${check.sourceRuleId}\0${check.impliedRuleId}`, check] as const),
    ).values(),
  ];

  const analysisWarnings: AnalysisWarning[] = [
    {
      kind: "scan-warning",
      source: parentRoot,
      message: `Detected ${entries.length} nested repositories; analysed each repository separately.`,
    },
    ...prefixedReports.flatMap(({ report }) => report.analysisWarnings),
    ...failures.map(({ repoRoot, message }) => ({
      kind: "scan-warning" as const,
      source: repoRoot,
      message: `Repository analysis failed: ${message}`,
    })),
  ];

  return {
    targetPath: parentRoot,
    workflowCount: entries.reduce((total, { report }) => total + report.workflowCount, 0),
    scannedAt: new Date().toISOString(),
    topFindings: findings.slice(0, topCount),
    topAggregatedFindings,
    findings,
    workflows,
    ...(compatibilityFindings.length ? { compatibilityFindings } : {}),
    fixFirst: uniqueStrings(topAggregatedFindings.map((finding) => finding.suggestion)).slice(
      0,
      topCount,
    ),
    aiHandoff: buildAiHandoff(topAggregatedFindings),
    analysisWarnings,
    measureCompleteness: mergeMeasureCompleteness(entries.map(({ report }) => report)),
    propagationClusters,
    sharedDiagnostics: sharedDiagnostics.length > 0 ? sharedDiagnostics : undefined,
    remediationChecks,
  };
}

async function analyzeWorkspace(
  options: AnalyzeOptions,
  parentRoot: string,
  repositoryRoots: readonly string[],
): Promise<ReportData> {
  const reports: { repoRoot: string; report: ReportData }[] = [];
  const failures: { repoRoot: string; message: string }[] = [];
  for (let index = 0; index < repositoryRoots.length; index += 4) {
    const chunk = repositoryRoots.slice(index, index + 4);
    const results = await Promise.allSettled(
      chunk.map((repoRoot) =>
        analyzeRepository({ ...options, cwd: parentRoot, targetPath: repoRoot }),
      ),
    );
    for (const [offset, result] of results.entries()) {
      const repoRoot = chunk[offset]!;
      if (result.status === "fulfilled") {
        reports.push({ repoRoot, report: result.value });
      } else {
        failures.push({
          repoRoot,
          message: result.reason instanceof Error ? result.reason.message : String(result.reason),
        });
      }
    }
  }
  return mergeWorkspaceReports(parentRoot, reports, failures, options.topCount);
}

export async function analyzeRepository(options: AnalyzeOptions): Promise<ReportData> {
  const inputPath = path.resolve(options.cwd, options.targetPath);
  const workspaceRepositories = await discoverWorkspaceRepositories(inputPath);
  if (workspaceRepositories) {
    return analyzeWorkspace(options, inputPath, workspaceRepositories);
  }
  const scanned = await scanRepo(options);
  return lintRepo(scanned);
}
