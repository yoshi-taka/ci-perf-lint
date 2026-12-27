import { expect, test } from "bun:test";
import { countGitSubmoduleEntries } from "../src/rules/shared/gitmodules.ts";
import { shouldRecommendParallelSubmoduleFetch } from "../src/rules/shared/parallel-submodule-fetch-decision.ts";

test.each([
  {
    label: "two normal entries",
    text: '[submodule "a"]\n\tpath = a\n\turl = https://example.com/a.git\n[submodule "b"]\n\tpath = b\n\turl = https://example.com/b.git\n',
    expected: 2,
  },
  {
    label: "empty and comments",
    text: '# [submodule "a"]\n; path = a\n[submodule "b"]\n\tpath = b\n',
    expected: 1,
  },
  {
    label: "CRLF and uppercase section keyword",
    text: '[Submodule "a"]\r\n\tPATH = a\r\n[submodule "b"]\r\n\tpath = b\r\n',
    expected: 2,
  },
  {
    label: "duplicate names count once",
    text: '[submodule "a"]\n\tpath = a\n[submodule "a"]\n\tpath = a2\n',
    expected: 1,
  },
  {
    label: "missing path is not counted",
    text: '[submodule "a"]\n\turl = https://example.com/a.git\n[submodule "b"]\n\tpath = b\n',
    expected: 1,
  },
  {
    label: "escaped quote in name",
    text: '[submodule "a\\"b"]\n\tpath = a\n[submodule "c"]\n\tpath = c\n',
    expected: 2,
  },
  {
    label: "other sections do not count",
    text: '[remote "origin"]\n\turl = x\n[submodule "a"]\n\tpath = a\n',
    expected: 1,
  },
  {
    label: "unnamed submodule section is ignored",
    text: "[submodule]\n\tpath = a\n",
    expected: 0,
  },
])("countGitSubmoduleEntries: $label", ({ text, expected }) => {
  expect(countGitSubmoduleEntries(text)).toBe(expected);
});

test("parallel submodule decision only requires all evidence gates", () => {
  expect(
    shouldRecommendParallelSubmoduleFetch({
      multipleSubmodules: true,
      jobEnabled: true,
      supportedHostedRunner: true,
      checkoutFetchesSubmodules: true,
      parallelFetchConfigured: false,
    }),
  ).toBe(true);
  expect(
    shouldRecommendParallelSubmoduleFetch({
      multipleSubmodules: true,
      jobEnabled: false,
      supportedHostedRunner: true,
      checkoutFetchesSubmodules: true,
      parallelFetchConfigured: false,
    }),
  ).toBe(false);
  expect(
    shouldRecommendParallelSubmoduleFetch({
      multipleSubmodules: true,
      jobEnabled: true,
      supportedHostedRunner: true,
      checkoutFetchesSubmodules: true,
      parallelFetchConfigured: true,
    }),
  ).toBe(false);
});
