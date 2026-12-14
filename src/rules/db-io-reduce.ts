import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { WorkflowDocument, WorkflowJob } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { stepDisplayName } from "./shared/any-step.ts";
import { dockerRunCommands } from "./shared/docker-image-runs.ts";
import { jobIsStaticallyDisabled, stepIsStaticallyDisabled } from "./shared/workflow-jobs.ts";
import {
  DB_INFO,
  defaultDataDir,
  detectDbType,
  runHasTmpfs,
  serviceIsOptimized,
  textHasFlushConfig,
} from "./shared/db-io-decision.ts";
import {
  SERVER_NAMES,
  configAdvice,
  dockerConfigAdvice,
  handoffConfigNote,
  handoffServiceNote,
  mongodbTmpfsAdvice,
  postgresTmpfsAdvice,
} from "./shared/db-io-advice.ts";
import {
  composeFileGroups,
  composeHasDbHint,
  composeServiceIsOptimized,
  composeTmpfsAdvice,
  inspectComposeServices,
  parseComposeInvocations,
  startedComposeServices,
  type ComposeServiceState,
} from "./shared/db-io-compose.ts";

const ruleMeta = {
  id: "db-io-reduce",
  severity: "warning",
  confidence: "high",
  docsPath: "docs/rules/db-io-reduce.md",
} satisfies RuleMeta;

function checkServiceContainers(workflow: WorkflowDocument, meta: RuleMeta, job: WorkflowJob) {
  const services = job.raw.services;
  if (!services || typeof services !== "object" || Array.isArray(services)) {
    return [];
  }

  const findings: Diagnostic[] = [];

  for (const [serviceName, config] of Object.entries(services)) {
    if (!config || typeof config !== "object") {
      continue;
    }
    const service = config as Record<string, unknown>;

    const image = typeof service.image === "string" ? service.image : undefined;
    if (!image) {
      continue;
    }

    const dbType = detectDbType(image);
    if (!dbType) {
      continue;
    }

    const options = typeof service.options === "string" ? service.options : "";
    const env = service.env as Record<string, unknown> | undefined;
    if (serviceIsOptimized(dbType, options, env)) {
      continue;
    }

    const info = DB_INFO[dbType];
    const tmpfs =
      dbType === "postgres"
        ? postgresTmpfsAdvice(image, env)
        : dbType === "mongodb"
          ? mongodbTmpfsAdvice("", image)
          : `--tmpfs ${defaultDataDir(dbType, image)}`;
    findings.push(
      buildDiagnostic(workflow, meta, job.idNode ?? job.node, {
        message: `Job "${job.id}" uses ${info.name} service container "${serviceName}" without disk I/O optimization`,
        why: `${info.name} containers in CI write to disk by default. On GitHub Actions hosted runners this causes unnecessary I/O overhead that can slow down test suites.`,
        suggestion: `For disposable test data only, add ${tmpfs} to services.${serviceName}.options. ${configAdvice(dbType)} Verify memory limits and preserve durability tests.`,
        measurementHint: `Compare test duration before and after adding tmpfs or DB config to the "${serviceName}" service in ${workflow.relativePath}.`,
        aiHandoff: `In ${workflow.relativePath}, job "${job.id}", verify the "${serviceName}" service contains only disposable test data. Check image version, data directory overrides and memory limits before adding ${tmpfs}. ${handoffConfigNote(dbType)} ${handoffServiceNote(dbType)} Preserve durability tests.`,
        score: 65,
      }),
    );
  }

  return findings;
}

function checkDockerRunSteps(workflow: WorkflowDocument, meta: RuleMeta, job: WorkflowJob) {
  const findings: Diagnostic[] = [];

  for (const step of job.steps) {
    if (stepIsStaticallyDisabled(step)) {
      continue;
    }
    const run = dockerRunCommands(step.run ?? "").find((command) => {
      const type = detectDbType(command.image);
      if (!type) {
        return false;
      }
      const serverNames = SERVER_NAMES[type];
      const entrypoint = command.options.get("--entrypoint");
      if (entrypoint !== undefined && !serverNames.includes(entrypoint.split("/").at(-1) ?? "")) {
        return false;
      }
      // An image used to run a client or an opaque script does not prove a DB server starts.
      const first = command.arguments[0];
      if (first && !first.startsWith("-") && ![...serverNames, ">", "<"].includes(first)) {
        return false;
      }
      if (runHasTmpfs(command.options)) {
        return false;
      }
      const redirect = command.arguments.findIndex((arg) => arg === ">" || arg === "<");
      const serverArgs = command.arguments.slice(0, redirect < 0 ? undefined : redirect).join(" ");
      return !textHasFlushConfig(type, serverArgs);
    });
    if (!run) {
      continue;
    }
    const dbType = detectDbType(run.image)!;

    const info = DB_INFO[dbType];
    const redirect = run.arguments.findIndex((arg) => arg === ">" || arg === "<");
    const serverArgs = run.arguments.slice(0, redirect < 0 ? undefined : redirect).join(" ");
    const tmpfs =
      dbType === "postgres"
        ? postgresTmpfsAdvice(run.image)
        : dbType === "mongodb"
          ? mongodbTmpfsAdvice(serverArgs, run.image)
          : `--tmpfs ${defaultDataDir(dbType, run.image)}`;
    findings.push(
      buildDiagnostic(workflow, meta, step.runNode ?? step.node, {
        message: `Job "${job.id}" starts ${info.name} via \`docker run\` without disk I/O optimization`,
        why: `${info.name} containers in CI write to disk by default. On GitHub Actions hosted runners this causes unnecessary I/O overhead that can slow down test suites.`,
        suggestion: `For disposable test data only, add ${tmpfs} to the docker run options. ${dockerConfigAdvice(dbType)} Check memory limits and preserve durability tests.`,
        measurementHint: `Compare test duration before and after adding tmpfs or DB config to the docker run step in ${workflow.relativePath}.`,
        aiHandoff: `In ${workflow.relativePath}, job "${job.id}", review the step "${stepDisplayName(step)}". For disposable data only, verify the image version, PGDATA or other data directory overrides and memory limits before adding ${tmpfs}. ${handoffConfigNote(dbType)} Preserve durability tests.`,
        score: 60,
      }),
    );
  }

  return findings;
}

