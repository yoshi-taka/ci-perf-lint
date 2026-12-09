import { expect, test } from "bun:test";
import { parseWorkflow, type WorkflowDocument } from "../src/workflow.ts";
import {
  buildReusableWorkflowGraph,
  type ReusableWorkflowGraph,
} from "../src/reusable-workflows.ts";

const wf = (file: string): string => `.github/workflows/${file}`;

function doc(relativePath: string, on: string, jobs: string): WorkflowDocument {
  return parseWorkflow(`/repo/${relativePath}`, "/repo", `on:\n${on}jobs:\n${jobs}`);
}

const stepsJob = `  work:\n    runs-on: ubuntu-latest\n    steps: []\n`;

test("synthetic cyclic metadata is handled defensively (parser rejects cyclic YAML)", () => {
  const root = caller("root.yml", "./.github/workflows/leaf.yml");
  const recursive: unknown[] = [];
  recursive.push(recursive);
  root.jobs[0]!.raw.with = { recursive };
  root.jobs[0]!.raw.strategy = { matrix: { recursive: [recursive] } };
  const graph = buildReusableWorkflowGraph([root, callable("leaf.yml")]);
  expect(graph.calls[0]?.inputs.get("recursive")?.literal).toBe(false);
  expect(graph.calls[0]?.matrix).toEqual({ present: true, axes: [] });
});

function callable(file: string, jobs: string = stepsJob): WorkflowDocument {
  return doc(wf(file), "  workflow_call:\n", jobs);
}

function caller(file: string, uses: string, jobId = "call"): WorkflowDocument {
  return doc(wf(file), "  push:\n", `  ${jobId}:\n    uses: ${uses}\n`);
}

function contextsFor(graph: ReusableWorkflowGraph, rootPath: string) {
  return [...graph.traverse(rootPath)];
}

function allContexts(graph: ReusableWorkflowGraph) {
  return graph.roots.flatMap((root) => contextsFor(graph, root.relativePath));
}

test("resolves only direct local workflow references", () => {
  const leaf = callable("ci.yml");
  const local = buildReusableWorkflowGraph([
    caller("root.yml", "./.github/workflows/ci.yml"),
    leaf,
  ]);
  expect(local.calls[0]?.calleePath).toBe(wf("ci.yml"));
  expect(local.calls[0]?.status).toBe("resolved");
  const remote = buildReusableWorkflowGraph([
    caller("root.yml", "owner/repo/.github/workflows/ci.yml@main"),
    leaf,
  ]);
  expect(remote.calls).toEqual([]);
  for (const reference of [
    "./.github/workflows/sub/ci.yml",
    "../ci.yml",
    "/repo/.github/workflows/ci.yml",
  ]) {
    const graph = buildReusableWorkflowGraph([caller("root.yml", reference), leaf]);
    expect(graph.calls[0]?.unresolvedReason).toBe("invalid-local-reference");
  }
});

