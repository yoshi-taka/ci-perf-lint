import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import {
  workspacePatternMatches,
  workspacePatterns,
} from "../src/repository-workspace-patterns.ts";

// A directory can only match a pattern if it has at least one path segment for
// every non-`**` pattern part. `workspacePatternMatches` also retries with a
// trailing slash so `**/test/**` can match `test`; a trailing `*` must not
// consume that synthetic empty segment (`packages/*` must not match `packages`).
propTest(
  "a matched workspace directory has a segment for every non-** pattern part",
  property(
    gen.array(gen.constantFrom("a", "b", "*", "**"), { minLength: 1, maxLength: 4 }),
    gen.array(gen.constantFrom("a", "b"), { maxLength: 4 }),
    (patternParts, directoryParts) => {
      const pattern = patternParts.join("/");
      const directory = directoryParts.length === 0 ? "." : directoryParts.join("/");
      const requiredSegments = patternParts.filter((part) => part !== "**").length;

      for (const compiled of workspacePatterns(pattern, false) ?? []) {
        if (!workspacePatternMatches(compiled, directory)) {
          continue;
        }
        if (directoryParts.length < requiredSegments) {
          throw new Error(
            `pattern ${JSON.stringify(pattern)} matched directory ${JSON.stringify(directory)}: ` +
              `${directoryParts.length} segment(s) for ${requiredSegments} non-** part(s)`,
          );
        }
      }
    },
  ).example([["a", "*"], ["a"]]),
);
