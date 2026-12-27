import { expect, test } from "bun:test";
import {
  declaredShellEnvironmentNames,
  githubEnvironmentDeclarations,
} from "../src/rules/shared/shell-environment-evidence.ts";
import { downloadCommandUrls } from "../src/rules/shared/download-command-arguments.ts";

test.each([
  ["export HELM_VERSION=3.14", ["HELM_VERSION"]],
  ["HELM_VERSION=3.14 brew install helm", ["HELM_VERSION"]],
  ["echo HELM_VERSION=3.14", []],
  ["# HELM_VERSION=3.14", []],
  ['echo "HELM_VERSION=3.14" >> "$GITHUB_ENV"', ["HELM_VERSION"]],
  ['printf "HELM_VERSION=%s\\n" 3.14 >> "${GITHUB_ENV}"', ["HELM_VERSION"]],
  ['echo "HELM_VERSION=3.14" >> "$GITHUB_OUTPUT"', []],
  ["echo 'HELM_VERSION=3.14' >> '$GITHUB_ENV'", []],
  ['echo "HELM_VERSION=3.14" 2>> "$GITHUB_ENV"', []],
  ['echo "HELM_VERSION=3.14" 1>> "$GITHUB_ENV"', ["HELM_VERSION"]],
] as const)("environment declarations are not plain logs: %s", (text, expected) => {
  expect([...declaredShellEnvironmentNames(text)]).toEqual([...expected]);
});

test.each([
  [
    '"VCPKG_BINARY_SOURCES=clear;nuget,x,readwrite" >> $Env:GITHUB_ENV',
    [["VCPKG_BINARY_SOURCES", "clear;nuget,x,readwrite"]],
  ],
  [
    'echo "VCPKG_BINARY_SOURCES=clear;filesystem,C:/cache" >> "$GITHUB_ENV"',
    [["VCPKG_BINARY_SOURCES", "clear;filesystem,C:/cache"]],
  ],
  ["echo VCPKG_BINARY_SOURCES=clear>> %GITHUB_ENV%", [["VCPKG_BINARY_SOURCES", "clear"]]],
  [
    '"VCPKG_BINARY_SOURCES=clear" | Out-File -FilePath $env:GITHUB_ENV -Append',
    [["VCPKG_BINARY_SOURCES", "clear"]],
  ],
  [
    'Add-Content -Path $env:GITHUB_ENV -Value "VCPKG_BINARY_SOURCES=clear"',
    [["VCPKG_BINARY_SOURCES", "clear"]],
  ],
  ['echo "VCPKG_BINARY_SOURCES=clear" 2>> $Env:GITHUB_ENV', []],
  ["echo 'echo \"VCPKG_BINARY_SOURCES=clear\" >> $GITHUB_ENV'", []],
  ["printf \"%s\\n\" 'VCPKG_BINARY_SOURCES=clear >> $GITHUB_ENV'", []],
  ['# "VCPKG_BINARY_SOURCES=clear" >> $Env:GITHUB_ENV', []],
  ['echo "VCPKG_BINARY_SOURCES=" >> "$GITHUB_ENV"', [["VCPKG_BINARY_SOURCES", ""]]],
  [
    `$nuget = (vcpkg fetch nuget) | Select-Object -Last 1\n& $nuget sources add -Name feed \`\n  -Source https://example.invalid/index.json\n"VCPKG_BINARY_SOURCES=clear;nuget,feed,read" >> $Env:GITHUB_ENV`,
    [["VCPKG_BINARY_SOURCES", "clear;nuget,feed,read"]],
  ],
] as const)("persisted environment declarations: %s", (text, expected) => {
  expect([...githubEnvironmentDeclarations(text)]).toEqual(
    expected.map(([name, value]) => [name, value]),
  );
});

test("download URLs exclude data/header/output options", () => {
  const url = "https://example.invalid/tool";
  expect(downloadCommandUrls(["curl", "--data", url, "https://example.invalid/api"])).toEqual([
    "https://example.invalid/api",
  ]);
  expect(downloadCommandUrls(["curl", "--header", url, "--url", url])).toEqual([url]);
  expect(downloadCommandUrls(["wget", "-O", url, "https://example.invalid/real"])).toEqual([
    "https://example.invalid/real",
  ]);
  expect(downloadCommandUrls(["curl", "--head", url])).toEqual([]);
  expect(downloadCommandUrls(["wget", "-c", url])).toEqual([url]);
  expect(downloadCommandUrls(["aria2c", "-c", url])).toEqual([url]);
});
