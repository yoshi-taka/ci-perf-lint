#!/usr/bin/env node
import { isMainThread, parentPort, workerData } from "node:worker_threads";

if (!isMainThread && (workerData as { kind?: string } | null)?.kind === "source-audit-worker") {
  // The same entry runs the audit worker: the published bundle is one file.
  const { runSourceAuditWorker } = await import("./repository-diagnostics/source-audit-workers.ts");
  runSourceAuditWorker(parentPort, workerData);
} else {
  const { runCli } = await import("./main.ts");

  try {
    const exitCode = await runCli(process.argv.slice(2), process.cwd(), console);
    process.exitCode = exitCode;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
}
