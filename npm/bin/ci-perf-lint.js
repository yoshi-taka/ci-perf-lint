#!/usr/bin/env node
// Runs under Node (npx) and Bun. Only the Node path imports node:* modules;
// Bun uses Bun.spawnSync and import.meta.dir directly.

const supported = [
  ["darwin", "arm64"],
  ["linux", "arm64"],
  ["linux", "x64"],
  ["win32", "arm64"],
  ["win32", "x64"],
];

async function run() {
  const platformKey = `${process.platform}-${process.arch}`;
  if (!supported.some(([os, cpu]) => os === process.platform && cpu === process.arch)) {
    const names = supported.map(([os, cpu]) => `${os}-${cpu}`).join(", ");
    process.stderr.write(
      `ci-perf-lint: unsupported platform ${platformKey}.\n` +
        `Supported platforms: ${names}.\n`,
    );
    return 1;
  }

  let here = import.meta.dir;
  if (here === undefined) {
    const [{ fileURLToPath }, { dirname }] = await Promise.all([
      import("node:url"),
      import("node:path"),
    ]);
    here = dirname(fileURLToPath(import.meta.url));
  }
  const separator = process.platform === "win32" ? "\\" : "/";
  const binaryName = process.platform === "win32" ? "ci-perf-lint.exe" : "ci-perf-lint";
  const binaryPath = `${here}${separator}native${separator}${platformKey}${separator}${binaryName}`;
  const args = process.argv.slice(2);

  if (typeof Bun !== "undefined") {
    try {
      const result = Bun.spawnSync([binaryPath, ...args], {
        stdio: ["inherit", "inherit", "inherit"],
      });
      if (result.signalCode) {
        process.kill(process.pid, result.signalCode);
        return 1;
      }
      return result.exitCode ?? 1;
    } catch (error) {
      process.stderr.write(
        `ci-perf-lint: failed to start ${binaryPath}: ${
          error instanceof Error ? error.message : String(error)
        }\n`,
      );
      return 1;
    }
  }

  const { spawnSync } = await import("node:child_process");
  const result = spawnSync(binaryPath, args, { stdio: "inherit" });
  if (result.error) {
    process.stderr.write(
      `ci-perf-lint: failed to start ${binaryPath}: ${result.error.message}\n`,
    );
    return 1;
  }
  if (result.signal) {
    process.kill(process.pid, result.signal);
    return 1;
  }
  return result.status ?? 1;
}

process.exitCode = await run();
