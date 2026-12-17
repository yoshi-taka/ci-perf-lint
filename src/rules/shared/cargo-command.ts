/** Cargo global value options that may precede the subcommand. */
const cargoGlobalValueOptions = new Set(["--color", "-Z", "--config", "--target-dir"]);

/**
 * Words after `cargo` and its global/toolchain prefixes.
 * `cargo +nightly --locked build` -> `["build"]`.
 */
export function cargoCommandWords(words: readonly string[]): string[] | undefined {
  if (words[0] !== "cargo") {
    return undefined;
  }
  let index = 1;
  while (index < words.length) {
    const word = words[index]!;
    if (word.startsWith("+")) {
      index++;
      continue;
    }
    if (!word.startsWith("-")) {
      break;
    }
    index += cargoGlobalValueOptions.has(word) ? 2 : 1;
  }
  return words.slice(index);
}
