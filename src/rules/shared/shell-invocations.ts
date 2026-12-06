import { hasShellInputDocument, shellCommands } from "./command-patterns.ts";
import { shellExecutionTexts } from "./shell-execution-text.ts";

/** Options that `uv run`/`uvx` consume without a following value. */
const uvBooleanOptions = new Set([
  "--active",
  "--all-extras",
  "--all-groups",
  "--all-packages",
  "--dev",
  "--exact",
  "--frozen",
  "--gui-script",
  "--isolated",
  "--locked",
  "--module",
  "-m",
  "--native-tls",
  "--no-active",
  "--no-binary",
  "--no-build",
  "--no-build-isolation",
  "--no-cache",
  "--no-config",
  "--no-default-groups",
  "--no-dev",
  "--no-env-file",
  "--no-index",
  "--no-progress",
  "--no-project",
  "--no-refresh",
  "--no-reinstall",
  "--no-sources",
  "--no-sync",
  "--no-workspace",
  "--offline",
  "--only-dev",
  "--quiet",
  "-q",
  "--refresh",
  "--reinstall",
  "--script",
  "--verbose",
  "-v",
  "--yes",
  "-y",
  "--no-install",
]);

/** Options that `uv run`/`uvx` consume together with the next word. */
const uvValueOptions = new Set([
  "--build-constraint",
  "--cache-dir",
  "--color",
  "--config-file",
  "--constraint",
  "--default-index",
  "--directory",
  "--env-file",
  "--exclude-newer",
  "--extra",
  "--extra-index-url",
  "--find-links",
  "-f",
  "--from",
  "--group",
  "--index",
  "--index-strategy",
  "--index-url",
  "--keyring-provider",
  "--link-mode",
  "--no-extra",
  "--no-group",
  "--override",
  "--package",
  "--prerelease",
  "--project",
  "--python",
  "-p",
  "--python-platform",
  "--refresh-package",
  "--reinstall-package",
  "--resolution",
  "--upgrade",
  "-U",
  "--upgrade-package",
  "-P",
  "--with",
  "--with-editable",
  "--with-requirements",
]);

/** Unknown options stay unresolved instead of being guessed as flags. */
function skipUvOptions(words: string[], start: number): number {
  let index = start;
  for (const word of words.slice(start)) {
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
