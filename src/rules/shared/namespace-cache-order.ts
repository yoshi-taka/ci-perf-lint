import type { WorkflowStep } from "../../workflow.ts";
import { shellInvocations } from "./shell-invocations.ts";

export function usesNamespaceCacheAction(step: WorkflowStep): boolean {
  return /^namespacelabs\/nscloud-cache-action@/i.test(step.uses ?? "");
}

export function usesCheckoutAction(step: WorkflowStep): boolean {
  return /^(?:actions\/checkout|namespacelabs\/nscloud-checkout-action|namespace-actions\/code-checkout)@/i.test(
    step.uses ?? "",
  );
}

function asStrings(value: unknown): string[] {
  if (typeof value === "string") {
    return value
      .split(/[\r\n,]/)
      .map((entry) => entry.trim())
      .filter(Boolean);
  }
  if (Array.isArray(value)) {
    return value.filter(
      (entry): entry is string => typeof entry === "string" && entry.trim().length > 0,
    );
  }
  return [];
}

function cachePresets(step: WorkflowStep): string[] {
  return asStrings(step.with?.cache).map((entry) => entry.toLowerCase());
}

function cachePaths(step: WorkflowStep): string[] {
  return asStrings(step.with?.path);
}

function normalizePath(value: string): string {
  return value
    .trim()
    .replace(/^["']|["']$/g, "")
    .replace(/\/+$/, "")
    .toLowerCase();
}

function isWorkspaceLocalPath(value: string): boolean {
  if (value.includes("${{") && !value.startsWith("${{ github.workspace }}")) {
    return false;
  }
  let path = value.trim().replace(/^["']|["']$/g, "");
  const fromWorkspaceExpression = /^\$\{\{\s*github\.workspace\s*\}\}/i.test(path);
  const fromGithubWorkspace = /^\$GITHUB_WORKSPACE\b/i.test(path);
  path = path
    .replace(/^\$\{\{\s*github\.workspace\s*\}\}/i, "")
    .replace(/^\$GITHUB_WORKSPACE\b/i, "");
  if (fromWorkspaceExpression || fromGithubWorkspace) {
    path = path.replace(/^\/+/, "");
  }
  if (path.startsWith("/") || path.startsWith("~") || path.startsWith("$HOME")) {
    return false;
  }
  return path.length > 0;
}

/** Workspace-local paths a checkout step could wipe. Preset-only paths are excluded. */
export function workspaceLocalCachePaths(step: WorkflowStep): string[] {
  return [...cachePaths(step), ...presetWorkspacePaths(step)].filter(isWorkspaceLocalPath);
}

const presetWorkspacePathsByMode: Record<string, readonly string[]> = {
  cocoapods: ["./Pods"],
  swiftpm: ["./.build"],
};

function presetWorkspacePaths(step: WorkflowStep): string[] {
  return cachePresets(step).flatMap((mode) => [...(presetWorkspacePathsByMode[mode] ?? [])]);
}

/** A checkout with no path wipes the workspace root; an explicit path wipes only that subtree. */
export function checkoutWipesPath(checkout: WorkflowStep, cachedPath: string): boolean {
  const checkoutPath = asStrings(checkout.with?.path)[0];
  if (checkoutPath === undefined || checkoutPath === "") {
    return true;
  }
  if (checkoutPath.includes("${{") && checkoutPath !== "${{ github.workspace }}") {
    return false;
  }
  const root = normalizePath(checkoutPath.replace(/^\$\{\{\s*github\.workspace\s*\}\}/i, ""));
  if (root === "." || root === "") {
    return true;
  }
  const target = normalizePath(cachedPath.replace(/^\$\{\{\s*github\.workspace\s*\}\}/i, ""));
  return target === root || target.startsWith(`${root}/`);
}

export type Toolchain =
  | "node"
  | "pnpm"
  | "yarn"
  | "bun"
  | "go"
  | "rust"
  | "python"
  | "poetry"
  | "uv"
  | "java"
  | "ruby"
  | "php"
  | "deno"
  | "golangci-lint";

/** Presets that require a toolchain before the cache action. nix/mise are intentionally absent: docs require the opposite order. */
const presetToolchains: Partial<Record<string, Toolchain>> = {
  npm: "node",
  pnpm: "pnpm",
  yarn: "yarn",
  bun: "bun",
  go: "go",
  python: "python",
  poetry: "poetry",
  uv: "uv",
  gradle: "java",
  maven: "java",
  ruby: "ruby",
  composer: "php",
  deno: "deno",
  "golangci-lint": "golangci-lint",
};

export function requiredToolchains(step: WorkflowStep): Toolchain[] {
  return [
    ...new Set(
      cachePresets(step)
        .map((mode) => presetToolchains[mode])
        .filter((toolchain): toolchain is Toolchain => toolchain !== undefined),
    ),
  ];
}

const setupActionToolchains: [RegExp, Toolchain][] = [
  [/^actions\/setup-node@/i, "node"],
  [/^pnpm\/action-setup@/i, "pnpm"],
  [/^oven-sh\/setup-bun@/i, "bun"],
  [/^actions\/setup-go@/i, "go"],
  [/^actions-rust-lang\/setup-rust-toolchain@/i, "rust"],
  [/^dtolnay\/rust-toolchain@/i, "rust"],
  [/^actions\/setup-python@/i, "python"],
  [/^astral-sh\/setup-uv@/i, "uv"],
  [/^actions\/setup-java@/i, "java"],
  [/^gradle\/actions\/setup-gradle@/i, "java"],
  [/^ruby\/setup-ruby@/i, "ruby"],
  [/^shivammathur\/setup-php@/i, "php"],
  [/^denoland\/setup-deno@/i, "deno"],
  [/^golangci\/golangci-lint-action@/i, "golangci-lint"],
];

export function setupToolchains(step: WorkflowStep): Toolchain[] {
  const tools = new Set<Toolchain>();
  const uses = step.uses ?? "";
  for (const [pattern, toolchain] of setupActionToolchains) {
    if (pattern.test(uses)) {
      tools.add(toolchain);
    }
  }
  for (const words of shellInvocations(step.run ?? "")) {
    const [first, second] = words;
    if (first === "corepack" && second === "enable") {
      tools.add("yarn");
      tools.add("pnpm");
    }
    if (
      (first === "rustup" && ["toolchain", "default", "init"].includes(second ?? "")) ||
      first === "rustup-init" ||
      (first === "curl" && second === "rustup")
    ) {
      tools.add("rust");
    }
    if (first === "pipx" && second === "install" && words.includes("poetry")) {
      tools.add("poetry");
    }
    if (first === "pip" && second === "install" && words.includes("poetry")) {
      tools.add("poetry");
    }
  }
  if (/^jdx\/mise-action@/i.test(uses)) {
    tools.add("node");
    tools.add("pnpm");
    tools.add("yarn");
    tools.add("go");
    tools.add("rust");
    tools.add("python");
    tools.add("uv");
  }
  return [...tools];
}

export type DependencyFamily =
  "npm" | "pnpm" | "yarn" | "bun" | "go" | "rust" | "python" | "java" | "ruby" | "php";

const presetFamilies: Partial<Record<string, DependencyFamily>> = {
  npm: "npm",
  pnpm: "pnpm",
  yarn: "yarn",
  bun: "bun",
  go: "go",
  rust: "rust",
  python: "python",
  poetry: "python",
  uv: "python",
  gradle: "java",
  maven: "java",
  ruby: "ruby",
  composer: "php",
};

export function cacheFamilies(step: WorkflowStep): DependencyFamily[] {
  return [
    ...new Set(
      cachePresets(step)
        .map((mode) => presetFamilies[mode])
        .filter((family): family is DependencyFamily => family !== undefined),
    ),
  ];
}

const installCommands: Record<string, readonly string[]> = {
  npm: ["npm ci", "npm install", "npm i"],
  pnpm: ["pnpm install", "pnpm i", "pnpm add"],
  yarn: ["yarn install", "yarn add"],
  bun: ["bun install", "bun add"],
  go: ["go mod download", "go get"],
  rust: ["cargo fetch"],
  python: ["pip install", "pip3 install", "poetry install", "uv sync", "uv pip install"],
  java: ["./gradlew build", "gradle build", "mvn dependency:go-offline"],
  ruby: ["bundle install", "bundler install"],
  php: ["composer install"],
};

export function installedFamilies(step: WorkflowStep): DependencyFamily[] {
  const cmd = (step.run ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  const found = new Set<DependencyFamily>();
  for (const [family, commands] of Object.entries(installCommands)) {
    if (commands.some((entry) => cmd.includes(entry))) {
      found.add(family as DependencyFamily);
    }
  }
  for (const words of shellInvocations(step.run ?? "")) {
    const [first, second] = words;
    if (first === "npm" && ["ci", "install", "i"].includes(second ?? "")) {
      found.add("npm");
    }
    if (first === "pnpm" && ["install", "i", "add"].includes(second ?? "")) {
      found.add("pnpm");
    }
    if (first === "yarn" && ["install", "add"].includes(second ?? "")) {
      found.add("yarn");
    }
    if (first === "bun" && ["install", "add"].includes(second ?? "")) {
      found.add("bun");
    }
    if (first === "go" && second === "mod" && words[2] === "download") {
      found.add("go");
    }
    if (first === "cargo" && second === "fetch") {
      found.add("rust");
    }
    if (["pip", "pip3"].includes(first ?? "") && second === "install") {
      found.add("python");
    }
    if (first === "bundle" && second === "install") {
      found.add("ruby");
    }
    if (first === "composer" && second === "install") {
      found.add("php");
    }
    if (first === "uv" && ["sync", "pip"].includes(second ?? "")) {
      found.add("python");
    }
  }
  return [...found];
}
