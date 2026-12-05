import { expect, test } from "bun:test";
import { readPythonProjectMetadata } from "../src/python-project-metadata.ts";
import { pdmBoolean, pdmStepCommands } from "../src/rules/shared/pdm-command-context.ts";
import { pdmLiteralDirectory } from "../src/rules/shared/pdm-project-config.ts";

test.each([
  ["true", true],
  ["TRUE", true],
  ["1", true],
  ["yes", true],
  ["false", false],
  ["NO", false],
  ["0", false],
  ["", false],
  ["off", "unknown"],
  ["false ", "unknown"],
  ["${{ inputs.uv }}", "unknown"],
  [null, "unknown"],
] as const)("PDM_USE_UV is interpreted conservatively: %j", (value, expected) => {
  expect(pdmBoolean(value)).toBe(expected);
});

test("PDM config opt-in parses only a real top-level boolean, not examples or nested build metadata", () => {
  expect(readPythonProjectMetadata("use_uv=true\n", true)?.pdmUseUv).toBe(true);
  expect(readPythonProjectMetadata("use_uv=false\n", true)?.pdmUseUv).toBe(false);
  expect(
    readPythonProjectMetadata('note="""\nuse_uv=true\n"""\n[tool.pdm]\nuse_uv=true\n', true)
      ?.pdmUseUv,
  ).toBeUndefined();
  expect(readPythonProjectMetadata("use_uv=true\nuse_uv=false\n", true)).toBeUndefined();
  expect(readPythonProjectMetadata('use_uv="true"\n', true)).toBeUndefined();
  expect(readPythonProjectMetadata("use_uv=[\n", true)).toBeUndefined();
  expect(readPythonProjectMetadata("[use_uv]\nvalue=true\n", true)).toBeUndefined();
  expect(readPythonProjectMetadata("use_uv.value=true\n", true)).toBeUndefined();
  // No change to general pyproject metadata interpretation without the opt-in.
  expect(readPythonProjectMetadata('use_uv="custom"\n')?.members).toEqual([]);
});

test("inline assignment on display data does not reach PDM; export lasts only in this step", () => {
  const commands = pdmStepCommands("PDM_USE_UV=true echo example\npdm install", {});
  expect(commands?.[0]?.environment.PDM_USE_UV).toBeUndefined();
  expect(
    pdmStepCommands("export PDM_USE_UV=true\npdm install", {})?.[0]?.environment.PDM_USE_UV,
  ).toBe("true");
  expect(pdmStepCommands("pdm install", {})?.[0]?.environment.PDM_USE_UV).toBeUndefined();
});

test("visible substitutions are execution, but mutation across a subshell is unknown", () => {
  expect(pdmStepCommands('echo "$(pdm install)"', {})?.[0]?.action).toBe("install");
  expect(pdmStepCommands('PDM_USE_UV=true echo "$(pdm install)"', {})).toBeUndefined();
  expect(pdmStepCommands('echo "$(cd backend && pdm install)"', {})).toBeUndefined();
  expect(pdmStepCommands("false && pdm install", {})).toBeUndefined();
  expect(pdmStepCommands("echo 'pdm install'", {})).toEqual([]);
});

test.each(["${{ matrix.path }}", "/tmp/project", "../outside", "a/../../outside"])(
  "cwd cannot fall back to root when unknown/outside: %s",
  (value) => {
    expect(pdmLiteralDirectory(value)).toBeUndefined();
  },
);
