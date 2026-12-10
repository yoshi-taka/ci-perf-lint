import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { collectConnectedComponents } from "../src/repository-similar-workflows-similarity.ts";

function referenceComponents(peers: number[][]): number[][] {
  const adjacency = peers.map(() => new Set<number>());
  for (const [from, targets] of peers.entries()) {
    for (const to of targets) {
      if (to >= 0 && to < peers.length) {
        adjacency[from]!.add(to);
        adjacency[to]!.add(from);
      }
    }
  }

  const seen = new Array<boolean>(peers.length).fill(false);
  const components: number[][] = [];

  for (let start = 0; start < peers.length; start++) {
    if (seen[start]) {
      continue;
    }
    const component: number[] = [];
    const queue = [start];
    seen[start] = true;
    while (queue.length > 0) {
      const node = queue.pop()!;
      component.push(node);
      for (const next of adjacency[node]!) {
        if (!seen[next]) {
          seen[next] = true;
          queue.push(next);
        }
      }
    }
    components.push(component.sort((left, right) => left - right));
  }

  return components;
}

propTest(
  "connected components form the same partition as a reference traversal",
  property(
    gen.array(gen.array(gen.int({ min: 0, max: 6 }), { maxLength: 4 }), { maxLength: 8 }),
    (peers) => {
      const expected = referenceComponents(peers);
      const actual = collectConnectedComponents(peers).map((component) =>
        [...component].sort((left, right) => left - right),
      );

      if (JSON.stringify(actual) !== JSON.stringify(expected)) {
        throw new Error(
          `peers ${JSON.stringify(peers)}: ${JSON.stringify(actual)} vs ${JSON.stringify(expected)}`,
        );
      }
    },
  ),
);
