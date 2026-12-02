import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const temp = await mkdtemp(path.join(os.tmpdir(), "ci-perf-package-"));
try {
  const archive = path.join(temp, "package.tgz");
  const pack = Bun.spawn(["bun", "pm", "pack", "--ignore-scripts", "--filename", archive], {
    stdout: "ignore",
    stderr: "inherit",
  });
  if ((await pack.exited) !== 0) {
    throw new Error("Package creation failed");
  }
  const tar = Bun.gunzipSync(new Uint8Array(await Bun.file(archive).arrayBuffer()));
  const decoder = new TextDecoder();
  const files: string[] = [];
  const contents = new Map<string, Uint8Array>();
  for (let offset = 0; offset + 512 <= tar.length;) {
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
  const expected = ["package.json", "dist/cli.js", "README.md", "LICENSE"].sort();
  if (JSON.stringify(files.sort()) !== JSON.stringify(expected)) {
    throw new Error(`Unexpected package contents: ${files.join(", ")}`);
  }
  const manifest = JSON.parse(decoder.decode(contents.get("package.json")));
  if (
    manifest.name !== "ci-perf-lint" ||
    manifest.bin?.["ci-perf-lint"]?.replace(/^\.\//, "") !== "dist/cli.js" ||
    manifest.dependencies?.["@yoshi-taka/ci-perf-lint"] !== undefined
  ) {
    throw new Error("Expected standalone ci-perf-lint with its own CLI and no scoped dependency");
  }
  if (!decoder.decode(contents.get("dist/cli.js")).startsWith("#!/usr/bin/env node")) {
    throw new Error("Packaged CLI must have a Node shebang");
  }
  console.log(
    "Standalone package verified (CLI, manifest, README, license; no scoped dependency).",
  );
} finally {
  await rm(temp, { recursive: true, force: true });
}