test("resolves same-repo nested calls with literal inputs, secrets, and matrix axes", () => {
  const root = doc(
    wf("root.yml"),
    "  push:\n",
    `  call-mid:
    uses: ./.github/workflows/mid.yml
    strategy:
      matrix:
        os: [ubuntu-latest, windows-latest]
        node: [18, 20]
        include:
          - os: ubuntu-latest
            node: 18
        exclude:
          - os: windows-latest
            node: 18
    with:
      label: hello
      count: 3
      flag: true
      expr: "\${{ inputs.x }}"
      list: [1, 2]
      nothing: null
    secrets:
      TOKEN: "\${{ secrets.TOKEN }}"
      OTHER: literal
`,
  );
  const mid = callable(
    "mid.yml",
    `  call-leaf:\n    uses: ./.github/workflows/leaf.yaml\n    secrets: inherit\n`,
  );
  const leaf = callable("leaf.yaml");

  const graph = buildReusableWorkflowGraph([root, mid, leaf]);
  const rootEdge = graph.calls.find((edge) => edge.callerJobId === "call-mid");
  const midEdge = graph.calls.find((edge) => edge.callerJobId === "call-leaf");

  expect(rootEdge).toMatchObject({
    callerPath: wf("root.yml"),
    calleePath: wf("mid.yml"),
    calleeRaw: "./.github/workflows/mid.yml",
    status: "resolved",
  });
  expect(rootEdge?.resolvedDocument).toBe(mid);
  expect([...(rootEdge?.inputs.keys() ?? [])]).toEqual([
    "count",
    "expr",
    "flag",
    "label",
    "list",
    "nothing",
  ]);
  expect(rootEdge?.inputs).toEqual(
    new Map<string, { raw: unknown; literal: boolean }>([
      ["count", { raw: 3, literal: true }],
      ["expr", { raw: "${{ inputs.x }}", literal: false }],
      ["flag", { raw: true, literal: true }],
      ["label", { raw: "hello", literal: true }],
      ["list", { raw: [1, 2], literal: false }],
      ["nothing", { raw: null, literal: false }],
    ]),
  );
  expect(rootEdge?.secrets).toEqual({ kind: "explicit", keys: ["OTHER", "TOKEN"] });
  expect(rootEdge?.matrix).toEqual({
    present: true,
    axes: [
      { name: "node", count: 2 },
      { name: "os", count: 2 },
    ],
  });
  expect(midEdge?.resolvedDocument).toBe(leaf);
  expect(midEdge?.secrets).toEqual({ kind: "inherit" });
  expect(midEdge?.inputs).toEqual(new Map());
  expect(midEdge?.matrix).toEqual({ present: false, axes: [] });

  const rootContexts = contextsFor(graph, wf("root.yml"));
  expect(
    rootContexts.map(({ depth, calleePath, expanded }) => ({ depth, calleePath, expanded })),
  ).toEqual([
    { depth: 2, calleePath: wf("mid.yml"), expanded: true },
    { depth: 3, calleePath: wf("leaf.yaml"), expanded: true },
  ]);
  expect(rootContexts[0]?.chain).toEqual([wf("root.yml"), wf("mid.yml")]);
  expect(rootContexts[1]?.chain).toEqual([wf("root.yml"), wf("mid.yml"), wf("leaf.yaml")]);
  expect(rootContexts[1]?.callerPath).toBe(wf("mid.yml"));
  expect(rootContexts[1]?.resolvedDocument).toBe(leaf);
  expect(rootContexts[1]?.edge).toBe(midEdge);
});

test("records inherit versus absent secrets without values", () => {
  const root = doc(
    wf("root.yml"),
    "  push:\n",
    `  call-inherit:\n    uses: ./.github/workflows/a.yml\n    secrets: inherit\n  call-none:\n    uses: ./.github/workflows/b.yml\n`,
  );
  const graph = buildReusableWorkflowGraph([root, callable("a.yml"), callable("b.yml")]);

  expect(graph.calls.find((edge) => edge.callerJobId === "call-inherit")?.secrets).toEqual({
    kind: "inherit",
  });
  expect(graph.calls.find((edge) => edge.callerJobId === "call-none")?.secrets).toEqual({
    kind: "none",
  });
});

test("matrix presence follows strategy.matrix existence; only recursively literal axes count", () => {
  const root = doc(
    wf("root.yml"),
    "  push:\n",
    `  call-expr:
    uses: ./.github/workflows/mid.yml
    strategy:
      matrix: "\${{ inputs.matrix }}"
  call-null:
    uses: ./.github/workflows/mid.yml
    strategy:
      matrix: null
  call-mixed:
    uses: ./.github/workflows/mid.yml
    strategy:
      matrix:
        good: [ubuntu-latest, windows-latest]
        badexpr: ["\${{ matrix.os }}", other]
        nestedgood: [[1, 2], {mode: fast}]
        nestedbad: [{mode: "\${{ inputs.mode }}"}]
        single: ubuntu-latest
        include:
          - good: ubuntu-latest
`,
  );
  const graph = buildReusableWorkflowGraph([root, callable("mid.yml")]);
  const byJob = new Map(graph.calls.map((edge) => [edge.callerJobId, edge]));

  expect(byJob.get("call-expr")?.matrix).toEqual({ present: true, axes: [] });
  expect(byJob.get("call-null")?.matrix).toEqual({ present: true, axes: [] });
  expect(byJob.get("call-mixed")?.matrix).toEqual({
    present: true,
    axes: [
      { name: "good", count: 2 },
      { name: "nestedgood", count: 2 },
    ],
  });
});

test("input entries use a Map, so __proto__ stays an ordinary key without pollution", () => {
  const root = doc(
    wf("root.yml"),
    "  push:\n",
    `  call:
    uses: ./.github/workflows/mid.yml
    with:
      __proto__:
        polluted: yes
      safe: ok
`,
  );
  const graph = buildReusableWorkflowGraph([root, callable("mid.yml")]);
  const inputs = graph.calls[0]?.inputs;

  expect([...(inputs?.keys() ?? [])]).toEqual(["__proto__", "safe"]);
  expect(inputs?.get("__proto__")).toEqual({ raw: { polluted: "yes" }, literal: false });
  expect(inputs?.get("safe")).toEqual({ raw: "ok", literal: true });
  expect(({} as Record<string, unknown>).polluted).toBeUndefined();
});

