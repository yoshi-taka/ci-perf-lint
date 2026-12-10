import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import {
  workspacePatternMatches,
  workspacePatterns,
} from "../src/repository-workspace-patterns.ts";

type Token = { kind: "literal"; value: string } | { kind: "group"; first: string; second: string };

const tokenGen = gen.oneOf(
  gen.tuple(gen.constant("literal" as const), gen.constantFrom("a", "b", "c")),
  gen.tuple(gen.constant("group" as const), gen.constantFrom("a", "b"), gen.constantFrom("b", "c")),
);

function token(value: readonly [string, string] | readonly [string, string, string]): Token {
  if (value[0] === "literal") {
    return { kind: "literal", value: value[1] };
  }
  const first = value[1];
  const second = value[2] === first ? (first === "a" ? "b" : "a") : value[2]!;
  return { kind: "group", first, second };
}

function alternatives(part: Token): string[] {
  return part.kind === "literal" ? [part.value] : [part.first, part.second];
}

propTest(
  "brace alternatives all compile and only expand to their own directories",
  property(
    gen.array(tokenGen, { minLength: 1, maxLength: 4 }),
    gen.int({ min: 0, max: 1_000 }),
    (rawParts, pick) => {
      const parts = rawParts.map(token);
      const pattern = parts
        .map((part) => (part.kind === "literal" ? part.value : `{${part.first},${part.second}}`))
        .join("/");

      let expansions: string[] = [""];
      for (const part of parts) {
        expansions = expansions.flatMap((prefix) =>
          alternatives(part).map((value) => (prefix ? `${prefix}/${value}` : value)),
        );
      }

      const compiled = workspacePatterns(pattern, false);
      if (!compiled) {
        throw new Error(`pattern ${pattern} did not compile`);
      }
      if (compiled.length !== expansions.length) {
        throw new Error(
          `pattern ${pattern}: ${compiled.length} compiled for ${expansions.length} expansions`,
        );
      }
      for (const expansion of expansions) {
        if (!compiled.some((value) => workspacePatternMatches(value, expansion))) {
          throw new Error(`pattern ${pattern} does not match its expansion ${expansion}`);
        }
      }

      const target = expansions[pick % expansions.length]!;
      const segments = target.split("/");
      const changedAt = pick % segments.length;
      segments[changedAt] = "zzz";
      const mutated = segments.join("/");
      if (compiled.some((value) => workspacePatternMatches(value, mutated))) {
        throw new Error(`pattern ${pattern} matches non-member ${mutated}`);
      }
    },
  ),
);
