import type { RepositorySignals } from "../../repository-signals-types.ts";
import { toolInvocations, invocationOptions } from "./tool-command-evidence.ts";

const minOxlintMajor = 1;
const minOxlintMinor = 51;

/** Only explicit --noEmit proves that replacing tsc will not remove build output. */
export function textRunsTscTypeCheck(text: string): boolean {
  return toolInvocations(text).some((words) => {
    if (!/^tsc(?:@[^/]+)?$/.test(words[0] ?? "")) {
      return false;
    }
    const options = invocationOptions(words, [
      "--outDir",
      "--outFile",
      "--rootDir",
      "--baseUrl",
      "--module",
      "--target",
      "--lib",
      "--types",
      "--moduleResolution",
      "--jsx",
      "--tsBuildInfoFile",
    ]);
    if (options.some(({ name }) => ["--help", "-h", "--version", "-v"].includes(name))) {
      return false;
    }
    const last = options.filter(({ name }) => name === "--noEmit").at(-1);
    if (!last) {
      return false;
    }
    const next = words[last.index + 1];
    const value = last.value ?? (["true", "false"].includes(next ?? "") ? next : "true");
    return value === "true";
  });
}

function meetsMinimumOxlint(eslint: RepositorySignals["eslint"]): boolean {
  const { oxlintMajor, oxlintMinor } = eslint;
  if (oxlintMajor === undefined || oxlintMinor === undefined) {
    return false;
  }
  if (oxlintMajor > minOxlintMajor) {
    return true;
  }
  return oxlintMajor === minOxlintMajor && oxlintMinor >= minOxlintMinor;
}

function meetsTypeScript7(typescript: RepositorySignals["typescript"]): boolean {
  return typescript.major !== undefined && typescript.major >= 7;
}

export const oxlintTypeCheckWhy =
  "Oxlint's type-aware mode runs a TypeScript type checker inside the same program as linting, so it can replace a separate `tsc --noEmit` step and avoid the duplicate setup and analysis. The backend is `tsgolint` v7 (the TypeScript 7 native compiler, typescript-go) or the newer `tsrs` Rust port, which oxlint 1.92+ prefers when installed; both cover 59 of 61 typescript-eslint type-aware rules, and tsgolint benchmarks 12-18x faster than ESLint plus typescript-eslint on large TypeScript codebases. TypeScript 7.0+ is required, and some legacy tsconfig options (for example `baseUrl`) are unsupported.";

export const oxlintTypeCheckMeasurementHint =
  "Compare CI type-check wall-clock time and reported type errors before and after folding tsc --noEmit into oxlint --type-aware --type-check.";

function renderSuggestion(
  prerequisites: {
    oxlintCurrent: boolean;
    backendPresent: boolean;
    typescript7: boolean;
    minimumOxlint?: "1.51.0" | "1.92.0";
  },
  scope: "repository" | "package",
): string {
  const needs: string[] = [];
  if (!prerequisites.oxlintCurrent) {
    needs.push(
      `${scope === "package" ? "verify/upgrade" : "upgrade"} oxlint to a current release (>=${prerequisites.minimumOxlint ?? "1.51.0"}; latest recommended)`,
    );
  }
  if (!prerequisites.backendPresent) {
    needs.push(
      `${scope === "package" ? "verify/install a current backend:" : "add"} \`oxlint-tsgolint@7\` or \`tsrs\` as a dev dependency`,
    );
  }
  if (!prerequisites.typescript7) {
    needs.push(
      `${scope === "package" ? "verify/move" : "move"} to TypeScript 7.0+ and migrate tsconfig options removed in TS7 (for example \`baseUrl\`)`,
    );
  }
  const evidence =
    needs.length === 0
      ? `${scope === "package" ? "This package" : "The repository"}'s oxlint and TypeScript already meet the type-check prerequisites.`
      : `Prerequisites: ${needs.join(", and ")}.`;
  const instruction =
    scope === "package"
      ? "After verifying this package's prerequisites, identical projects/options and compiler diagnostics, fold type checking into the lint pass with `oxlint --type-aware --type-check`; only then remove the separate tsc type-check invocation."
      : "Fold type checking into the lint pass with `oxlint --type-aware --type-check` and drop the separate tsc type-check invocation.";
  return `${instruction} ${evidence}`;
}

export function oxlintTypeCheckSuggestion(repository: RepositorySignals): string {
  return renderSuggestion(
    {
      oxlintCurrent: meetsMinimumOxlint(repository.eslint),
      backendPresent: repository.eslint.hasOxlintTypeAwareBackend,
      typescript7: meetsTypeScript7(repository.typescript),
    },
    "repository",
  );
}

export function oxlintTypeCheckSuggestionForPackage(prerequisites: {
  oxlintCurrent: boolean;
  backendPresent: boolean;
  typescript7: boolean;
  minimumOxlint?: "1.51.0" | "1.92.0";
}): string {
  return renderSuggestion(prerequisites, "package");
}
