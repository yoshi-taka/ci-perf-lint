import { describe, expect, test } from "bun:test";
import { parseWorkflow, type WorkflowDocument } from "../src/workflow.ts";
import { buildReusableWorkflowGraph } from "../src/reusable-workflows.ts";
import type { RuleContext } from "../src/rule-engine.ts";
import { reusableWorkflowDuplicateTriggerRule } from "../src/rules/reusable-workflow-duplicate-trigger.ts";
import { findReusableWorkflowPushOverlap } from "../src/rules/shared/reusable-workflow-push-overlap.ts";

const wf = (file: string): string => `.github/workflows/${file}`;

function parse(file: string, source: string): WorkflowDocument {
  return parseWorkflow(`/repo/${wf(file)}`, "/repo", source);
}

const mainPushOn = "  push:\n    branches: [main]\n";

function makeCaller(
  options: {
    file?: string;
    on?: string;
    uses?: string;
    jobId?: string;
    extraJobLines?: string;
  } = {},
): WorkflowDocument {
  return parse(
    options.file ?? "release.yml",
    `name: Release\non:\n${options.on ?? mainPushOn}jobs:\n  ${options.jobId ?? "call-build"}:\n    uses: ${options.uses ?? "./.github/workflows/build.yml"}\n${options.extraJobLines ?? ""}`,
  );
}

const heavyJobs = `  build:
    runs-on: ubuntu-latest
    steps:
      - run: npm run build
      - run: npm test
`;

function makeCallee(
  options: {
    file?: string;
    on?: string;
    jobs?: string;
    extraTopLevel?: string;
  } = {},
): WorkflowDocument {
  return parse(
    options.file ?? "build.yml",
    `name: Build\non:\n${options.on ?? `${mainPushOn}  workflow_call:\n`}${options.extraTopLevel ?? ""}jobs:\n${options.jobs ?? heavyJobs}`,
  );
}

function runRule(
  workflow: WorkflowDocument,
  documents: readonly WorkflowDocument[],
): ReturnType<typeof reusableWorkflowDuplicateTriggerRule.check> {
  const graph = buildReusableWorkflowGraph(documents);
  const context = { reusableWorkflowGraph: graph } as unknown as RuleContext;
  return reusableWorkflowDuplicateTriggerRule.check(workflow, context);
}

function lineOf(source: string, needle: string): number {
  return source.split("\n").findIndex((line) => line.includes(needle)) + 1;
}

describe("findReusableWorkflowPushOverlap", () => {
  test("scalar/array `on: push` is unrestricted on both sides", () => {
    const caller = parse(
      "a.yml",
      "on: push\njobs:\n  x:\n    runs-on: ubuntu-latest\n    steps: []\n",
    );
    const callee = parse(
      "b.yml",
      "on: [push, workflow_call]\njobs:\n  x:\n    runs-on: ubuntu-latest\n    steps: []\n",
    );
    expect(findReusableWorkflowPushOverlap(caller, callee)).toBe("*");
  });

  test("literal lists return the lexicographic minimum of the intersection; disjoint abstains", () => {
    const caller = makeCaller({ on: "  push:\n    branches: [zebra, dev, main]\n" });
    const callee = makeCallee({
      on: "  push:\n    branches: [main, zebra, release]\n  workflow_call:\n",
    });
    expect(findReusableWorkflowPushOverlap(caller, callee)).toBe("main");

    const unrestricted = makeCallee({ on: "  push:\n  workflow_call:\n" });
    expect(findReusableWorkflowPushOverlap(caller, unrestricted)).toBe("dev");

    const disjoint = makeCallee({
      on: "  push:\n    branches: [release]\n  workflow_call:\n",
    });
    expect(findReusableWorkflowPushOverlap(caller, disjoint)).toBeUndefined();
  });

  test("tag-only, malformed, and invalid-ref push configs abstain", () => {
    const caller = makeCaller({ on: "  push:\n" });
    const tagged = makeCallee({
      on: "  push:\n    tags: [v1]\n  workflow_call:\n",
    });
    expect(findReusableWorkflowPushOverlap(caller, tagged)).toBeUndefined();

    for (const invalid of ["a/foo.lock/b", "a/.hidden/b", "main.lock"]) {
      const invalidRef = makeCallee({
        on: `  push:\n    branches: [${invalid}]\n  workflow_call:\n`,
      });
      expect(findReusableWorkflowPushOverlap(caller, invalidRef)).toBeUndefined();
    }

    const malformed = parse(
      "c.yml",
      "on:\n  push: oops\n  workflow_call:\njobs:\n  x:\n    runs-on: ubuntu-latest\n    steps: []\n",
    );
    expect(findReusableWorkflowPushOverlap(caller, malformed)).toBeUndefined();
  });
});

