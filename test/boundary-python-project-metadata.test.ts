import { expect, test } from "bun:test";
import { readPythonProjectMetadata } from "../src/python-project-metadata.ts";

test("reads multiline workspace arrays, comments and a literal project requirement", () => {
  const value = readPythonProjectMetadata(
    [
      "[project]",
      'name = "root"',
      'requires-python = ">=3.9,<3.11"',
      "[tool.uv.workspace]",
      "members = [",
      '  "packages/*", # comment',
      "  'apps/{a,b}',",
      "]",
      'exclude = ["packages/old"]',
    ].join("\r\n"),
  );
  expect(value).toEqual({
    projectName: "root",
    members: ["packages/*", "apps/{a,b}"],
    exclude: ["packages/old"],
    managed: true,
    requiresPython: { value: ">=3.9,<3.11", line: 3 },
  });
});

test("multiline descriptions and comments cannot inject workspace/version declarations", () => {
  const value = readPythonProjectMetadata(`[project]
name = "example"
description = '''
[tool.uv.workspace]
members = ["fake/*"]
requires-python = "==3.10"
'''
# requires-python = "==3.9"
requires-python = ">=3.12"
`);
  expect(value?.members).toEqual([]);
  expect(value?.requiresPython).toEqual({ value: ">=3.12", line: 9 });
});

test("quoted and dotted TOML keys are distinct; unrelated dotted plugin names remain valid", () => {
  const value = readPythonProjectMetadata(`"tool.uv.workspace.members" = ["fake/*"]
"project.requires-python" = "==3.9"
project.name = "app"
project.requires-python = ">=3.12"
[project.entry-points."my.plugin"]
name = "example:main"
["tool"."uv"."workspace"]
"members" = ["packages/*"]
`);
  expect(value?.members).toEqual(["packages/*"]);
  expect(value?.projectName).toBe("app");
  expect(value?.requiresPython).toEqual({ value: ">=3.12", line: 4 });
});

test("skips general inline/array values without treating their keys as metadata", () => {
  const value = readPythonProjectMetadata(`[project]
name = "app"
authors = [{name = "test", email = "test@example.invalid"}]
dependencies = ["package>=1", "literal[brackets]"]
[[tool.uv.index]]
name = "internal"
url = "https://example.invalid/"
[tool.uv.workspace]
members = ["packages/\\u0061pp"]
`);
  expect(value?.members).toEqual(["packages/app"]);
});

test.each([
  "[tool.uv.workspace]\nmembers = [5]\n",
  '[tool.uv.workspace]\nmembers = ["x", "y"\n',
  '[tool.uv.workspace]\nmembers = ["x"]\nmembers = ["y"]\n',
  '[tool.uv.workspace]\nmembers = ["x"]\n[tool.uv.workspace]\nexclude=[]\n',
  '[tool.uv]\nworkspace = { members = ["x"] }\n',
  'tool = {uv = {workspace = {members = ["x"]}}}\n',
  '[project]\nname="app"\nrequires-python = ["==3.10"]\n',
  '[project]\nname="app"\ndescription = "unclosed\n',
  "[[tool.uv.workspace]]\nmembers=[]\n",
  '[tool.uv.workspace]\nmembers = ["packages/\\U00000061"]\n',
  " ".repeat(262145),
])("unsupported/invalid targeted metadata remains unknown: %j", (source) => {
  expect(readPythonProjectMetadata(source)).toBeUndefined();
});

test("managed=false is explicit, not inferred from strings", () => {
  expect(readPythonProjectMetadata("[tool.uv]\nmanaged = false\n")?.managed).toBe(false);
  expect(readPythonProjectMetadata('[tool.uv]\nmanaged = "false"\n')).toBeUndefined();
});
