import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import type { RuleContext } from "../src/rule-engine.ts";
import { RepositoryScanContext } from "../src/repository-scan-context.ts";
import { assessReusableWorkflowValidation } from "../src/rules/shared/reusable-workflow-validation.ts";
import { parseWorkflow } from "../src/workflow.ts";
import { createTempDirTracker } from "./helpers.ts";

const tempDirs = createTempDirTracker();
afterEach(async () => {
  await tempDirs.cleanup();
});

type Scripts = Record<string, string>;

async function repoWithPackages(packages: Record<string, Scripts>): Promise<string> {
  const root = await tempDirs.create("reusable-validation-");
  for (const [dir, scripts] of Object.entries(packages)) {
    const targetDir = dir ? path.join(root, dir) : root;
    await mkdir(targetDir, { recursive: true });
    await writeFile(
      path.join(targetDir, "package.json"),
      JSON.stringify({ name: dir || "root", scripts }),
    );
  }
  return root;
}

function callee(steps: string, jobExtra = ""): string {
  return `name: Shared checks
on:
  workflow_call:
jobs:
  client:
    runs-on: ubuntu-latest
${jobExtra}    steps:
${steps}`;
}

async function assess(
  yaml: string,
  packages: Record<string, Scripts> = {},
): Promise<{ heavy: boolean; safe: boolean; reason?: string }> {
  const root = await repoWithPackages(packages);
  const workflow = parseWorkflow(path.join(root, ".github/workflows/shared.yml"), root, yaml);
  const context = { scanContext: new RepositoryScanContext(root, []) } as unknown as RuleContext;
  return assessReusableWorkflowValidation(workflow, context);
}

const clientScripts: Scripts = {
  build:
    "npm run clean && tsup src/index.ts --format cjs,esm && tsc --emitDeclarationOnly --declaration --project tsconfig.json",
  clean: "rm -rf ./dist && rm -f ./tsconfig.tsbuildinfo",
  lint: "eslint .",
  "format:check": "prettier --check .",
  "test:run": "vitest run",
};

