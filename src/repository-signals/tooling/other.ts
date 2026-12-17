import type { RepositorySignals } from "../types.ts";
import type { RepositoryScanContext } from "../../repository-scan-context.ts";
import { cargoProjectIndex } from "../../cargo-projects.ts";
import { readCargoProjectMetadata } from "../../cargo-project-metadata.ts";

export async function collectElixirSignals(
  context: RepositoryScanContext,
): Promise<RepositorySignals["elixir"]> {
  const mixExsPath = context.resolve("mix.exs");
  const hasMixExs = await context.pathExists(mixExsPath);

  const toolVersionsPath = context.resolve(".tool-versions");
  const toolVersionsText = (await context.pathExists(toolVersionsPath))
    ? await context.readTextFileOrWarn(toolVersionsPath)
    : undefined;

  let hasToolVersions = false;
  let erlangVersion: string | undefined;
  let elixirVersion: string | undefined;

  if (toolVersionsText) {
    hasToolVersions = true;
    for (const line of toolVersionsText.split("\n")) {
      const trimmed = line.trim();
      const erlangMatch = trimmed.match(/^erlang\s+(\S+)/);
      if (erlangMatch) {
        erlangVersion = erlangMatch[1];
        continue;
      }
      const elixirMatch = trimmed.match(/^elixir\s+(\S+)/);
      if (elixirMatch) {
        elixirVersion = elixirMatch[1];
      }
    }
  }

  return { hasMixExs, hasToolVersions, erlangVersion, elixirVersion };
}

/** Remove TOML comments without touching `#` inside quoted strings. */
function stripTomlComments(text: string): string {
  let result = "";
  let quote: string | undefined;
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if (quote) {
      result += char;
      if (char === "\\" && quote === '"') {
        result += text[++index] ?? "";
      } else if (char === quote) {
        quote = undefined;
      }
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      result += char;
    } else if (char === "#") {
      while (index < text.length && text[index] !== "\n") {
        index++;
      }
      result += "\n";
    } else {
      result += char;
    }
  }
  return result;
}

export async function collectRustSignals(
  context: RepositoryScanContext,
  relativeDir = ".",
): Promise<RepositorySignals["rust"]> {
  const cargoTomlPath = context.resolve(relativeDir, "Cargo.toml");
  const hasCargoToml = await context.pathExists(cargoTomlPath);
  const cargoTomlText = hasCargoToml ? await context.readTextFileOrWarn(cargoTomlPath) : undefined;
  const metadata =
    cargoTomlText === undefined ? undefined : readCargoProjectMetadata(cargoTomlText);
  const workspace = metadata?.hasWorkspace
    ? await cargoProjectIndex(context).workspace(relativeDir)
    : undefined;
  const nextestConfigPresent =
    (await context.pathExists(context.resolve(relativeDir, ".config", "nextest.toml"))) ||
    (await context.pathExists(context.resolve(relativeDir, "nextest.toml")));

  return {
    hasCargoToml,
    hasWorkspace: metadata?.hasWorkspace ?? false,
    workspaceMemberCount: workspace?.packages.length,
    usesNextest:
      nextestConfigPresent || /\bnextest\b/i.test(stripTomlComments(cargoTomlText ?? "")),
  };
}
