#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cliPath = path.join(rootDir, "src", "cli.blood");
const sarifPath = path.join(rootDir, "src", "reporters_sarif.blood");
const sarifTestPath = path.join(rootDir, "src", "reporters_sarif_tests.blood");
const versionPattern = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

function fail(message) {
  console.error(`release-version: ${message}`);
  process.exit(1);
}

function currentVersion() {
  const lines = readFileSync(cliPath, "utf8").split("\n");
  const start = lines.findIndex((line) => line.startsWith("fn cli_version()"));
  if (start === -1) {
    fail("cannot find fn cli_version() in src/cli.blood");
  }
  for (let i = start + 1; i < lines.length; i += 1) {
    const match = lines[i].match(/"([^"]+)"/);
    if (match) {
      return match[1];
    }
  }
  fail("cannot find version string in fn cli_version()");
}

function parseVersion(version) {
  const match = version.match(versionPattern);
  if (!match) {
    fail(`invalid version '${version}'`);
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ?? null,
  };
}

function nextVersion(current, channel) {
  const parsed = parseVersion(current);
  if (channel === "latest") {
    if (parsed.prerelease) {
      return `${parsed.major}.${parsed.minor}.${parsed.patch}`;
    }
    return `${parsed.major}.${parsed.minor}.${parsed.patch + 1}`;
  }
  if (channel === "alpha") {
    if (!parsed.prerelease) {
      return `${parsed.major}.${parsed.minor}.${parsed.patch + 1}-alpha.0`;
    }
    const parts = parsed.prerelease.split(".");
    const last = Number(parts[parts.length - 1]);
    if (/^\d+$/.test(parts[parts.length - 1] ?? "")) {
      parts[parts.length - 1] = String(last + 1);
    } else {
      parts.push("0");
    }
    return `${parsed.major}.${parsed.minor}.${parsed.patch}-${parts.join(".")}`;
  }
  fail(`unknown channel '${channel}' (expected alpha or latest)`);
}

function replaceExactly(text, pattern, replacement, label) {
  const matches = text.match(new RegExp(pattern.source, `${pattern.flags}g`));
  if (!matches || matches.length !== 1) {
    fail(`expected exactly one ${label} match`);
  }
  return text.replace(pattern, replacement);
}

function writeVersion(version) {
  parseVersion(version);

  let cli = readFileSync(cliPath, "utf8");
  const cliLines = cli.split("\n");
  const start = cliLines.findIndex((line) => line.startsWith("fn cli_version()"));
  if (start === -1) {
    fail("cannot find fn cli_version() in src/cli.blood");
  }
  let replaced = false;
  for (let i = start + 1; i < cliLines.length; i += 1) {
    if (/"([^"]+)"/.test(cliLines[i])) {
      cliLines[i] = cliLines[i].replace(/"[^"]+"/, `"${version}"`);
      replaced = true;
      break;
    }
  }
  if (!replaced) {
    fail("cannot find version string in fn cli_version()");
  }
  cli = cliLines.join("\n");
  writeFileSync(cliPath, cli);

  let sarif = readFileSync(sarifPath, "utf8");
  sarif = replaceExactly(
    sarif,
    /(const SARIF_TOOL_VERSION: str = ")[^"]*(")/,
    `$1${version}$2`,
    "SARIF_TOOL_VERSION",
  );
  sarif = replaceExactly(
    sarif,
    /(pins the current )[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?(\.)/,
    `$1${version}$2`,
    "SARIF version comment",
  );
  writeFileSync(sarifPath, sarif);

  const sarifTest = readFileSync(sarifTestPath, "utf8");
  const sarifTestLines = sarifTest.split("\n");
  const nameLine = sarifTestLines.findIndex(
    (line) => line.includes("assert text.contains") && line.includes("ci-perf-lint"),
  );
  const versionLine = nameLine === -1 ? undefined : sarifTestLines[nameLine + 1];
  const versionMatch = versionLine?.match(/\\"version\\": \\"([^"\\]*)\\"/);
  if (!versionMatch) {
    fail("cannot find SARIF tool version assertion in src/reporters_sarif_tests.blood");
  }
  sarifTestLines[nameLine + 1] = versionLine.replace(
    versionMatch[0],
    versionMatch[0].replace(versionMatch[1], version),
  );
  writeFileSync(sarifTestPath, sarifTestLines.join("\n"));
}

const [command, argument] = process.argv.slice(2);
if (command === "get") {
  console.log(currentVersion());
} else if (command === "next") {
  console.log(nextVersion(currentVersion(), argument));
} else if (command === "set") {
  if (!argument) {
    fail("usage: release-version.mjs set <version>");
  }
  writeVersion(argument);
  console.log(argument);
} else {
  fail("usage: release-version.mjs <get|next alpha|next latest|set <version>>");
}
