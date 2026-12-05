import { expect, test } from "bun:test";
import { readCargoProjectMetadata } from "../src/cargo-project-metadata.ts";

test("Cargo metadata ignores comment/string examples, retaining literal membership and paths", () => {
  const metadata = readCargoProjectMetadata(`
[workspace]
members = ["a", # comment with fake entry
 "b",
]
exclude = ["b"]
[package]
name = "root"
description = '''
[workspace]
members=["fake"]
[workspace.metadata.cargo-shear]
'''
[dependencies]
normal = "1"
local = { path="a", features=["x", "y"] }
inherited.workspace = true
`);
  expect(metadata?.members).toEqual(["a", "b"]);
  expect(metadata?.exclude).toEqual(["b"]);
  expect(metadata?.dependencyPaths).toEqual(["a"]);
  expect(metadata?.inheritedDependencies).toEqual(["inherited"]);
  expect(metadata?.workspaceAuditConfig).toBe(false);
});

test("target-specific and table-form dependency paths are collected without workspace-field confusion", () => {
  const metadata = readCargoProjectMetadata(`
[package]
name="a"
version.workspace=true
[target.'cfg(unix)'.build-dependencies.local]
path="../local"
[dev-dependencies]
shared={workspace=true}
`);
  expect(metadata?.packageWorkspace).toBeUndefined();
  expect(metadata?.dependencyPaths).toEqual(["../local"]);
  expect(metadata?.inheritedDependencies).toEqual(["shared"]);
});

test.each([
  "[package]\nname='a'\n[package.metadata.cargo-shear]\nignored=[]\n",
  "[package]\nname='a'\n[package.metadata]\ncargo-machete={ignored=[]}\n",
])("canonical table and inline tool metadata retain package-local scope", (text) => {
  const metadata = readCargoProjectMetadata(text);
  expect(metadata?.packageAuditConfig).toBe(true);
  expect(metadata?.workspaceAuditConfig).toBe(false);
});

test.each([
  '[workspace]\nmembers=["a"\n',
  "[workspace.members]\na=true\n",
  '[workspace]\nmembers=["a"]\n[workspace]\n',
  '[package]\nworkspace={path=".."}\n',
  '[package]\nname="a"\n[dependencies]\nlocal={path=42}\n',
  '[package]\nname="a"\n[dependencies.local.path]\nvalue="../local"\n',
  '[package]\nname="a"\n[dependencies]\nlocal={workspace=false}\n',
])("unsupported target metadata stays unknown instead of becoming a default: %s", (text) => {
  expect(readCargoProjectMetadata(text)).toBeUndefined();
});
