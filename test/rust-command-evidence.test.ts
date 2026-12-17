import { expect, test } from "bun:test";
import { instructionLooksCargoInstallWithoutLocked } from "../src/repository-diagnostics/dockerfile-instruction-heuristics.ts";
import { cargoCommandNeedsHistory } from "../src/rules/deep-checkout-without-need.ts";

test.each([
  ["RUN cargo install ripgrep", true],
  ["RUN cargo install --list", false],
  ["RUN cargo install --help", false],
  ["RUN cargo +nightly install ripgrep", true],
  ["RUN cargo --locked install ripgrep", false],
  ["RUN cargo install ripgrep --locked", false],
  ["RUN cargo install --path .", false],
])("cargo install lockfile evidence: %s", (instruction, expected) => {
  expect(instructionLooksCargoInstallWithoutLocked(instruction)).toBe(expected);
});

test.each([
  ["cargo build", true],
  ["CI=1 cargo build", true],
  ["cargo +nightly build", true],
  ["cargo --locked test", true],
  ["npm run build", false],
])("cargo history-dependent command: %s", (run, expected) => {
  expect(cargoCommandNeedsHistory(run)).toBe(expected);
});
