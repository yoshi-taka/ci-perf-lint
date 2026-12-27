import { expect, test } from "bun:test";
import { githubEnvironmentRawValues } from "../src/rules/shared/shell-environment-evidence.ts";

test.each([
  [
    'echo "GNUMAKEFLAGS=-j$((2 * NUMBER_OF_PROCESSORS))" >> "$GITHUB_ENV"',
    { GNUMAKEFLAGS: "-j$((2 * NUMBER_OF_PROCESSORS))" },
  ],
  [
    'echo "GNUMAKEFLAGS=-sj$((1 + $(nproc)))" >> "$GITHUB_ENV" # zizmor: ignore',
    { GNUMAKEFLAGS: "-sj$((1 + $(nproc)))" },
  ],
  [
    'echo "MAKEFLAGS=-j$((1 + $(sysctl -n hw.activecpu)))" >> $GITHUB_ENV',
    { MAKEFLAGS: "-j$((1 + $(sysctl -n hw.activecpu)))" },
  ],
  ['echo "MAKEFLAGS=-j4" >> "$GITHUB_ENV"', { MAKEFLAGS: "-j4" }],
  ['echo "MAKEFLAGS=" >> "$GITHUB_ENV"', { MAKEFLAGS: "" }],
  ["printf 'MAKEFLAGS=-j%s\\n' 4 >> \"$GITHUB_ENV\"", { MAKEFLAGS: "-j4" }],
  ['printf "%s\\n" "GNUMAKEFLAGS=-sj8" >> "$GITHUB_ENV"', { GNUMAKEFLAGS: "-sj8" }],
  ['echo "MAKEFLAGS=-j4" > "$GITHUB_ENV"', { MAKEFLAGS: "-j4" }],
  ["then echo 'GNUMAKEFLAGS=-sj4' >> $GITHUB_ENV", { GNUMAKEFLAGS: "-sj4" }],
])("raw GITHUB_ENV writes: %s", (text, expected) => {
  expect(githubEnvironmentRawValues(text)).toEqual(expected);
});

test.each([
  'echo "MAKEFLAGS=-j4"',
  "echo 'echo \"MAKEFLAGS=-j4\" >> $GITHUB_ENV'",
  '# echo "MAKEFLAGS=-j4" >> $GITHUB_ENV',
  'grep "MAKEFLAGS=-j4" notes.txt',
  'echo "MAKEFLAGS=-j4" >> "$GITHUB_OUTPUT"',
  'echo "MAKEFLAGS=-j4" 2>> "$GITHUB_ENV"',
])("printed, commented or unrelated writes do not declare env: %s", (text) => {
  expect(githubEnvironmentRawValues(text)).toEqual({});
});