test("missing and non-callable targets are unresolved and block expansion", () => {
  const root = doc(
    wf("root.yml"),
    "  push:\n",
    `  call-missing:\n    uses: ./.github/workflows/missing.yml\n  call-plain:\n    uses: ./.github/workflows/plain.yml\n`,
  );
  const plain = doc(wf("plain.yml"), "  push:\n", stepsJob);
  const graph = buildReusableWorkflowGraph([root, plain]);

  expect(
    graph.calls.map(({ callerJobId, status, unresolvedReason }) => ({
      callerJobId,
      status,
      unresolvedReason,
    })),
  ).toEqual([
    { callerJobId: "call-missing", status: "unresolved", unresolvedReason: "missing-target" },
    { callerJobId: "call-plain", status: "unresolved", unresolvedReason: "not-callable" },
  ]);
  expect(graph.calls.every((edge) => edge.resolvedDocument === undefined)).toBe(true);

  const contexts = contextsFor(graph, wf("root.yml"));
  expect(contexts.map((context) => context.expansionBlockedReason)).toEqual([
    "missing-target",
    "not-callable",
  ]);
  expect(contexts.every((context) => !context.expanded)).toBe(true);
});

test("traversal, absolute, nested, expression, and remote references never expand", () => {
  const root = doc(
    wf("root.yml"),
    "  push:\n",
    `  trav:\n    uses: ./.github/workflows/../secret.yml\n  abs:\n    uses: /repo/.github/workflows/mid.yml\n  nested:\n    uses: ./.github/workflows/sub/mid.yml\n  plain:\n    uses: .github/workflows/mid.yml\n  expr:\n    uses: "\${{ inputs.target }}"\n  remote:\n    uses: owner/repo/.github/workflows/mid.yml@main\n  docker:\n    uses: docker://alpine:3.19\n`,
  );
  const graph = buildReusableWorkflowGraph([root, callable("mid.yml")]);
  const byJob = new Map(graph.calls.map((edge) => [edge.callerJobId, edge]));

  for (const jobId of ["trav", "abs", "nested", "plain", "expr"]) {
    expect(byJob.get(jobId)?.status).toBe("unresolved");
    expect(byJob.get(jobId)?.unresolvedReason).toBe("invalid-local-reference");
  }
  // Remote references are ignored entirely: no edge in graph.calls.
  expect(byJob.has("remote")).toBe(false);
  expect(byJob.has("docker")).toBe(false);
  expect(graph.calls.some((edge) => edge.calleeRaw.includes("owner/repo"))).toBe(false);
  expect(contextsFor(graph, wf("root.yml"))).toEqual([]);
});

test("cycles and self-calls are recorded but not expanded again", () => {
  const a = callable(
    "a.yml",
    `  self-call:\n    uses: ./.github/workflows/a.yml\n  call-b:\n    uses: ./.github/workflows/b.yml\n`,
  );
  const b = callable("b.yml", `  call-a:\n    uses: ./.github/workflows/a.yml\n`);
  const graph = buildReusableWorkflowGraph([a, b]);
  const contexts = contextsFor(graph, wf("a.yml"));
  const byCallee = (path: string, depth: number) =>
    contexts.find((context) => context.calleePath === path && context.depth === depth);

  expect(byCallee(wf("a.yml"), 2)).toMatchObject({
    callerJobId: "self-call",
    expanded: false,
    expansionBlockedReason: "cycle",
  });
  expect(byCallee(wf("a.yml"), 2)?.chain).toEqual([wf("a.yml"), wf("a.yml")]);
  expect(byCallee(wf("b.yml"), 2)).toMatchObject({ expanded: true });
  expect(byCallee(wf("a.yml"), 3)).toMatchObject({
    expanded: false,
    expansionBlockedReason: "cycle",
  });
  expect(byCallee(wf("a.yml"), 3)?.chain).toEqual([wf("a.yml"), wf("b.yml"), wf("a.yml")]);
  expect(contexts).toHaveLength(3);
});

