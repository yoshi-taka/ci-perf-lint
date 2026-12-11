import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { RepositoryScanContext } from "../src/repository-scan-context.ts";
import { testTempRoot } from "./temp-root.ts";

// A load is memoized until clearCaches: disk edits stay invisible to later
// loads, and only a cleared generation observes them.
propTest(
  "scan-context loads stay memoized across disk edits until clearCaches",
  property(gen.array(gen.int({ min: 0, max: 9 }), { maxLength: 16 }), async (codes) => {
    const root = await mkdtemp(path.join(testTempRoot(), "apl-scan-cache-"));
    const manifest = path.join(root, "package.json");
    try {
      let diskVersion = 0;
      await writeFile(manifest, JSON.stringify({ version: String(diskVersion) }));
      const context = new RepositoryScanContext(root, []);
      let cachedVersion: number | undefined;

      for (const code of codes) {
        switch (code % 3) {
          case 0: {
            const value = await context.loadPackageJson();
            cachedVersion ??= diskVersion;
            if (value.value?.version !== String(cachedVersion)) {
              throw new Error(
                `load returned ${String(value.value?.version)} for cached ${cachedVersion} (disk ${diskVersion})`,
              );
            }
            break;
          }
          case 1:
            context.clearCaches();
            cachedVersion = undefined;
            break;
          default:
            diskVersion += 1;
            await writeFile(manifest, JSON.stringify({ version: String(diskVersion) }));
            break;
        }
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }),
);