describe("reusable-workflow-duplicate-trigger", () => {
  test("log arguments and help/version output are not expensive work", () => {
    const caller = makeCaller();
    for (const run of [
      "docker logs build",
      "docker inspect build",
      "jest --version tests",
      "npm run build --help",
    ]) {
      const callee = makeCallee({
        jobs: `  build:
    runs-on: ubuntu-latest
    steps:
      - run: ${run}
`,
      });
      expect(runRule(caller, [caller, callee])).toEqual([]);
    }
    const realTests = makeCallee({
      jobs: `  build:
    runs-on: ubuntu-latest
    steps:
      - run: jest --ci
`,
    });
    expect(runRule(caller, [caller, realTests])).toHaveLength(1);
  });
  test("fires on overlapping literal branch main, with composite provenance", () => {
    const caller = makeCaller();
    const callee = makeCallee();
    const diagnostics = runRule(caller, [caller, callee]);

    expect(diagnostics).toHaveLength(1);
    const diagnostic = diagnostics[0]!;
    expect(diagnostic.ruleId).toBe("reusable-workflow-duplicate-trigger");
    expect(diagnostic.severity).toBe("warning");
    expect(diagnostic.confidence).toBe("medium");
    expect(diagnostic.location.path).toBe(wf("release.yml"));
    expect(diagnostic.location.line).toBe(lineOf(caller.source!, "uses:"));
    expect(diagnostic.message).toContain(wf("build.yml"));
    expect(diagnostic.message).toContain('"main"');
    expect(diagnostic.message).toContain("may repeat");
    expect(diagnostic.why).toContain("need not use identical secrets");
    expect(diagnostic.suggestion).not.toContain(".github/workflows/build.yml");
    expect(diagnostic.measurementHint).not.toContain(".github/workflows/build.yml");
    expect(diagnostic.aiHandoff).toContain("Preserve required checks");

    expect(diagnostic.source?.kind).toBe("composite");
    if (diagnostic.source?.kind !== "composite") {
      throw new Error("expected composite source");
    }
    expect(diagnostic.source.sources[0]).toMatchObject({
      kind: "workflow",
      workflowPath: wf("release.yml"),
      location: diagnostic.location,
    });
    expect(diagnostic.source.sources[1]).toMatchObject({
      kind: "workflow",
      workflowPath: wf("build.yml"),
      location: { path: wf("build.yml"), line: lineOf(callee.source!, "push:") },
    });
  });

  test("fires when both push triggers are unrestricted", () => {
    const caller = makeCaller({ on: "  push:\n" });
    const callee = makeCallee({ on: "  push:\n  workflow_call:\n" });
    const diagnostics = runRule(caller, [caller, callee]);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]!.message).toContain("any branch");
  });

  test("does not fire for disjoint branches or complex push filters", () => {
    const disjointCallee = makeCallee({
      on: "  push:\n    branches: [release]\n  workflow_call:\n",
    });
    const caller = makeCaller();
    expect(runRule(caller, [caller, disjointCallee])).toEqual([]);

    const complexCases: { callerOn: string; calleeOn: string }[] = [
      {
        callerOn: "  push:\n    branches: [main]\n    paths: [src/**]\n",
        calleeOn: `${mainPushOn}  workflow_call:\n`,
      },
      {
        callerOn: mainPushOn,
        calleeOn: "  push:\n    branches-ignore: [main]\n  workflow_call:\n",
      },
      {
        callerOn: "  push:\n",
        calleeOn: "  push:\n    branches: ['*']\n  workflow_call:\n",
      },
      {
        callerOn: mainPushOn,
        calleeOn: "  push:\n    tags: [v1]\n  workflow_call:\n",
      },
    ];
    for (const { callerOn, calleeOn } of complexCases) {
      const c = makeCaller({ on: callerOn });
      const callee = makeCallee({ on: calleeOn });
      expect(runRule(c, [c, callee])).toEqual([]);
    }
  });

  test("abstains on caller job if, matrix, with, needs, and callee inputs/concurrency guards", () => {
    const guardedCallers: { extraJobLines: string }[] = [
      { extraJobLines: "    if: ${{ github.ref == 'refs/heads/main' }}\n" },
      // Half-wrappers are not a complete literal-true condition.
      { extraJobLines: "    if: ${{ true\n" },
      { extraJobLines: "    if: 'true }}'\n" },
      { extraJobLines: "    strategy:\n      matrix:\n        os: [ubuntu-latest]\n" },
      { extraJobLines: "    with:\n      mode: fast\n" },
    ];
    for (const { extraJobLines } of guardedCallers) {
      const caller = makeCaller({ extraJobLines });
      const callee = makeCallee();
      expect(runRule(caller, [caller, callee])).toEqual([]);
    }

    for (const extraJobLines of ["    if: true\n", "    if: 'true'\n", "    if: ${{ true }}\n"]) {
      const caller = makeCaller({ extraJobLines });
      const callee = makeCallee();
      expect(runRule(caller, [caller, callee])).toHaveLength(1);
    }

    const needsCaller = parse(
      "release.yml",
      `name: Release\non:\n${mainPushOn}jobs:\n  setup:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo setup\n  call-build:\n    needs: setup\n    uses: ./.github/workflows/build.yml\n`,
    );
    const calleeForNeeds = makeCallee();
    expect(runRule(needsCaller, [needsCaller, calleeForNeeds])).toEqual([]);

    const declaredInputs = makeCallee({
      on: `${mainPushOn}  workflow_call:\n    inputs:\n      mode:\n        type: string\n`,
    });
    const plainCaller = makeCaller();
    expect(runRule(plainCaller, [plainCaller, declaredInputs])).toEqual([]);

    const concurrent = makeCallee({ extraTopLevel: "concurrency: build-group\n" });
    const caller2 = makeCaller();
    expect(runRule(caller2, [caller2, concurrent])).toEqual([]);
  });

  test("does not fire for call-only, remote, missing, or unresolved callees", () => {
    const caller = makeCaller();
    const callOnly = makeCallee({ on: "  workflow_call:\n" });
    expect(runRule(caller, [caller, callOnly])).toEqual([]);

    const remoteCaller = makeCaller({
      uses: "owner/repo/.github/workflows/build.yml@main",
    });
    const callee = makeCallee();
    expect(runRule(remoteCaller, [remoteCaller, callee])).toEqual([]);

    const missingCaller = makeCaller({ uses: "./.github/workflows/missing.yml" });
    expect(runRule(missingCaller, [missingCaller])).toEqual([]);
  });

  test("requires no graph and does not fire on the callee standalone", () => {
    const caller = makeCaller();
    const callee = makeCallee();
    const graph = buildReusableWorkflowGraph([caller, callee]);
    expect(
      reusableWorkflowDuplicateTriggerRule.check(caller, {
        reusableWorkflowGraph: undefined,
      } as unknown as RuleContext),
    ).toEqual([]);
    expect(runRule(callee, [caller, callee])).toEqual([]);
    expect(graph.calls).toHaveLength(1);
  });

  test("metadata-only heavy evidence (job/step names, echo) does not fire; actual commands do", () => {
    const echoCallee = makeCallee({
      jobs: `  build:
    runs-on: ubuntu-latest
    steps:
      - name: Build and test
        run: echo hello
`,
    });
    const caller = makeCaller();
    expect(runRule(caller, [caller, echoCallee])).toEqual([]);

    const actual = makeCallee();
    const caller2 = makeCaller();
    expect(runRule(caller2, [caller2, actual])).toHaveLength(1);
  });

  test("a lone `npm run build` run step qualifies without a heavy-sounding name; printed/comment variants do not", () => {
    const caller = makeCaller();
    const verifyJobs = (run: string) => `  verify:
    runs-on: ubuntu-latest
    steps:
      - run: ${run}
`;
    const actual = makeCallee({ jobs: verifyJobs("npm run build") });
    expect(runRule(caller, [caller, actual])).toHaveLength(1);

    for (const printed of [
      "echo npm run build",
      "printf '%s' 'npm run build'",
      "# npm run build",
    ]) {
      const callee = makeCallee({ jobs: verifyJobs(printed) });
      expect(runRule(caller, [caller, callee])).toEqual([]);
    }
  });

  test("shell predicates, downloads, and npm metadata/publish runs do not qualify even in a Build job", () => {
    const caller = makeCaller();
    for (const run of [
      "test -f README.md",
      "curl https://example.test/build",
      "npm --version",
      "npm publish",
    ]) {
      const callee = makeCallee({
        jobs: `  build:
    runs-on: ubuntu-latest
    steps:
      - name: Build
        run: ${run}
`,
      });
      expect(runRule(caller, [caller, callee])).toEqual([]);
    }
  });

  test("conditional heavy work does not qualify, but an unrelated conditional job does not block unconditional work", () => {
    const caller = makeCaller();

    const conditionalJob = makeCallee({
      jobs: `  build:
    if: \${{ github.event_name == 'push' }}
    runs-on: ubuntu-latest
    steps:
      - run: npm test
`,
    });
    expect(runRule(caller, [caller, conditionalJob])).toEqual([]);

    const conditionalStep = makeCallee({
      jobs: `  build:
    runs-on: ubuntu-latest
    steps:
      - if: \${{ github.ref == 'refs/heads/main' }}
        run: npm test
`,
    });
    expect(runRule(caller, [caller, conditionalStep])).toEqual([]);

    const mixed = makeCallee({
      jobs: `  comment:
    if: \${{ github.event_name == 'pull_request' }}
    runs-on: ubuntu-latest
    steps:
      - run: echo comment
${heavyJobs}`,
    });
    expect(runRule(caller, [caller, mixed])).toHaveLength(1);
  });

  test("identity-dependent heavy configuration abstains; github.event_name does not", () => {
    const caller = makeCaller();
    const identityDependent = makeCallee({
      jobs: `  build:
    runs-on: ubuntu-latest
    steps:
      - run: npm run \${{ github.workflow }}
`,
    });
    expect(runRule(caller, [caller, identityDependent])).toEqual([]);

    const eventNamed = makeCallee({
      jobs: `  build:
    runs-on: ubuntu-latest
    steps:
      - run: npm test # \${{ github.event_name }}
`,
    });
    expect(runRule(caller, [caller, eventNamed])).toHaveLength(1);
  });

  test("identity values in top-level env/defaults or a prior setup step abstain; an unrelated job does not", () => {
    const caller = makeCaller();

    const topLevelEnv = makeCallee({
      extraTopLevel: 'env:\n  MODE: "${{ github.workflow }}"\n',
    });
    expect(runRule(caller, [caller, topLevelEnv])).toEqual([]);

    const topLevelDefaults = makeCallee({
      extraTopLevel: 'defaults:\n  run:\n    working-directory: "${{ github.workflow }}"\n',
    });
    expect(runRule(caller, [caller, topLevelDefaults])).toEqual([]);

    const priorStepJobs: string[] = [
      `  build:
    runs-on: ubuntu-latest
    steps:
      - run: 'echo "MODE=\${{ github.workflow }}" >> $GITHUB_ENV'
      - run: npm run build
`,
      `  build:
    runs-on: ubuntu-latest
    steps:
      - env:
          MODE: "\${{ github['workflow'] }}"
        run: echo setup
      - run: npm run build
`,
      `  build:
    runs-on: ubuntu-latest
    steps:
      - run: 'echo "\${{ toJSON(inputs) }}" >> $GITHUB_ENV'
      - run: npm run build
`,
      `  build:
    runs-on: ubuntu-latest
    steps:
      - run: 'echo "$GITHUB_WORKFLOW" >> $GITHUB_ENV'
      - run: npm run build
`,
      `  build:
    runs-on: ubuntu-latest
    steps:
      - run: 'echo "\${{ toJson(github) }}" >> $GITHUB_ENV'
      - run: npm run build
`,
    ];
    for (const jobs of priorStepJobs) {
      const callee = makeCallee({ jobs });
      expect(runRule(caller, [caller, callee])).toEqual([]);
    }

    const unrelatedIdentityJob = makeCallee({
      jobs: `  comment:
    runs-on: ubuntu-latest
    steps:
      - run: 'echo "\${{ github.workflow }}"'
${heavyJobs}`,
    });
    expect(runRule(caller, [caller, unrelatedIdentityJob])).toHaveLength(1);
  });

  test("skips self-calls and cyclic call chains", () => {
    const self = parse(
      "build.yml",
      `name: Build\non:\n${mainPushOn}  workflow_call:\njobs:\n${heavyJobs}  call-self:\n    uses: ./.github/workflows/build.yml\n`,
    );
    expect(runRule(self, [self])).toEqual([]);

    const a = parse(
      "a.yml",
      `name: A\non:\n${mainPushOn}  workflow_call:\njobs:\n  call-b:\n    uses: ./.github/workflows/b.yml\n`,
    );
    const b = parse(
      "b.yml",
      `name: B\non:\n${mainPushOn}  workflow_call:\njobs:\n${heavyJobs}  call-a:\n    uses: ./.github/workflows/a.yml\n`,
    );
    expect(runRule(a, [a, b])).toEqual([]);
  });

  test("emits one diagnostic per caller job and does not dedupe different callers via the callee", () => {
    const twoJobs = parse(
      "release.yml",
      `name: Release\non:\n${mainPushOn}jobs:\n  call-a:\n    uses: ./.github/workflows/build.yml\n  call-b:\n    uses: ./.github/workflows/build.yml\n`,
    );
    const callee = makeCallee();
    const diagnostics = runRule(twoJobs, [twoJobs, callee]);
    expect(diagnostics).toHaveLength(2);
    expect(diagnostics[0]!.message).toContain('"call-a"');
    expect(diagnostics[1]!.message).toContain('"call-b"');

    const callerA = makeCaller({ file: "release.yml" });
    const callerB = makeCaller({ file: "nightly.yml" });
    const callee2 = makeCallee();
    const docs = [callerA, callerB, callee2];
    const fromA = runRule(callerA, docs);
    const fromB = runRule(callerB, docs);
    expect(fromA).toHaveLength(1);
    expect(fromB).toHaveLength(1);
    expect(fromA[0]!.source).toMatchObject({
      kind: "composite",
      sources: [{}, { workflowPath: wf("build.yml") }],
    });
    expect(fromB[0]!.source).toMatchObject({
      kind: "composite",
      sources: [{}, { workflowPath: wf("build.yml") }],
    });
  });
});