test("same direct edge keeps path-dependent cycle versus max-depth outcomes", () => {
  const root = doc(
    wf("root.yml"),
    "  push:\n",
    `  call-e:\n    uses: ./.github/workflows/e.yml\n  call-x:\n    uses: ./.github/workflows/x.yml\n`,
  );
  const e = callable("e.yml", `  call-d:\n    uses: ./.github/workflows/d.yml\n`);
  const x = callable("x.yml", `  call-d:\n    uses: ./.github/workflows/d.yml\n`);
  const d = callable("d.yml", `  call-e:\n    uses: ./.github/workflows/e.yml\n`);
  const graph = buildReusableWorkflowGraph([root, e, x, d]);

  const contexts = contextsFor(graph, wf("root.yml")).filter(
    (context) => context.callerPath === wf("d.yml"),
  );
  expect(contexts).toHaveLength(2);
  expect(contexts.map((context) => context.chain)).toEqual([
    [wf("root.yml"), wf("e.yml"), wf("d.yml"), wf("e.yml")],
    [wf("root.yml"), wf("x.yml"), wf("d.yml"), wf("e.yml")],
  ]);
  expect(contexts.map((context) => context.expansionBlockedReason)).toEqual(["cycle", "max-depth"]);
  // The direct edge itself is stored exactly once.
  expect(graph.calls.filter((edge) => edge.callerPath === wf("d.yml"))).toHaveLength(1);
});

test("expansion stops at four workflow levels including the root while calls stay complete", () => {
  const files = ["w1.yml", "w2.yml", "w3.yml", "w4.yml", "w5.yml"];
  const workflows = files.map((file, index) => {
    const next = files[index + 1];
    if (!next) {
      return callable(file);
    }
    const on = index === 0 ? "  push:\n" : "  workflow_call:\n";
    return doc(wf(file), on, `  call-next:\n    uses: ./.github/workflows/${next}\n`);
  });
  const graph = buildReusableWorkflowGraph(workflows);
  const contexts = contextsFor(graph, wf("w1.yml"));

  expect(contexts.map((context) => context.depth)).toEqual([2, 3, 4]);
  expect(contexts.at(-1)).toMatchObject({
    calleePath: wf("w4.yml"),
    expanded: false,
    expansionBlockedReason: "max-depth",
  });
  expect(contexts.some((context) => context.calleePath === wf("w5.yml"))).toBe(false);
  expect(graph.calls.find((edge) => edge.calleePath === wf("w5.yml"))).toMatchObject({
    callerPath: wf("w4.yml"),
    status: "resolved",
  });
});

test("duplicate relative paths are ambiguous regardless of input order", () => {
  const root = caller("root.yml", "./.github/workflows/dup.yml", "call-dup");
  const dupJobs = `  call-leaf:\n    uses: ./.github/workflows/leaf.yml\n`;
  const dupA = callable("dup.yml", dupJobs);
  const dupB = callable("dup.yml", dupJobs);
  const leaf = callable("leaf.yml");

  const summarize = (graph: ReusableWorkflowGraph) => ({
    ambiguousPaths: graph.ambiguousPaths,
    calls: graph.calls.map(({ callerPath, callerJobId, calleePath, status, unresolvedReason }) => ({
      callerPath,
      callerJobId,
      calleePath,
      status,
      unresolvedReason,
    })),
    contexts: allContexts(graph).map(
      ({
        rootPath,
        callerPath,
        callerJobId,
        calleePath,
        depth,
        chain,
        expansionBlockedReason,
      }) => ({
        rootPath,
        callerPath,
        callerJobId,
        calleePath,
        depth,
        chain,
        expansionBlockedReason,
      }),
    ),
  });

  const first = summarize(buildReusableWorkflowGraph([root, dupA, dupB, leaf]));
  const second = summarize(buildReusableWorkflowGraph([dupB, leaf, root, dupA]));
  expect(second).toEqual(first);
  expect(first.ambiguousPaths).toEqual([wf("dup.yml")]);
  expect(first.calls).toEqual([
    {
      callerPath: wf("root.yml"),
      callerJobId: "call-dup",
      calleePath: wf("dup.yml"),
      status: "unresolved",
      unresolvedReason: "ambiguous-target",
    },
  ]);
  const graph = buildReusableWorkflowGraph([root, dupA, dupB, leaf]);
  expect(graph.byPath.has(wf("dup.yml"))).toBe(false);
  expect(graph.documents.map((document) => document.relativePath)).toEqual([
    wf("leaf.yml"),
    wf("root.yml"),
  ]);
  expect(contextsFor(graph, wf("root.yml"))[0]).toMatchObject({
    calleePath: wf("dup.yml"),
    expansionBlockedReason: "ambiguous-target",
  });
  expect(contextsFor(graph, wf("dup.yml"))).toEqual([]);
});

