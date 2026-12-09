import { expect, test } from "bun:test";
import { buildReusableWorkflowGraph } from "../src/reusable-workflows.ts";
import { parseWorkflow } from "../src/workflow.ts";

test("all 512 directed three-workflow graphs obey chain-local guards", () => {
  const names = ["a", "b", "c"];
  const workflowPath = (index: number) => `.github/workflows/${names[index]}.yml`;
  // Includes self-calls, disconnected graphs and shared descendants.
  for (let mask = 0; mask < 1 << 9; mask++) {
    const adjacent = names.map((_, from) =>
      names.flatMap((__, to) => (mask & (1 << (from * 3 + to)) ? [to] : [])),
    );
    const documents = names.map((name, from) =>
      parseWorkflow(
        `/repo/${workflowPath(from)}`,
        "/repo",
        `on: workflow_call
jobs:
  work:
    runs-on: ubuntu-latest
    steps: []
${adjacent[from]!.map((to) => `  call-${names[to]}:\n    uses: ./${workflowPath(to)}\n`).join("")}`,
      ),
    );
    const graph = buildReusableWorkflowGraph(documents);
    expect(graph.calls.length).toBe(adjacent.reduce((sum, edges) => sum + edges.length, 0));
    for (let root = 0; root < names.length; root++) {
      // Independent breadth-first reference; production traversal is lazy DFS.
      const pending: number[][] = [[root]];
      const expected: string[] = [];
      while (pending.length) {
        const chain = pending.shift()!;
        for (const target of adjacent[chain.at(-1)!]!) {
          const next = [...chain, target];
          expected.push(next.map(workflowPath).join(" > "));
          if (next.length < 4 && !chain.includes(target)) {
            pending.push(next);
          }
        }
      }
      const actual = [...graph.traverse(workflowPath(root))];
      expect(actual.map((call) => call.chain.join(" > ")).sort()).toEqual(expected.sort());
      for (const call of actual) {
        expect(call.depth).toBe(call.chain.length);
        expect(call.depth).toBeLessThanOrEqual(4);
        const ancestors = call.chain.slice(0, -1);
        expect(new Set(ancestors).size).toBe(ancestors.length);
        if (call.expanded) {
          expect(new Set(call.chain).size).toBe(call.chain.length);
          expect(call.depth).toBeLessThan(4);
        }
      }
    }
  }
});
