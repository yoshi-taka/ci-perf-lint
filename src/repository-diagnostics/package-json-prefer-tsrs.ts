import path from "node:path";
import type { Diagnostic, RuleMeta } from "../types.ts";
import { packageJsonHasDependency } from "../repository-package-helpers.ts";
import {
  effectiveDependencyVersionSpec,
  versionSpecIsBelow,
} from "../repository-dependency-versions.ts";
import { textRunsTool } from "../rules/shared/tool-command-evidence.ts";
import { shellNonDisplayInvocations } from "../rules/shared/shell-invocations.ts";
import { lineColumnForIndex } from "../rules/shared/command-patterns.ts";
import { buildRepositoryDiagnostic } from "./diagnostics.ts";
import type { RepositoryDiagnosticContext } from "./collector-types.ts";

const meta = {
  id: "prefer-tsrs-over-tsgolint",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/prefer-tsrs-over-tsgolint.md",
} satisfies RuleMeta;

function isVersion7(spec: string | undefined): boolean {
  return (
    spec !== undefined &&
    versionSpecIsBelow(spec, [7, 0, 0]) === false &&
    versionSpecIsBelow(spec, [8, 0, 0]) === true
  );
}

export async function collectPreferTsrsOverTsgolintDiagnostics(
  context: RepositoryDiagnosticContext,
): Promise<Diagnostic[]> {
  const diagnostics: Diagnostic[] = [];
  for (const manifestPath of await context.scanContext.workspacePackageJsonPaths()) {
    const packageJsonEntry = await context.scanContext.loadPackageJson(manifestPath);
    const packageJson = packageJsonEntry.value;
    if (!packageJson || !packageJsonHasDependency(packageJson, "oxlint-tsgolint")) {
      continue;
    }

    // tsrs is a port of the TypeScript 7 checker, and oxlint only prefers it
    // from 1.92: a v7 tsgolint backend or a TypeScript 7 spec says the
    // repository is already on the new stack. Older 0.x tsgolint with
    // TypeScript 6 needs the TypeScript 7 migration first — separate advice.
    // Keeping tsrs installed (alone or beside tsgolint) means oxlint already
    // prefers the Rust backend.
    if (packageJsonHasDependency(packageJson, "tsrs")) {
      continue;
    }

    // An actual local script invocation, not a displayed example or another cwd.
    const scripts = packageJson.scripts;
    if (
      scripts &&
      typeof scripts === "object" &&
      !Array.isArray(scripts) &&
      Object.values(scripts).some(
        (command) =>
          typeof command === "string" &&
          !shellNonDisplayInvocations(command).some(([tool]) =>
            ["cd", "pushd", "popd", "source", "."].includes(tool ?? ""),
          ) &&
          !/(?:--(?:prefix|cwd|directory|filter|workspaces?)(?:[=\s]|$)|(?:^|\s)-(?:C|w)(?:[=\s]|$))/.test(
            command,
          ) &&
          (textRunsTool(command, "tsrs") || textRunsTool(command, "tsrs-lint")),
      )
    ) {
      continue;
    }
    const tsgolintVersion = await effectiveDependencyVersionSpec(
      context.scanContext,
      "oxlint-tsgolint",
      manifestPath,
    );
    const typescriptVersion = await effectiveDependencyVersionSpec(
      context.scanContext,
      "typescript",
      manifestPath,
    );
    if (!tsgolintVersion || (!isVersion7(tsgolintVersion) && !isVersion7(typescriptVersion))) {
      continue;
    }

    const packageJsonText = packageJsonEntry.text ?? "";
    const keyMatch = /"oxlint-tsgolint"\s*:/.exec(packageJsonText);
    const location = lineColumnForIndex(packageJsonText, keyMatch?.index ?? 0);
    const packageJsonPath =
      path.relative(context.repoRoot, packageJsonEntry.path).replace(/\\/g, "/") || "package.json";

    diagnostics.push(
      buildRepositoryDiagnostic(context.repository, meta, {
        location: {
          path: packageJsonPath,
          line: location.line,
          column: location.column,
        },
        message:
          "package.json depends on the oxlint-tsgolint type-aware backend but not tsrs, the Rust TypeScript 7 port.",
        why: "tsrs implements all 61 tsgolint v7 rules as a drop-in replacement, measured up to 5x faster with around 70% less memory than tsgolint, and up to 7x when linting and type-checking share one pass; oxlint 1.92+ prefers it automatically whenever it is installed.",
        suggestion:
          "Evaluate tsrs as this package's dev dependency with oxlint at 1.92 or later, after checking actual backend resolution and TS7/config compatibility. Keep tsgolint installed as a fallback until diagnostics, fixes and suggestions are equivalent. Report differences to the tsrs repository before removing any checker.",
        measurementHint:
          "Compare type-aware lint and type-check wall time and peak memory before and after the switch.",
        aiHandoff: `Review ${packageJsonPath}: this package declares oxlint-tsgolint (${tsgolintVersion}) but not tsrs; its TypeScript evidence is ${typescriptVersion ?? "unknown"}. Verify its actual oxlint is 1.92+ and the TS7 backend/config are compatible before adding tsrs to this package. Do not infer another workspace's version or backend adoption. Keep tsgolint as fallback until equivalent diagnostics, fixes and suggestions are confirmed, and measure time/memory before removing any checker.`,
        score: 55,
      }),
    );
  }
  return diagnostics;
}