async function checkDockerComposeSteps(
  workflow: WorkflowDocument,
  meta: RuleMeta,
  job: WorkflowJob,
  context: RuleContext,
) {
  const findings: Diagnostic[] = [];

  for (const step of job.steps) {
    if (stepIsStaticallyDisabled(step)) {
      continue;
    }
    const emitted = new Set<string>();
    for (const invocation of parseComposeInvocations(step)) {
      if (invocation.args.some((arg) => arg === "--tmpfs" || arg.startsWith("--tmpfs="))) {
        continue;
      }

      const groups = composeFileGroups(workflow, job, step, invocation);
      let services: Map<string, ComposeServiceState> | undefined;
      for (const group of groups ?? []) {
        services = await inspectComposeServices(group, context);
        if (services) {
          break;
        }
      }
      const profileActive = invocation.args.some(
        (arg) => arg === "--profile" || arg.startsWith("--profile="),
      );
      const inspected = services
        ? [...services.entries()].flatMap(([name, state]) => {
            const dbType = state.image ? detectDbType(state.image) : undefined;
            return dbType ? [{ name, state, dbType }] : [];
          })
        : [];
      const started = services ? startedComposeServices(invocation, services) : new Set<string>();
      const startedDb = inspected.filter(({ name }) => started.has(name));
      // An unresolved database service could still be unoptimised; keep the hint.
      const unknownDb = inspected.some(
        ({ name, state }) =>
          started.has(name) && state.unresolved && (profileActive || !state.profiles),
      );

      if (services && startedDb.length > 0 && !unknownDb) {
        for (const { name, state, dbType } of startedDb) {
          if (!profileActive && state.profiles) {
            continue;
          }
          if (composeServiceIsOptimized(dbType, state)) {
            continue;
          }
          const key = `${state.file}\u0000${name}`;
          if (emitted.has(key)) {
            continue;
          }
          emitted.add(key);
          const info = DB_INFO[dbType];
          const advice = composeTmpfsAdvice(dbType, state.image!, state.command);
          findings.push(
            buildDiagnostic(workflow, meta, step.runNode ?? step.node, {
              severity: "warning",
              confidence: "medium",
              message: `Job "${job.id}" starts ${info.name} service "${name}" via \`docker compose\` without disk I/O optimization`,
              why: `${info.name} containers in CI write to disk by default. ${state.file} does not configure tmpfs or database I/O settings for the "${name}" service.`,
              suggestion: `For disposable test data only, add ${advice} to the "${name}" service in ${state.file}. ${configAdvice(dbType)} Verify memory limits and preserve durability tests.`,
              measurementHint: `Compare test duration before and after adding tmpfs or DB config to the "${name}" service in ${state.file}.`,
              aiHandoff: `In ${workflow.relativePath}, job "${job.id}", the step "${stepDisplayName(step)}" runs \`docker compose\` with ${state.file}. Verify the "${name}" service contains only disposable test data, then add ${advice}. ${handoffConfigNote(dbType)} Preserve durability tests.`,
              score: 45,
            }),
          );
        }
        continue;
      }

      // Only uninspectable files, unresolved database services, or variable
      // images fall back to the text hint.
      const variableImage = services
        ? [...started].some((name) => services.get(name)?.unresolvedImage === true)
        : false;
      if (services && !variableImage && !unknownDb) {
        continue;
      }

      if (!composeHasDbHint(step, invocation)) {
        continue;
      }
      if (emitted.has("hint")) {
        continue;
      }
      emitted.add("hint");

      findings.push(
        buildDiagnostic(workflow, meta, step.runNode ?? step.node, {
          severity: "warning",
          confidence: "medium",
          message: `Job "${job.id}" starts services via \`docker compose\` (step mentions MySQL/PostgreSQL/MongoDB) without visible disk I/O optimization`,
          why: "Database containers in CI write to disk by default. Compose files should configure tmpfs or database-specific I/O settings for MySQL, PostgreSQL, or MongoDB services.",
          suggestion:
            "Verify your docker compose file adds tmpfs mounts or DB config flags (innodb_flush_log_at_trx_commit for MySQL, fsync=off for PostgreSQL, tmpfs for MongoDB) to database service definitions.",
          measurementHint:
            "Review the compose file referenced in the step and compare test duration before/after adding disk I/O optimization.",
          aiHandoff: `In ${workflow.relativePath}, job "${job.id}", the step "${stepDisplayName(step)}" runs \`docker compose\` with MySQL/PostgreSQL/MongoDB hints. Check the compose file and add \`--tmpfs\` or appropriate DB config flags to database services.`,
          score: 40,
        }),
      );
    }
  }

  return findings;
}

export const dbIoReduceRule = {
  meta: ruleMeta,
  async check(workflow: WorkflowDocument, context: RuleContext) {
    const findings: Diagnostic[] = [];

    for (const job of workflow.jobs) {
      if (job.usesReusableWorkflow || jobIsStaticallyDisabled(job)) {
        continue;
      }
      findings.push(
        ...checkServiceContainers(workflow, ruleMeta, job),
        ...checkDockerRunSteps(workflow, ruleMeta, job),
        ...(await checkDockerComposeSteps(workflow, ruleMeta, job, context)),
      );
    }

    return findings;
  },
};
