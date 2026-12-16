import path from "node:path";
import type { RuleContext } from "../../rule-engine.ts";
import {
  getNode,
  type WorkflowDocument,
  type WorkflowJob,
  type WorkflowStep,
} from "../../workflow.ts";
import { parseDocument } from "../../yaml/index.ts";
import {
  defaultDataDir,
  mongodbDataPath,
  postgresTmpfsPath,
  resolveDataDir,
  textHasFlushConfig,
  tmpfsCoversDataDir,
  type DbType,
} from "./db-io-decision.ts";
import { shellInvocations } from "./shell-invocations.ts";
import { shellCommandSegments } from "./command-patterns.ts";

interface ComposeInvocation {
  args: string[];
  files: string[];
  command: "up" | "start" | "run";
  requested: string[];
  profiles: string[];
  noDeps: boolean;
  /** Directory relative to the step working directory, from earlier `cd`s. */
  workingDirectory: string;
}

export interface ComposeServiceState {
  image?: string;
  file: string;
  tmpfsPaths: string[];
  command: string;
  profiles: Set<string>;
  env?: Record<string, unknown>;
  dependsOn: string[];
  unresolved: boolean;
  unresolvedImage: boolean;
}

const DEFAULT_COMPOSE_FILES = [
  "compose.yml",
  "compose.yaml",
  "docker-compose.yml",
  "docker-compose.yaml",
] as const;
const MAX_COMPOSE_FILES = 8;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const COMPOSE_VALUE_FLAGS = new Set([
  "--exit-code-from",
  "--attach",
  "--no-attach",
  "--scale",
  "--pull",
  "--wait-timeout",
  "--timeout",
  "-e",
  "--env",
  "-l",
  "--label",
  "-p",
  "--publish",
  "-v",
  "--volume",
  "-w",
  "--workdir",
  "-u",
  "--user",
  "--name",
  "--entrypoint",
  "--tmpfs",
  "--mount",
  "--platform",
  "--memory",
  "-m",
  "--cap-add",
  "--cap-drop",
  "--device",
  "--dns",
  "--expose",
  "--hostname",
  "--network",
]);

function parseComposeArgs(args: string[]): Omit<ComposeInvocation, "workingDirectory"> | undefined {
  const files: string[] = [];
  const profiles: string[] = [];
  let index = 0;
  while (args[index]?.startsWith("-")) {
    const arg = args[index++]!;
    if (arg === "-f" || arg === "--file") {
      const value = args[index++];
      if (value === undefined) {
        return undefined;
      }
      files.push(value);
      continue;
    }
    if (arg.startsWith("--file=")) {
      files.push(arg.slice("--file=".length));
      continue;
    }
    if (arg === "--profile") {
      const value = args[index++];
      if (value !== undefined) {
        profiles.push(value);
      }
      continue;
    }
    if (arg.startsWith("--profile=")) {
      profiles.push(arg.slice("--profile=".length));
      continue;
    }
    if (["-p", "--project-name", "--project-directory", "--env-file"].includes(arg)) {
      index++;
      continue;
    }
    if (
      arg !== "--compatibility" &&
      !/^--(?:project-name|project-directory|env-file|profile)=/.test(arg)
    ) {
      return undefined;
    }
  }
  if (!["up", "start", "run"].includes(args[index] ?? "")) {
    return undefined;
  }
  const command = args[index] as ComposeInvocation["command"];
  const rest = args.slice(index + 1);
  const requested: string[] = [];
  for (let position = 0; position < rest.length; position++) {
    const arg = rest[position]!;
    if (COMPOSE_VALUE_FLAGS.has(arg)) {
      position++;
      continue;
    }
    if (!arg.startsWith("-")) {
      requested.push(arg);
    }
  }
  return {
    args,
    files,
    command,
    requested,
    profiles,
    noDeps: args.includes("--no-deps"),
  };
}

export function parseComposeInvocations(step: WorkflowStep): ComposeInvocation[] {
  const invocations: ComposeInvocation[] = [];
  let workingDirectory = "";
  // Walk command segments in order so a `cd` only applies after its position.
  for (const segment of shellCommandSegments(step.run ?? "")) {
    for (const words of shellInvocations(segment, false)) {
      const [tool, action, ...args] = words;
      if ((tool === "cd" || tool === "pushd") && action && !action.startsWith("-")) {
        workingDirectory = path.posix.normalize(path.posix.join(workingDirectory, action));
        continue;
      }
      if (tool !== "docker" || action !== "compose") {
        continue;
      }
      const invocation = parseComposeArgs(args);
      if (invocation) {
        invocations.push({ ...invocation, workingDirectory });
      }
    }
  }
  return invocations;
}

export function composeHasDbHint(step: WorkflowStep, invocation: ComposeInvocation): boolean {
  return /\b(mysql|postgres|mongo|mongodb)\b(?!-)/i.test(
    `${invocation.args.join(" ")} ${step.name ?? ""}`,
  );
}

