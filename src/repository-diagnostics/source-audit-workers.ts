import { Worker, type MessagePort } from "node:worker_threads";
import { realpathSync } from "node:fs";
import { availableParallelism } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseSourceAudit } from "./source-audit-parser.ts";
import type { SourceFileAudit } from "./source-audit-types.ts";
import type { PlaywrightModuleFacts } from "./playwright-route-detector.ts";

/**
 * Source audit is CPU-bound (oxc parse plus ESTree deserialization), so worker
 * threads are the only true parallelism. The worker entry is the running CLI
 * itself: the published bundle is a single file, and re-running it in worker
 * mode keeps the audit code in exactly one place.
 */

interface SourceAuditWorkerData {
  kind: "source-audit-worker";
  files: readonly string[];
}

interface SourceAuditWorkerTask {
  id: number;
  filename: string;
  source: string;
  negative: boolean;
}

interface SourceAuditWorkerSuccess {
  id: number;
  ok: true;
  audit: SourceFileAudit | undefined;
  module: PlaywrightModuleFacts | undefined;
}

interface SourceAuditWorkerFailure {
  id: number;
  ok: false;
  error: string;
}

type SourceAuditWorkerResult = SourceAuditWorkerSuccess | SourceAuditWorkerFailure;

const omittedExtensionCandidates = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];

/** Resolves extensionless relative requests against the audit inventory. */
export function createOmittedExtensionResolver(
  knownFiles: ReadonlySet<string>,
): (filename: string) => (request: string) => boolean {
  return (filename) => {
    let directory: string | undefined;
    return (request) => {
      directory ??= path.posix.dirname(filename);
      const target = path.posix.join(directory, request);
      // Exact assets win. Require an unambiguous source file.
      if (knownFiles.has(target)) {
        return false;
      }
      return (
        omittedExtensionCandidates.filter((extension) => knownFiles.has(target + extension))
          .length === 1
      );
    };
  };
}

interface SourceAuditFileResult {
  audit: SourceFileAudit | undefined;
  module: PlaywrightModuleFacts | undefined;
}

/** The per-file parse shared by the inline path and the workers. */
export async function auditSourceFile(
  filename: string,
  source: string,
  omittedExtension: (request: string) => boolean,
  negative: boolean,
): Promise<SourceAuditFileResult> {
  let projected: PlaywrightModuleFacts | undefined;
  const audit = await parseSourceAudit(
    filename,
    source,
    omittedExtension,
    filename,
    negative
      ? {
          moduleObserver: (moduleFacts) => {
            projected = moduleFacts;
          },
        }
      : undefined,
  );
  return { audit, module: projected };
}

/** Worker-thread side: parse audit tasks until the parent terminates the worker. */
export function runSourceAuditWorker(port: MessagePort | null, data: SourceAuditWorkerData): void {
  if (!port) {
    return;
  }
  const resolveOmittedExtension = createOmittedExtensionResolver(new Set(data.files));
  port.on("message", (task: SourceAuditWorkerTask) => {
    void (async () => {
      try {
        const { audit, module } = await auditSourceFile(
          task.filename,
          task.source,
          resolveOmittedExtension(task.filename),
          task.negative,
        );
        port.postMessage({
          id: task.id,
          ok: true,
          audit,
          module,
        } satisfies SourceAuditWorkerSuccess);
      } catch (error) {
        port.postMessage({
          id: task.id,
          ok: false,
          error: String(error),
        } satisfies SourceAuditWorkerFailure);
      }
    })();
  });
}

interface SourceAuditWorkerPool {
  readonly concurrency: number;
  /** `undefined` requests an inline fallback: the pool is disposed or a worker failed. */
  run(task: Omit<SourceAuditWorkerTask, "id">): Promise<SourceAuditWorkerResult | undefined>;
  dispose(): Promise<void>;
}

const SOURCE_AUDIT_WORKER_CAP = 4;
const SOURCE_AUDIT_WORKER_MIN_FILES = 1_000;

/** Like other concurrency caps: bounded by the machine and by the work available. */
// fallow-ignore-next-line unused-export
export function sourceAuditWorkerCount(
  files: number,
  parallelism = availableParallelism(),
): number {
  return Math.max(1, Math.min(SOURCE_AUDIT_WORKER_CAP, parallelism - 1, files));
}

// fallow-ignore-next-line unused-export
export function sourceAuditWorkerEntry(entry = process.argv[1]): string | undefined {
  if (process.env.CI_PERF_LINT_WORKERS === "0" || !entry) {
    return undefined;
  }
  // Package managers run the bin through a symlink named `ci-perf-lint`, so
  // match the resolved file rather than the link name.
  let resolved = entry;
  try {
    resolved = realpathSync(entry);
  } catch {
    // An unresolvable entry cannot be re-run as a worker anyway.
    return undefined;
  }
  // Only a real CLI invocation can re-run itself as a worker; `bun test` and
  // embedded API calls keep the inline path.
  return /(?:^|[\\/])cli\.[cm]?[jt]s$/.test(resolved) ? resolved : undefined;
}

export function createSourceAuditWorkerPool(options: {
  files: readonly string[];
  /** Files that will actually be parsed; defaults to the whole inventory. */
  workload?: number;
  /** Test seam; production resolves the running CLI entry. */
  entry?: string;
  count?: number;
}): SourceAuditWorkerPool | undefined {
  const entry = options.entry ?? sourceAuditWorkerEntry();
  const workload = options.workload ?? options.files.length;
  if (!entry || workload < SOURCE_AUDIT_WORKER_MIN_FILES) {
    return undefined;
  }
  const concurrency = options.count ?? sourceAuditWorkerCount(workload);
  if (concurrency < 2) {
    return undefined;
  }

  const workers: Worker[] = [];
  const pending = new Map<number, (result: SourceAuditWorkerResult | undefined) => void>();
  const workerData: SourceAuditWorkerData = { kind: "source-audit-worker", files: options.files };
  let nextId = 1;
  let cursor = 0;
  let disposed = false;
  let failed = false;

  function fail(): void {
    failed = true;
    for (const [id, resolve] of pending) {
      pending.delete(id);
      resolve(undefined);
    }
  }

  for (let index = 0; index < concurrency; index++) {
    const worker = new Worker(pathToFileURL(entry), { workerData });
    // Workers must never keep a finished CLI process alive.
    worker.unref();
    worker.on("message", (result: SourceAuditWorkerResult) => {
      const resolve = pending.get(result.id);
      if (resolve) {
        pending.delete(result.id);
        resolve(result);
      }
    });
    worker.on("error", fail);
    worker.on("exit", () => {
      if (!disposed) {
        fail();
      }
    });
    workers.push(worker);
  }

  return {
    concurrency,
    run(task) {
      if (disposed || failed) {
        return Promise.resolve(undefined);
      }
      const id = nextId++;
      const worker = workers[cursor++ % workers.length]!;
      return new Promise((resolve) => {
        pending.set(id, resolve);
        try {
          worker.postMessage({ id, ...task } satisfies SourceAuditWorkerTask);
        } catch {
          pending.delete(id);
          resolve(undefined);
        }
      });
    },
    async dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      for (const [id, resolve] of pending) {
        pending.delete(id);
        resolve(undefined);
      }
      await Promise.allSettled(workers.map((worker) => worker.terminate()));
      workers.length = 0;
    },
  };
}
