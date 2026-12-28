import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const packageDir = path.resolve(process.argv[2] ?? "");
const expectedVersion = process.argv[3] ?? "";
if (!packageDir || !expectedVersion) {
  throw new Error("usage: check-package-contents.ts <package-dir> <version>");
}

const nativeFiles = [
  ["darwin-arm64", "ci-perf-lint"],
  ["linux-arm64", "ci-perf-lint"],
  ["linux-x64", "ci-perf-lint"],
  ["win32-arm64", "ci-perf-lint.exe"],
  ["win32-x64", "ci-perf-lint.exe"],
].map(([platform, binary]) => `bin/native/${platform}/${binary}`);

const temp = await mkdtemp(path.join(os.tmpdir(), "ci-perf-npm-package-"));
try {
  const archive = path.join(temp, "package.tgz");
  const pack = Bun.spawn(
    ["bun", "pm", "pack", "--ignore-scripts", "--filename", archive],
    {
      cwd: packageDir,
      stdout: "ignore",
      stderr: "inherit",
    },
  );
  if ((await pack.exited) !== 0) {
    throw new Error("Package creation failed");
  }
  const tar = Bun.gunzipSync(new Uint8Array(await Bun.file(archive).arrayBuffer()));
  const decoder = new TextDecoder();
  const files: string[] = [];
  const contents = new Map<string, Uint8Array>();
  for (let offset = 0; offset + 512 <= tar.length; ) {
    const name = decoder.decode(tar.slice(offset, offset + 100)).replace(/\0.*$/, "");
    if (!name) {
      break;
    }
    const prefix = decoder.decode(tar.slice(offset + 345, offset + 500)).replace(/\0.*$/, "");
    const size =
      Number.parseInt(
        decoder
          .decode(tar.slice(offset + 124, offset + 136))
          .replace(/\0.*$/, "")
          .trim(),
        8,
      ) || 0;
    if (tar[offset + 156] !== 53) {
      const relativePath = (prefix ? `${prefix}/${name}` : name).replace(/^package\//, "");
      files.push(relativePath);
      contents.set(relativePath, tar.slice(offset + 512, offset + 512 + size));
    }
    offset += 512 + Math.ceil(size / 512) * 512;
  }

  const expected = [
    "package.json",
    "README.md",
    "LICENSE",
    "bin/ci-perf-lint.js",
    ...nativeFiles,
  ].sort();
  if (JSON.stringify(files.sort()) !== JSON.stringify(expected)) {
    throw new Error(`Unexpected package contents: ${files.join(", ")}`);
  }

  const manifest = JSON.parse(decoder.decode(contents.get("package.json")));
  if (
    manifest.name !== "ci-perf-lint" ||
    manifest.version !== expectedVersion ||
    manifest.type !== "module" ||
    manifest.bin?.["ci-perf-lint"]?.replace(/^\.\//, "") !== "bin/ci-perf-lint.js" ||
    manifest.dependencies !== undefined ||
    manifest.optionalDependencies !== undefined
  ) {
    throw new Error("Expected standalone ci-perf-lint with the native launcher and no dependencies");
  }

  const launcher = decoder.decode(contents.get("bin/ci-perf-lint.js"));
  if (!launcher.startsWith("#!/usr/bin/env node")) {
    throw new Error("Packaged CLI launcher must have a Node shebang");
  }
  for (const file of nativeFiles) {
    if (!contents.get(file)?.length) {
      throw new Error(`Missing native binary in package: ${file}`);
    }
  }

  const readme = decoder.decode(contents.get("README.md"));
  if (/(?:src|href)="\.|\]\((?:\.\/)?docs\//.test(readme)) {
    throw new Error("Published README must use absolute links");
  }
  for (const block of readme.matchAll(/```[^\n]*\n([\s\S]*?)```/g)) {
    for (const line of (block[1] ?? "").split("\n")) {
      if (line.length > 64) {
        throw new Error(`README example line exceeds 64 columns: ${line}`);
      }
    }
  }

  console.log(
    "Standalone package verified (launcher, 5 native binaries, manifest, README, license; no dependencies).",
  );
} finally {
  await rm(temp, { recursive: true, force: true });
}
