import { hasShellInputDocument, shellCommands } from "./command-patterns.ts";
import { shellExecutionTexts } from "./shell-execution-text.ts";

/** Options that `uv run`/`uvx` consume without a following value. */
const uvBooleanOptions = new Set([
  "--active",
  "--all-extras",
  "--all-groups",
  "--all-packages",
  "--compile-bytecode",
  "--dev",
  "--exact",
  "--frozen",
  "--gui-script",
  "--help",
  "-h",
  "--isolated",
  "--lfs",
  "--locked",
  "--managed-python",
  "--module",
  "-m",
  "--native-tls",
  "--no-active",
  "--no-binary",
  "--no-build",
  "--no-build-isolation",
  "--no-cache",
  "-n",
  "--no-config",
  "--no-default-groups",
  "--no-dev",
  "--no-editable",
  "--no-env-file",
  "--no-index",
  "--no-managed-python",
  "--no-progress",
  "--no-project",
  "--no-python-downloads",
  "--no-refresh",
  "--no-reinstall",
  "--no-require-build-hashes",
  "--no-sources",
  "--no-sync",
  "--no-workspace",
  "--offline",
  "--only-dev",
  "--quiet",
  "-q",
  "--refresh",
  "--reinstall",
  "--require-build-hashes",
  "--script",
  "-s",
  "--system-certs",
  "--upgrade",
  "-U",
  "--verbose",
  "-v",
  "--version",
  "-V",
  "--yes",
  "-y",
  "--no-install",
]);

/** Options that `uv run`/`uvx` consume together with the next word. */
const uvValueOptions = new Set([
  "--allow-insecure-host",
  "--build-constraints",
  "-b",
  "--cache-dir",
  "--color",
  "--config-file",
  "--config-setting",
  "-C",
  "--config-settings-package",
  "--constraints",
  "-c",
  "--default-index",
  "--directory",
  "--env-file",
  "--exclude-newer",
  "--exclude-newer-package",
  "--extra",
  "--extra-index-url",
  "--find-links",
  "-f",
  "--fork-strategy",
  "--from",
  "--group",
  "--index",
  "-i",
  "--index-strategy",
  "--index-url",
  "--keyring-provider",
  "--link-mode",
  "--no-binary-package",
  "--no-build-isolation-package",
  "--no-build-package",
  "--no-editable-package",
  "--no-extra",
  "--no-group",
  "--no-sources-package",
  "--only-group",
  "--overrides",
  "--package",
  "--prerelease",
  "--prerelease-package",
  "--project",
  "--python",
  "-p",
  "--python-platform",
  "--refresh-package",
  "--reinstall-package",
  "--resolution",
  "--torch-backend",
  "--upgrade-group",
  "--upgrade-package",
  "-P",
  "--with",
  "-w",
  "--with-editable",
  "--with-requirements",
]);

/** Unknown options stay unresolved instead of being guessed as flags. */
function skipUvOptions(words: string[], start: number): number {
  let index = start;
  while (index < words.length) {
    const word = words[index]!;
    if (!word.startsWith("-")) {
      return index;
    }
    if (word === "--") {
      return index + 1;
    }
    const [name, inlineValue] = word.split("=", 2);
    if (!uvBooleanOptions.has(name!) && !uvValueOptions.has(name!)) {
      return index;
    }
    index++;
    if (inlineValue === undefined && uvValueOptions.has(name!)) {
      index++;
    }
  }
  return index;
}

/** Command-position words, not tool names found in arguments or step labels. */
export function shellInvocations(text: string, unwrapTools = true): string[][] {
  if (hasShellInputDocument(text)) {
    return [];
  }
  return shellExecutionTexts(text)
    .flatMap((source) => shellCommands(source))
    .flatMap((words) => {
      let index = 0;
      while (
        ["if", "then", "elif", "else", "while", "until", "do", "!", "{"].includes(
          words[index] ?? "",
        )
      ) {
        index++;
      }
      if (words[index] === "env") {
        index++;
      }
      while (/^[A-Za-z_]\w*=/.test(words[index] ?? "")) {
        index++;
      }
      if (words[index] === "sudo") {
        index++;
        if (words[index] === "-n") {
          index++;
        }
        while (/^[A-Za-z_]\w*=/.test(words[index] ?? "")) {
          index++;
        }
      }
      while (
        ["command", "exec", "nohup", "time"].includes(words[index] ?? "") &&
        words[index + 1] &&
        !words[index + 1]!.startsWith("-")
      ) {
        index++;
      }
      const runner = words[index];
      if (!unwrapTools) {
        return words.length > index ? [words.slice(index)] : [];
      }
      if (["npx", "pnpx", "bunx", "uvx"].includes(runner ?? "")) {
        index++;
        if (runner === "uvx") {
          index = skipUvOptions(words, index);
        } else {
          while (["--yes", "-y", "--no-install", "--"].includes(words[index] ?? "")) {
            index++;
          }
        }
      } else if (
        ["pnpm", "yarn", "bun"].includes(runner ?? "") &&
        ["exec", "dlx", "run", "x"].includes(words[index + 1] ?? "")
      ) {
        index += 2;
      } else if (runner === "uv" && words[index + 1] === "run") {
        index = skipUvOptions(words, index + 2);
      } else if (runner === "npm" && words[index + 1] === "exec") {
        index += 2;
        while (["--yes", "-y", "--no", "--"].includes(words[index] ?? "")) {
          index++;
        }
      } else if (runner === "uv" && words[index + 1] === "tool" && words[index + 2] === "run") {
        index = skipUvOptions(words, index + 3);
      } else if (/^python(?:3(?:\.\d+)?)?$/.test(runner ?? "") && words[index + 1] === "-m") {
        index += 2;
      }
      const command = words.slice(index);
      return command.length && !command[0]!.startsWith("-") ? [command] : [];
    });
}

/** Display arguments are data; substitutions within them remain separate invocations. */
export function shellNonDisplayInvocations(text: string, unwrapTools = false): string[][] {
  return shellInvocations(text, unwrapTools).filter(
    ([tool]) =>
      !["echo", "printf", "/bin/echo", "/usr/bin/echo", "/bin/printf", "/usr/bin/printf"].includes(
        tool ?? "",
      ),
  );
}
