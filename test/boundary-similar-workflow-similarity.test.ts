import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import {
  collectPeerIndexes,
  encodeFeatureMasks,
} from "../src/repository-similar-workflows-similarity.ts";

const FEATURES = [
  "job:build",
  "job:test",
  "runner:ubuntu",
  "trigger:push",
  "tool:node",
  "runtime:bun",
  "kind:workflow",
  "shape:matrix",
  "misc:unknown",
  "weird:other",
] as const;
const KNOWN_BANDS = new Set([
  "trigger",
  "push",
  "filter",
  "shape",
  "job",
  "runner",
  "runtime",
  "tool",
  "kind",
]);

interface Summary {
  id: number;
  features: Set<string>;
  featureMask: bigint;
  featureCount: number;
}

function bandOf(feature: string): string {
  const colon = feature.indexOf(":");
  return colon > 0 ? feature.slice(0, colon) : feature;
}

function referencePeers(summaries: Summary[]): number[][] {
  return summaries.map((summary, index) => {
    const peers: number[] = [];
    for (let candidateIndex = 0; candidateIndex < summaries.length; candidateIndex++) {
      const candidate = summaries[candidateIndex]!;
      if (candidateIndex === index || candidate.id === summary.id) {
        continue;
      }
      const shared = [...summary.features].filter(
        (feature) => candidate.features.has(feature) && KNOWN_BANDS.has(bandOf(feature)),
      );
      if (shared.length < 3) {
        continue;
      }
      if (new Set(shared.map(bandOf)).size < 2) {
        continue;
      }
      const union = summary.features.size + candidate.features.size - shared.length;
      if (union !== 0 && shared.length / union >= 0.55) {
        peers.push(candidateIndex);
      }
    }
    return peers;
  });
}

propTest(
  "feature-mask peer selection agrees with a brute-force comparison",
  property(
    gen.array(
      gen.tuple(
        gen.int({ min: 0, max: 2 }),
        gen.array(gen.constantFrom(...FEATURES), { maxLength: 5 }),
      ),
      { minLength: 1, maxLength: 6 },
    ),
    (raw) => {
      const summaries: Summary[] = raw.map(([id, features]) => ({
        id,
        features: new Set(features),
        featureMask: 0n,
        featureCount: 0,
      }));
      encodeFeatureMasks(summaries);
      const actual = collectPeerIndexes(summaries, (left, right) => left.id === right.id);
      const expected = referencePeers(summaries);

      const normalized = actual.map((peers) => [...peers].sort((left, right) => left - right));
      if (JSON.stringify(normalized) !== JSON.stringify(expected)) {
        throw new Error(
          `features ${JSON.stringify(raw)}: ${JSON.stringify(normalized)} vs ${JSON.stringify(expected)}`,
        );
      }
    },
  ),
);