function composeFilesFromEnv(value: unknown): string[] {
  if (typeof value === "string") {
    return value
      .split(/[:\s]+/)
      .map((item) => item.trim())
      .filter(Boolean);
  }
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string" && item.trim() !== "");
  }
  return [];
}

function stepWorkingDirectory(job: WorkflowJob, step: WorkflowStep): string {
  if (step.workingDirectory) {
    return step.workingDirectory;
  }
  const defaults = job.raw.defaults;
  if (isRecord(defaults) && isRecord(defaults.run)) {
    const directory = defaults.run["working-directory"];
    if (typeof directory === "string") {
      return directory;
    }
  }
  return "";
}

function composeBaseDirectories(
  job: WorkflowJob,
  step: WorkflowStep,
  invocation: ComposeInvocation,
): string[] {
  const base = stepWorkingDirectory(job, step);
  return invocation.workingDirectory
    ? [path.posix.normalize(path.posix.join(base, invocation.workingDirectory))]
    : [base];
}

function composeProfilesFromValue(value: unknown): string[] {
  if (typeof value === "string") {
    return value
      .split(",")
      .map((profile) => profile.trim())
      .filter(Boolean);
  }
  if (Array.isArray(value)) {
    return value.flatMap((profile) =>
      typeof profile === "string"
        ? profile
            .split(",")
            .map((item) => item.trim())
            .filter(Boolean)
        : [],
    );
  }
  return [];
}

/** COMPOSE_PROFILES from the most specific scope that defines it. */
export function composeProfilesForStep(
  workflow: WorkflowDocument,
  job: WorkflowJob,
  step: WorkflowStep,
): string[] {
  const stepEnv = getNode(step.node, "env")?.toJSON();
  for (const env of [stepEnv, job.raw.env, workflow.parsed?.env]) {
    if (isRecord(env) && Object.hasOwn(env, "COMPOSE_PROFILES")) {
      return composeProfilesFromValue(env.COMPOSE_PROFILES);
    }
  }
  return [];
}

export function composeFileGroups(
  workflow: WorkflowDocument,
  job: WorkflowJob,
  step: WorkflowStep,
  invocation: ComposeInvocation,
): string[][] | undefined {
  const stepEnv = getNode(step.node, "env")?.toJSON();
  const envFiles = [
    composeFilesFromEnv(isRecord(stepEnv) ? stepEnv.COMPOSE_FILE : undefined),
    composeFilesFromEnv(isRecord(job.raw.env) ? job.raw.env.COMPOSE_FILE : undefined),
    composeFilesFromEnv(
      isRecord(workflow.parsed?.env) ? workflow.parsed.env.COMPOSE_FILE : undefined,
    ),
  ].find((files) => files.length > 0);
  // Compose takes COMPOSE_FILE from the most specific scope, not a merge of
  // step, job and workflow values.
  const configured = invocation.files.length > 0 ? invocation.files : (envFiles ?? []);
  const names = configured.length > 0 ? configured : [...DEFAULT_COMPOSE_FILES];
  // Absolute paths are outside the repository scan context; fall back to the hint.
  if (names.some((name) => path.isAbsolute(name))) {
    return undefined;
  }
  const groups = composeBaseDirectories(job, step, invocation).map((base) => {
    const resolved = [
      ...new Set(names.map((name) => path.posix.normalize(path.posix.join(base, name)))),
    ];
    // Paths that escape the repository are outside the scan context.
    return resolved
      .filter((name) => name !== ".." && !name.startsWith("../"))
      .slice(0, MAX_COMPOSE_FILES);
  });
  return groups.filter((group) => group.length > 0);
}

async function readComposeFile(
  relativePath: string,
  context: RuleContext,
): Promise<string | undefined> {
  const scan = context.scanContext;
  if (scan) {
    const fullPath = scan.resolve(relativePath);
    if (!(await scan.pathExists(fullPath))) {
      return undefined;
    }
    return scan.readTextFileOrWarn(fullPath);
  }
  const index = context.fileIndex;
  if (!index || !(await index.fileExists(relativePath))) {
    return undefined;
  }
  return index.readTextFile(relativePath);
}

function normalizeComposeEnvironment(value: unknown): Record<string, unknown> | undefined {
  if (isRecord(value)) {
    return value;
  }
  if (!Array.isArray(value)) {
    return undefined;
  }
  const environment: Record<string, unknown> = {};
  for (const item of value) {
    if (typeof item !== "string") {
      continue;
    }
    const equal = item.indexOf("=");
    if (equal > 0) {
      environment[item.slice(0, equal)] = item.slice(equal + 1);
    }
  }
  return environment;
}