describe("assessReusableWorkflowValidation", () => {
  test("default working directories select the actual package manifests", async () => {
    const yaml = callee("      - run: npm run build").replace(
      "jobs:",
      "defaults:\n  run:\n    working-directory: pkg\njobs:",
    );
    expect(
      await assess(yaml, {
        "": { build: "npm publish" },
        pkg: { build: "tsup src/index.ts" },
      }),
    ).toMatchObject({ safe: true, heavy: true });
    const overridden = callee(
      "      - run: npm run build",
      "    defaults:\n      run:\n        working-directory: other\n",
    ).replace("jobs:", "defaults:\n  run:\n    working-directory: pkg\njobs:");
    expect(
      (
        await assess(overridden, {
          pkg: { build: "tsup src/index.ts" },
          other: { build: "npm publish" },
        })
      ).safe,
    ).toBe(false);
  });

  test("package context overrides and executable lookalikes stay opaque", async () => {
    for (const command of [
      "npm --prefix other run build",
      "npm run build --prefix=other",
      "NPM_CONFIG_PREFIX=other npm run build",
      "./tools/vitest run",
      "printf -v PATH /other\nnpm run build",
    ]) {
      const steps = command
        .split("\n")
        .map((line) => `          ${line}`)
        .join("\n");
      const result = await assess(callee(`      - run: |\n${steps}`), {
        "": { build: "tsup src/index.ts" },
        other: { build: "npm publish" },
      });
      expect(result.safe).toBe(false);
    }
  });

  test("workflow environments and custom shells do not bypass context review", async () => {
    const withEnv = callee("      - run: npm run build").replace(
      "jobs:",
      "env:\n  NODE_OPTIONS: --require ./opaque.js\njobs:",
    );
    expect((await assess(withEnv, { "": { build: "tsup src/index.ts" } })).safe).toBe(false);
    const shell = callee("      - run: npm run build\n        shell: ./opaque-shell {0}");
    expect((await assess(shell, { "": { build: "tsup src/index.ts" } })).safe).toBe(false);
  });

  test("custom runners and implicit container/service/deployment work remain unknown", async () => {
    for (const extra of [
      "    container: node:22\n",
      "    services:\n      opaque:\n        image: example/opaque\n",
      "    environment: production\n",
    ]) {
      const result = await assess(callee("      - run: vitest run", extra));
      expect(result.safe).toBe(false);
    }
    expect(
      (
        await assess(
          callee("      - run: vitest run").replace(
            "runs-on: ubuntu-latest",
            "runs-on: self-hosted",
          ),
        )
      ).safe,
    ).toBe(false);
  });
  test("ragbits-client-like callee qualifies via resolved package scripts", async () => {
    const stepsFor = (dir: string) => `      - run: npm i
        working-directory: ${dir}
      - run: npm run lint
        working-directory: ${dir}
      - run: npm run format:check
        working-directory: ${dir}
      - run: npm run build
        working-directory: ${dir}
      - run: npm run test:run
        working-directory: ${dir}`;
    const result = await assess(
      callee(`      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
${stepsFor("typescript/@ragbits/api-client")}
${stepsFor("typescript/@ragbits/api-client-react")}`),
      {
        "typescript/@ragbits/api-client": clientScripts,
        "typescript/@ragbits/api-client-react": clientScripts,
      },
    );
    expect(result.heavy).toBe(true);
    expect(result.safe).toBe(true);
    expect(result.reason).toContain("read-only/local");
  });

  test("hidden publish inside a nested package script is unsafe", async () => {
    const result = await assess(callee(`      - run: npm run build`), {
      "": { build: "npm run release", release: "npm publish --access public" },
    });
    expect(result.heavy).toBe(false);
    expect(result.safe).toBe(false);
    expect(result.reason).toContain("publish");
  });

  test("resolved no-op script is safe but not heavy; harmless hooks stay safe", async () => {
    const noop = await assess(callee(`      - run: npm run build`), {
      "": { build: "echo compiling" },
    });
    expect(noop).toMatchObject({ heavy: false, safe: true });

    const hooked = await assess(callee(`      - run: npm run build`), {
      "": {
        prebuild: "echo prep",
        build: "tsup src/index.ts",
        postbuild: "echo done",
      },
    });
    expect(hooked).toMatchObject({ heavy: true, safe: true });
  });

  test("prebuild lifecycle script publishing is unsafe", async () => {
    const result = await assess(callee(`      - run: npm run build`), {
      "": { prebuild: "twine upload dist/*", build: "tsup src/index.ts" },
    });
    expect(result.heavy).toBe(true);
    expect(result.safe).toBe(false);
    expect(result.reason).toContain("twine");
  });

  test("postinstall lifecycle script publishing is unsafe", async () => {
    const result = await assess(callee(`      - run: npm ci`), {
      "": { postinstall: "npm publish", build: "tsc" },
    });
    expect(result.safe).toBe(false);
    expect(result.reason).toContain("publish");
  });

  test("prepublish and postprepare lifecycle writes are unsafe on install", async () => {
    for (const hook of ["prepublish", "postprepare"]) {
      const result = await assess(callee(`      - run: npm ci`), {
        "": { [hook]: "npm publish", build: "tsc" },
      });
      expect(result.safe).toBe(false);
      expect(result.reason).toContain("publish");
    }
  });

  test("install without a resolvable package.json is unknown; non-npm installs abstain", async () => {
    const missing = await assess(callee(`      - run: npm install`));
    expect(missing.safe).toBe(false);
    expect(missing.reason).toContain("package.json not resolved");

    const pnpm = await assess(callee(`      - run: pnpm install`), { "": { build: "tsc" } });
    expect(pnpm.safe).toBe(false);
  });

  test("rm of scoped local output is safe but parent escapes and absolute paths are unsafe", async () => {
    const ok = await assess(callee(`      - run: npm run build`), {
      "": { build: "npm run clean && tsc", clean: "rm -rf ./dist" },
    });
    expect(ok).toMatchObject({ heavy: true, safe: true });
    for (const clean of ["rm -rf ../outside", "rm -rf /tmp/outside", "rm -rf $BUILD_DIR"]) {
      const result = await assess(callee(`      - run: npm run build`), {
        "": { build: "npm run clean && tsc", clean },
      });
      expect(result.safe).toBe(false);
      expect(result.reason).toContain("rm target");
    }
  });

  test("missing package.json/script leaves safety unknown, never assumed from the name", async () => {
    const result = await assess(callee(`      - run: npm run build`));
    expect(result.heavy).toBe(true);
    expect(result.safe).toBe(false);
    expect(result.reason).toContain("not resolved");
  });

  test("echo and help/version text are neither heavy nor unsafe", async () => {
    const result = await assess(
      callee(`      - run: echo "npm run build && npm publish"
      - run: jest --help
      - run: npm --version`),
    );
    expect(result.heavy).toBe(false);
    expect(result.safe).toBe(true);
  });

  test("a conditional unsafe sibling still blocks safety; statically false steps are skipped", async () => {
    const conditional = `name: Shared
on:
  workflow_call:
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - run: vitest run
  publish:
    runs-on: ubuntu-latest
    if: github.ref == 'refs/heads/main'
    steps:
      - run: npm publish`;
    const blocked = await assess(conditional);
    expect(blocked.heavy).toBe(true);
    expect(blocked.safe).toBe(false);

    const disabled = await assess(
      callee(`      - run: vitest run
      - run: npm publish
        if: false`),
    );
    expect(disabled).toMatchObject({ heavy: true, safe: true });
  });

  test("unknown actions and opaque scripts are unknown", async () => {
    for (const steps of [
      `      - uses: mystery/action@v1\n      - run: vitest run`,
      `      - run: vitest run\n      - run: ./scripts/deploy.sh`,
    ]) {
      const result = await assess(callee(steps));
      expect(result.heavy).toBe(true);
      expect(result.safe).toBe(false);
    }
  });

  test("unmodeled git, curl-write, and upload commands stay unknown", async () => {
    for (const command of [
      "git push origin main",
      "git commit -m x",
      "curl -X POST https://example.invalid/hook",
      "twine upload dist/*",
    ]) {
      const result = await assess(
        callee(`      - run: vitest run
      - run: ${command}`),
      );
      expect(result.safe).toBe(false);
      expect(result.reason).toContain("not modeled");
    }
  });

  test("shell substitutions and assignments with substitutions abstain", async () => {
    for (const run of [
      "echo $(npm publish)",
      "TOKEN=$(curl https://example.invalid) npm run build",
      "echo `npm publish`",
    ]) {
      const result = await assess(
        callee(`      - run: vitest run
      - run: ${run}`),
        { "": { build: "tsc" } },
      );
      expect(result.safe).toBe(false);
      expect(result.reason).toContain("substitution");
    }
  });

  test("redirections abstain", async () => {
    for (const run of ["npm run build > /tmp/out.log", "echo data > $GITHUB_ENV"]) {
      const result = await assess(
        callee(`      - run: vitest run
      - run: ${run}`),
        { "": { build: "tsc" } },
      );
      expect(result.safe).toBe(false);
      expect(result.reason).toContain("redirection");
    }
  });

  test("conditional jobs and steps do not supply heavy evidence", async () => {
    const conditionalJob = await assess(
      `name: Shared
on:
  workflow_call:
jobs:
  client:
    runs-on: ubuntu-latest
    if: github.event_name == 'push'
    steps:
      - run: vitest run`,
    );
    expect(conditionalJob).toMatchObject({ heavy: false, safe: true });

    const conditionalStep = await assess(
      callee(`      - run: vitest run
        if: github.ref == 'refs/heads/main'`),
    );
    expect(conditionalStep).toMatchObject({ heavy: false, safe: true });
  });

  test("local coverage generation is safe; coverage publication is not", async () => {
    const local = await assess(callee(`      - run: pytest --cov=src --cov-report=xml`));
    expect(local).toMatchObject({ heavy: true, safe: true });
    const published = await assess(
      callee(`      - run: vitest run
      - uses: codecov/codecov-action@v4`),
    );
    expect(published.safe).toBe(false);
  });

  test("expression working-directory cannot resolve package scripts", async () => {
    const result = await assess(
      callee(`      - run: npm run test:run
        working-directory: \${{ inputs.dir }}`),
      { "": { "test:run": "vitest run" } },
    );
    expect(result.heavy).toBe(true);
    expect(result.safe).toBe(false);
  });

  test("cd into a package directory resolves its scripts", async () => {
    const result = await assess(
      callee(`      - run: |
          cd pkg
          npm run test:run`),
      { pkg: { "test:run": "vitest run" } },
    );
    expect(result).toMatchObject({ heavy: true, safe: true });
  });

  test("cyclic package scripts are unknown instead of looping", async () => {
    const result = await assess(callee(`      - run: npm run a`), {
      "": { a: "npm run b", b: "npm run a" },
    });
    expect(result.safe).toBe(false);
    expect(result.reason).toContain("nesting");
  });

  test("secret-bearing step config is not resolved and stays unknown", async () => {
    const result = await assess(
      callee(`      - run: vitest run
        env:
          TOKEN: \${{ secrets.TOKEN }}`),
    );
    expect(result.heavy).toBe(true);
    expect(result.safe).toBe(false);
  });

  test("job-level concurrency removes heavy exposure but not safety assessment", async () => {
    const protectedSafe = await assess(
      callee(
        `      - run: vitest run`,
        `    concurrency:
      group: client-\${{ github.ref }}
      cancel-in-progress: true
`,
      ),
    );
    expect(protectedSafe).toMatchObject({ heavy: false, safe: true });

    const protectedUnsafe = await assess(
      callee(
        `      - run: vitest run
      - run: npm publish`,
        `    concurrency:
      group: client-\${{ github.ref }}
      cancel-in-progress: true
`,
      ),
    );
    expect(protectedUnsafe.heavy).toBe(false);
    expect(protectedUnsafe.safe).toBe(false);
  });

  test("workflow-level concurrency does not change direct heavy evidence", async () => {
    const yaml = `name: Shared
on:
  workflow_call:
concurrency:
  group: shared
jobs:
  client:
    runs-on: ubuntu-latest
    steps:
      - run: vitest run`;
    const result = await assess(yaml);
    expect(result).toMatchObject({ heavy: true, safe: true });
  });

  test("nested reusable-call jobs are excluded from direct assessment", async () => {
    const mixed = `name: Shared
on:
  workflow_call:
jobs:
  client:
    runs-on: ubuntu-latest
    steps:
      - run: vitest run
  nested:
    uses: ./.github/workflows/other.yml`;
    const result = await assess(mixed);
    expect(result).toMatchObject({ heavy: true, safe: true });
    expect(result.reason).toContain("excluded");

    const onlyNested = `name: Shared
on:
  workflow_call:
jobs:
  nested:
    uses: ./.github/workflows/other.yml`;
    const nestedOnly = await assess(onlyNested);
    expect(nestedOnly).toMatchObject({ heavy: false, safe: true });
  });

  test("statically false job via expression is skipped", async () => {
    const yaml = `name: Shared
on:
  workflow_call:
jobs:
  client:
    runs-on: ubuntu-latest
    steps:
      - run: vitest run
  disabled:
    runs-on: ubuntu-latest
    if: \${{ false }}
    steps:
      - run: npm publish`;
    const result = await assess(yaml);
    expect(result).toMatchObject({ heavy: true, safe: true });
  });

  test("checkout with repository/ref/path override is unknown", async () => {
    for (const withLine of ["repository: other/repo", "ref: main", "path: elsewhere"]) {
      const result = await assess(
        callee(`      - uses: actions/checkout@v4
        with:
          ${withLine}
      - run: vitest run`),
      );
      expect(result.safe).toBe(false);
      expect(result.reason).toContain("checkout");
    }
  });

  test("ui-like opaque backend script abstains", async () => {
    const result = await assess(
      callee(`      - run: npm run test:integration
        working-directory: ui`),
      {
        ui: {
          "test:integration": 'concurrently -k -s first "npm run dev:backend" "npm run test:run"',
          "dev:backend": "uv sync && ragbits api run --debug",
          "test:run": "vitest run",
        },
      },
    );
    expect(result.safe).toBe(false);
  });
});