test("output is deterministic when input documents are reordered", () => {
  const root = caller("root.yml", "./.github/workflows/mid.yml");
  const mid = callable("mid.yml", `  call-leaf:\n    uses: ./.github/workflows/leaf.yml\n`);
  const leaf = callable("leaf.yml");
  const summarize = (graph: ReusableWorkflowGraph) => ({
    documents: graph.documents.map((document) => document.relativePath),
    calls: graph.calls.map(({ callerPath, callerJobId, calleePath, status }) => [
      callerPath,
      callerJobId,
      calleePath,
      status,
    ]),
    contexts: allContexts(graph).map(
      ({ rootPath, callerJobId, calleePath, depth, chain, expanded }) => [
        rootPath,
        callerJobId,
        calleePath,
        depth,
        chain.join(">"),
        expanded,
      ],
    ),
  });

  expect(summarize(buildReusableWorkflowGraph([leaf, root, mid]))).toEqual(
    summarize(buildReusableWorkflowGraph([mid, leaf, root])),
  );
});

test("a shared direct edge is yielded once per distinct path, with no pre-materialized contexts", () => {
  const root = doc(
    wf("root.yml"),
    "  push:\n",
    `  call-b:\n    uses: ./.github/workflows/b.yml\n  call-c:\n    uses: ./.github/workflows/c.yml\n`,
  );
  const b = callable("b.yml", `  call-d:\n    uses: ./.github/workflows/d.yml\n`);
  const c = callable("c.yml", `  call-d:\n    uses: ./.github/workflows/d.yml\n`);
  const d = callable("d.yml", `  call-e:\n    uses: ./.github/workflows/e.yml\n`);
  const e = callable("e.yml");
  const graph = buildReusableWorkflowGraph([root, b, c, d, e]);

  expect("callContexts" in graph).toBe(false);
  const contexts = contextsFor(graph, wf("root.yml")).filter(
    (context) => context.callerPath === wf("d.yml"),
  );
  expect(contexts.map((context) => context.chain)).toEqual([
    [wf("root.yml"), wf("b.yml"), wf("d.yml"), wf("e.yml")],
    [wf("root.yml"), wf("c.yml"), wf("d.yml"), wf("e.yml")],
  ]);
});

test("high-fanout calls are complete up front and traversal pulls lazily", () => {
  const pad = (value: number): string => String(value).padStart(3, "0");
  const leafDocs = Array.from({ length: 10 }, (_v, index) => callable(`leaf-${pad(index)}.yml`));
  const layerDocs = Array.from({ length: 20 }, (_v, index) => {
    const jobs = Array.from(
      { length: 10 },
      (_w, leaf) =>
        `  call-leaf-${pad(leaf)}:\n    uses: ./.github/workflows/leaf-${pad(leaf)}.yml\n`,
    ).join("");
    return callable(`layer-${pad(index)}.yml`, jobs);
  });
  const midDocs = Array.from({ length: 20 }, (_v, index) => {
    const jobs = Array.from(
      { length: 20 },
      (_w, layer) =>
        `  call-layer-${pad(layer)}:\n    uses: ./.github/workflows/layer-${pad(layer)}.yml\n`,
    ).join("");
    return callable(`mid-${pad(index)}.yml`, jobs);
  });
  const rootJobs = Array.from(
    { length: 20 },
    (_v, mid) => `  call-mid-${pad(mid)}:\n    uses: ./.github/workflows/mid-${pad(mid)}.yml\n`,
  ).join("");
  const root = doc(wf("root.yml"), "  push:\n", rootJobs);
  const graph = buildReusableWorkflowGraph([root, ...midDocs, ...layerDocs, ...leafDocs]);

  // Direct calls are a complete linear list, built before any traversal.
  expect(graph.calls).toHaveLength(20 + 20 * 20 + 20 * 10);

  const iterator = graph.traverse(wf("root.yml"));
  const first = iterator.next();
  const second = iterator.next();
  const third = iterator.next();
  expect(first.value).toMatchObject({
    callerPath: wf("root.yml"),
    calleePath: wf("mid-000.yml"),
    depth: 2,
  });
  expect(second.value).toMatchObject({
    callerPath: wf("mid-000.yml"),
    calleePath: wf("layer-000.yml"),
    depth: 3,
  });
  expect(third.value).toMatchObject({
    callerPath: wf("layer-000.yml"),
    calleePath: wf("leaf-000.yml"),
    depth: 4,
    expansionBlockedReason: "max-depth",
  });
  // The consumer has pulled only three contexts; the rest is not materialized.
  expect(iterator.next().done).toBe(false);
  iterator.return(undefined);
});