export async function inspectComposeServices(
  files: string[],
  context: RuleContext,
): Promise<Map<string, ComposeServiceState> | undefined> {
  const services = new Map<string, ComposeServiceState>();
  let readable = 0;

  for (const file of files) {
    const text = await readComposeFile(file, context);
    if (text === undefined) {
      continue;
    }
    readable++;
    const document = parseDocument(text);
    if (document.errors.length > 0) {
      return undefined;
    }
    const value = document.toJS();
    if (!isRecord(value)) {
      return undefined;
    }
    // `include` pulls in services we cannot see from this file.
    if (value.include !== undefined) {
      return undefined;
    }
    if (!isRecord(value.services)) {
      continue;
    }

    for (const [name, definition] of Object.entries(value.services)) {
      if (!isRecord(definition)) {
        continue;
      }
      const state = services.get(name) ?? {
        file,
        tmpfsPaths: [],
        command: "",
        profiles: new Set<string>(),
        dependsOn: [],
        unresolved: false,
        unresolvedImage: false,
      };
      state.file = file;
      if (typeof definition.image === "string") {
        state.image = definition.image;
        if (definition.image.includes("$")) {
          state.unresolvedImage = true;
        }
      }
      if (typeof definition.tmpfs === "string") {
        state.tmpfsPaths.push(...definition.tmpfs.split(/\s+/).filter(Boolean));
      } else if (Array.isArray(definition.tmpfs)) {
        state.tmpfsPaths.push(
          ...definition.tmpfs
            .filter((item): item is string => typeof item === "string")
            .flatMap((item) => item.split(/\s+/).filter(Boolean)),
        );
      }
      if (Array.isArray(definition.volumes)) {
        for (const volume of definition.volumes) {
          if (isRecord(volume) && volume.type === "tmpfs" && typeof volume.target === "string") {
            state.tmpfsPaths.push(volume.target);
          }
        }
      }
      const command = definition.command;
      if (typeof command === "string") {
        state.command += ` ${command}`;
      } else if (Array.isArray(command)) {
        state.command += ` ${command
          .filter((item): item is string => typeof item === "string")
          .join(" ")}`;
      }
      if (definition.extends !== undefined) {
        state.unresolved = true;
      }
      if (typeof definition.profiles === "string") {
        state.profiles.add(definition.profiles);
      } else if (Array.isArray(definition.profiles)) {
        for (const profile of definition.profiles) {
          if (typeof profile === "string") {
            state.profiles.add(profile);
          }
        }
      }
      const environment = normalizeComposeEnvironment(definition.environment);
      if (environment) {
        state.env = environment;
      }
      const dependsOn = definition.depends_on;
      if (Array.isArray(dependsOn)) {
        for (const item of dependsOn) {
          if (typeof item === "string") {
            state.dependsOn.push(item);
          }
        }
      } else if (isRecord(dependsOn)) {
        state.dependsOn.push(...Object.keys(dependsOn));
      }
      services.set(name, state);
    }
  }

  return readable > 0 ? services : undefined;
}

export function composeServiceIsOptimized(
  dbType: DbType,
  state: ComposeServiceState,
  extraTmpfsPaths: readonly string[] = [],
): boolean {
  const dataDir = resolveDataDir(dbType, state.image ?? "", state.command, state.env);
  if (tmpfsCoversDataDir([...state.tmpfsPaths, ...extraTmpfsPaths], dataDir)) {
    return true;
  }
  return textHasFlushConfig(dbType, state.command);
}

export function startedComposeServices(
  invocation: ComposeInvocation,
  services: Map<string, ComposeServiceState>,
  envProfiles: readonly string[] = [],
): Set<string> {
  const known = new Set(services.keys());
  const explicit = invocation.requested.filter((name) => known.has(name));
  const activeProfiles = new Set([...invocation.profiles, ...envProfiles]);
  const profileAllows = (name: string): boolean => {
    const profiles = services.get(name)?.profiles ?? new Set<string>();
    return profiles.size === 0 || [...profiles].some((profile) => activeProfiles.has(profile));
  };
  const started = new Set(
    explicit.length > 0 ? explicit : [...known].filter((name) => profileAllows(name)),
  );
  if (invocation.noDeps) {
    return started;
  }
  const queue = [...started];
  while (queue.length > 0) {
    const name = queue.pop()!;
    for (const dependency of services.get(name)?.dependsOn ?? []) {
      if (known.has(dependency) && !started.has(dependency)) {
        started.add(dependency);
        queue.push(dependency);
      }
    }
  }
  return started;
}

export function composeTmpfsAdvice(dbType: DbType, image: string, command: string): string {
  if (dbType === "postgres") {
    const tmpfsPath = postgresTmpfsPath(image);
    return tmpfsPath
      ? `tmpfs: ${tmpfsPath}`
      : "a tmpfs mount at the verified PostgreSQL data directory (check PGDATA overrides)";
  }
  if (dbType === "mongodb") {
    const dbPath = mongodbDataPath(command);
    if (dbPath) {
      return `tmpfs: ${dbPath}`;
    }
    return command.includes("--dbpath")
      ? "a tmpfs mount at the resolved --dbpath directory"
      : `tmpfs: ${defaultDataDir("mongodb", image)}`;
  }
  return `tmpfs: ${defaultDataDir(dbType, image)}`;
}
