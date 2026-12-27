import { describe, expect, test } from "bun:test";
import {
  collectMakeBuildCommands,
  makeNeedsParallelControl,
  textRunsUntunedMake,
} from "../src/rules/shared/make-build-commands.ts";

describe("Make/CMake parallel argument boundaries", () => {
  test.each([
    ["make build", [true]],
    ["gmake build", [true]],
    ["make build && echo --jobs=4", [true]],
    ["make build # -j4", [true]],
    ['make -f "serial -j4.mk" build', [true]],
    ["make -fj4.mk build", [true]],
    ["make -I include build", [true]],
    ["make FLAG=-j4 build", [true]],
    ["make -- -j4", [true]],
    ["make -j4 build", [false]],
    ["make -kj4 build", [false]],
    ["make -j 4 build", [false]],
    ["make -j build", [false]],
    ["make --jobs=4 build", [false]],
    ["make --jobs 4 build", [false]],
    ["make -j$(nproc) build", []],
    ["make -C $(pwd) -j4 build", []],
    ["cmake --build $(pwd) --parallel", []],
    ["export MAKEFLAGS=$(guess)\nmake build", []],
    ["echo $(pwd) && make build", [true]],
    ["make build && make -j4 test", [true, false]],
    ["make -j4 build && make test", [false, true]],
    ["MAKEFLAGS=-j4 make build && make test", [false, true]],
    ["export MAKEFLAGS=-j4\nmake build", [false]],
    ["export MAKEFLAGS=-j4\nunset MAKEFLAGS\nmake build", [true]],
    ["make --help", [false]],
    ["make -n build", [false]],
    ["make -q build || make build", [false, true]],
    ["cmake --build build", [true]],
    ["cmake --build build && echo --parallel", [true]],
    ['cmake --build build --target "serial -j4 target"', [true]],
    ["cmake --build build --parallel", [false]],
    ["cmake --build build --parallel=4", [false]],
    ["cmake --build build -j4", [false]],
    ["cmake --build build -- -j4", [false]],
    ["cmake --build --preset release", [false]],
    ["echo 'make build'", []],
    ["echo 'cmake --build build'", []],
    ["cat <<EOF\nmake build\nEOF", []],
    ["if false; then\nexport MAKEFLAGS=-j4\nfi\nmake build", []],
  ] as const)("%s", (text, expected) => {
    expect(
      collectMakeBuildCommands(text)
        .filter((command) => command.kind !== "cmake-configure")
        .map((command) => command.needsParallel),
    ).toEqual([...expected]);
  });
  test.each([
    ["make build", { MAKEFLAGS: "--jobs=4" }, false],
    ["make build", { MAKEFLAGS: "j4" }, false],
    ["make build", { MAKEFLAGS: "-s" }, true],
    ["make build", { CMAKE_BUILD_PARALLEL_LEVEL: "4" }, true],
    ["cmake --build build", { MAKEFLAGS: "-j4" }, true],
    ["cmake --build build", { CMAKE_BUILD_PARALLEL_LEVEL: "4" }, false],
    ["cmake --build build", { CMAKE_BUILD_PARALLEL_LEVEL: "" }, true],
    ["MAKEFLAGS= make build", { MAKEFLAGS: "-j4" }, true],
  ] as const)("tool-specific environment: %s %j", (text, env, expected) => {
    expect(collectMakeBuildCommands(text, env)[0]?.needsParallel).toBe(expected);
  });
  test("Make directory options do not become target names", () => {
    expect(collectMakeBuildCommands("make -C app -I include target")[0]?.targets).toEqual([
      "target",
    ]);
    expect(collectMakeBuildCommands('make -f "other file.mk" target')[0]?.makefile).toBe(
      "other file.mk",
    );
    expect(collectMakeBuildCommands("make -C app -C src target")[0]?.directory).toBe("app/src");
  });
  test("configure state stays associated with its build directory", () => {
    const configure = collectMakeBuildCommands('cmake -S . -B out -G "Ninja Multi-Config"')[0];
    expect(configure?.directory).toBe("out");
    expect(configure?.generator).toBe("Ninja Multi-Config");
  });
  test("repository Make checks cannot borrow flags from another command", () => {
    expect(textRunsUntunedMake("make build && echo --jobs=4")).toBe(true);
    expect(textRunsUntunedMake("env MAKEFLAGS=-j4 make build")).toBe(false);
  });
});

describe("GNUMAKEFLAGS and Make parallel environment precedence", () => {
  test.each([
    ["-sj4", false],
    ["sj4", false],
    ["-j4", false],
    ["-j 4", false],
    ["-j", false],
    ["--jobs=4", false],
    ["--jobs 4", false],
    ["-s -j4", false],
    ["-s", true],
    ["", true],
  ] as const)("GNUMAKEFLAGS %j needsParallel=%s", (value, needsParallel) => {
    expect(collectMakeBuildCommands("make build", { GNUMAKEFLAGS: value })[0]?.needsParallel).toBe(
      needsParallel,
    );
  });
  test.each([
    [{ MAKEFLAGS: "-j4", GNUMAKEFLAGS: "" }, false],
    [{ MAKEFLAGS: "", GNUMAKEFLAGS: "-sj4" }, false],
    [{ MAKEFLAGS: "-s", GNUMAKEFLAGS: "-sj4" }, false],
    [{ MAKEFLAGS: "-j4", GNUMAKEFLAGS: "-s" }, false],
    [{ MAKEFLAGS: "-s", GNUMAKEFLAGS: "-s" }, true],
    [{ MAKEFLAGS: "-j4" }, false],
    [{ GNUMAKEFLAGS: "-j$((1 + $(nproc)))" }, false],
  ] as const)("combined environment %j", (environment, expected) => {
    expect(collectMakeBuildCommands("make build", environment)[0]?.needsParallel).toBe(expected);
  });
  test.each([
    ["GNUMAKEFLAGS=-sj4 make build", false],
    ["env GNUMAKEFLAGS=-sj4 make build", false],
    ["export GNUMAKEFLAGS=-sj4\nmake build", false],
    ["GNUMAKEFLAGS=-s make build", true],
    ["export GNUMAKEFLAGS=-sj4\nexport GNUMAKEFLAGS=\nmake build", true],
  ] as const)("command-local GNUMAKEFLAGS: %s", (text, needsParallel) => {
    expect(collectMakeBuildCommands(text)[0]?.needsParallel).toBe(needsParallel);
  });
  test.each([
    [true, false, false, false],
    [false, true, false, false],
    [false, false, true, false],
    [false, false, false, true],
    [true, true, true, false],
  ] as const)(
    "makeNeedsParallelControl(%s, %s, %s) = %s",
    (commandParallel, makeFlagsParallel, gnuMakeFlagsParallel, expected) => {
      expect(
        makeNeedsParallelControl({ commandParallel, makeFlagsParallel, gnuMakeFlagsParallel }),
      ).toBe(expected);
    },
  );
});
