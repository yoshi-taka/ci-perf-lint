import type { WorkflowStep } from "../../workflow.ts";
import { toolInvocations, invocationOperands } from "./tool-command-evidence.ts";

interface PackageProfileSpec {
  buildRelated?: boolean;
  executables?: string[];
  modules?: string[];
  libraries?: string[];
  configure?: string[];
  headers?: string[];
}

interface PackageProfile {
  buildRelated: boolean;
  devLibrary: boolean;
  executables: Set<string>;
  modules: Set<string>;
  libraries: Set<string>;
  configure: Set<string>;
  headers: Set<string>;
}

export interface PackageUsageEvidence {
  directUse: boolean;
  packageBuildRelated: boolean;
  buildActivity: boolean;
  opaqueBuildActivity: boolean;
}

/**
 * Flag only when no visible use exists and no opaque build context could
 * consume the package. Build/development dependencies are allowed to rely on
 * build scripts; ordinary CLI packages still need direct execution evidence.
 */
export function shouldFlagUnusedInstalledPackage(evidence: PackageUsageEvidence): boolean {
  if (evidence.directUse) {
    return false;
  }
  if (evidence.opaqueBuildActivity) {
    return false;
  }
  return !(evidence.packageBuildRelated && evidence.buildActivity);
}

const DEV_LIBRARY: PackageProfileSpec = {
  buildRelated: true,
  modules: ["yaml-0.1", "yaml"],
  libraries: ["yaml", "yaml-0.1"],
  configure: ["yaml", "libyaml"],
  headers: ["yaml.h"],
};

const OPENSSL_DEV: PackageProfileSpec = {
  buildRelated: true,
  modules: ["openssl", "libssl", "libcrypto"],
  libraries: ["ssl", "crypto"],
  configure: ["openssl", "ssl", "libssl"],
  headers: ["openssl/ssl.h", "openssl/crypto.h", "openssl/evp.h"],
};

const ZLIB_DEV: PackageProfileSpec = {
  buildRelated: true,
  modules: ["zlib"],
  libraries: ["z", "zlib"],
  configure: ["zlib"],
  headers: ["zlib.h"],
};

const FFI_DEV: PackageProfileSpec = {
  buildRelated: true,
  modules: ["libffi", "ffi"],
  libraries: ["ffi"],
  configure: ["libffi", "ffi"],
  headers: ["ffi.h", "ffi/ffi.h"],
};

const XML2_DEV: PackageProfileSpec = {
  buildRelated: true,
  modules: ["libxml-2.0"],
  libraries: ["xml2"],
  configure: ["libxml2", "xml2"],
  headers: ["libxml/parser.h", "libxml/tree.h"],
};

const READLINE_DEV: PackageProfileSpec = {
  buildRelated: true,
  modules: ["readline"],
  libraries: ["readline"],
  configure: ["readline"],
  headers: ["readline/readline.h"],
};

const NCURSES_DEV: PackageProfileSpec = {
  buildRelated: true,
  modules: ["ncurses", "ncursesw", "tinfo"],
  libraries: ["ncurses", "ncursesw", "tinfo"],
  configure: ["ncurses", "ncursesw", "tinfo"],
  headers: ["curses.h", "ncurses.h"],
};

const CURL_DEV: PackageProfileSpec = {
  buildRelated: true,
  modules: ["libcurl"],
  libraries: ["curl"],
  configure: ["curl", "libcurl"],
  headers: ["curl/curl.h"],
};

const SQLITE_DEV: PackageProfileSpec = {
  buildRelated: true,
  modules: ["sqlite3"],
  libraries: ["sqlite3"],
  configure: ["sqlite3"],
  headers: ["sqlite3.h"],
};

const GMP_DEV: PackageProfileSpec = {
  buildRelated: true,
  modules: ["gmp"],
  libraries: ["gmp"],
  configure: ["gmp"],
  headers: ["gmp.h"],
};

const ZSTD_DEV: PackageProfileSpec = {
  buildRelated: true,
  modules: ["libzstd"],
  libraries: ["zstd"],
  configure: ["zstd"],
  headers: ["zstd.h"],
};

const BZIP2_DEV: PackageProfileSpec = {
  buildRelated: true,
  modules: ["bzip2"],
  libraries: ["bz2"],
  configure: ["bzip2", "bz2"],
  headers: ["bzlib.h"],
};

const LZMA_DEV: PackageProfileSpec = {
  buildRelated: true,
  modules: ["liblzma"],
  libraries: ["lzma"],
  configure: ["lzma"],
  headers: ["lzma.h"],
};

const PCRE2_DEV: PackageProfileSpec = {
  buildRelated: true,
  modules: ["libpcre2-8"],
  libraries: ["pcre2-8"],
  configure: ["pcre2"],
  headers: ["pcre2.h"],
};

const FUSE_DEV: PackageProfileSpec = {
  buildRelated: true,
  modules: ["fuse3", "fuse"],
  libraries: ["fuse3", "fuse"],
  configure: ["fuse", "fuse3"],
  headers: ["fuse.h", "fuse3/fuse.h"],
};

const ELF_DEV: PackageProfileSpec = {
  buildRelated: true,
  modules: ["libelf"],
  libraries: ["elf"],
  configure: ["libelf", "elf"],
  headers: ["libelf.h", "gelf.h"],
};

const UUID_DEV: PackageProfileSpec = {
  buildRelated: true,
  modules: ["uuid"],
  libraries: ["uuid"],
  configure: ["uuid"],
  headers: ["uuid/uuid.h"],
};

const EXPAT_DEV: PackageProfileSpec = {
  buildRelated: true,
  modules: ["expat"],
  libraries: ["expat"],
  configure: ["expat"],
  headers: ["expat.h"],
};

const ICU_DEV: PackageProfileSpec = {
  buildRelated: true,
  modules: ["icu-i18n", "icu-uc"],
  libraries: ["icuuc", "icui18n"],
  configure: ["icu"],
  headers: ["unicode/utypes.h"],
};

const AIO_DEV: PackageProfileSpec = {
  buildRelated: true,
  modules: ["libaio"],
  libraries: ["aio"],
  configure: ["libaio", "aio"],
  headers: ["libaio.h"],
};

const URING_DEV: PackageProfileSpec = {
  buildRelated: true,
  modules: ["liburing"],
  libraries: ["uring"],
  configure: ["liburing", "uring"],
  headers: ["liburing.h"],
};

const CAP_DEV: PackageProfileSpec = {
  buildRelated: true,
  modules: ["libcap"],
  libraries: ["cap"],
  configure: ["libcap", "cap"],
  headers: ["sys/capability.h"],
};

const PACKAGE_PROFILES: Record<string, PackageProfileSpec> = {
  "libyaml-devel": DEV_LIBRARY,
  "libyaml-dev": DEV_LIBRARY,
  "yaml-devel": DEV_LIBRARY,
  "openssl-devel": OPENSSL_DEV,
  "libssl-dev": OPENSSL_DEV,
  "libssl3-dev": OPENSSL_DEV,
  "libssl1.1-dev": OPENSSL_DEV,
  "zlib1g-dev": ZLIB_DEV,
  "zlib-devel": ZLIB_DEV,
  "zlib-dev": ZLIB_DEV,
  "libffi-devel": FFI_DEV,
  "libffi-dev": FFI_DEV,
  "libxml2-devel": XML2_DEV,
  "libxml2-dev": XML2_DEV,
  "readline-devel": READLINE_DEV,
  "libreadline-dev": READLINE_DEV,
  "libreadline6-dev": READLINE_DEV,
  "ncurses-devel": NCURSES_DEV,
  "libncurses-dev": NCURSES_DEV,
  "libncurses5-dev": NCURSES_DEV,
  "libncursesw5-dev": NCURSES_DEV,
  "libcurl4-openssl-dev": CURL_DEV,
  "libcurl4-gnutls-dev": CURL_DEV,
  "libcurl-devel": CURL_DEV,
  "libcurl-dev": CURL_DEV,
  "sqlite-devel": SQLITE_DEV,
  "libsqlite3-dev": SQLITE_DEV,
  "gmp-devel": GMP_DEV,
  "libgmp-dev": GMP_DEV,
  "libzstd-dev": ZSTD_DEV,
  "libzstd-devel": ZSTD_DEV,
  "zstd-devel": ZSTD_DEV,
  "libbz2-dev": BZIP2_DEV,
  "bzip2-devel": BZIP2_DEV,
  "liblzma-dev": LZMA_DEV,
  "xz-devel": LZMA_DEV,
  "libpcre2-dev": PCRE2_DEV,
  "pcre2-devel": PCRE2_DEV,
  "libfuse3-dev": FUSE_DEV,
  "fuse3-devel": FUSE_DEV,
  "fuse-devel": FUSE_DEV,
  "libelf-dev": ELF_DEV,
  "elfutils-libelf-devel": ELF_DEV,
  "uuid-dev": UUID_DEV,
  "libuuid-devel": UUID_DEV,
  "libexpat1-dev": EXPAT_DEV,
  "expat-devel": EXPAT_DEV,
  "libicu-dev": ICU_DEV,
  "libicu-devel": ICU_DEV,
  "libaio-dev": AIO_DEV,
  "libaio-devel": AIO_DEV,
  "liburing-dev": URING_DEV,
  "liburing-devel": URING_DEV,
  "libcap-dev": CAP_DEV,
  "libcap-devel": CAP_DEV,
  gcc: {
    buildRelated: true,
    executables: ["gcc", "cc"],
    configure: ["gcc"],
  },
  "gcc-c++": { buildRelated: true, executables: ["g++", "c++"] },
  "g++": { buildRelated: true, executables: ["g++", "c++"] },
  "gcc-g++": { buildRelated: true, executables: ["g++", "c++", "gcc", "cc"] },
  "gcc-core": { buildRelated: true, executables: ["gcc", "cc"], configure: ["gcc"] },
  clang: { buildRelated: true, executables: ["clang", "clang++", "clang-cpp"] },
  "build-essential": {
    buildRelated: true,
    executables: ["make", "gcc", "g++", "cc", "c++"],
    configure: ["gcc"],
  },
  "build-base": {
    buildRelated: true,
    executables: ["make", "gcc", "g++", "cc", "c++"],
    configure: ["gcc"],
  },
  "alpine-sdk": {
    buildRelated: true,
    executables: ["make", "gcc", "g++", "cc", "c++"],
    configure: ["gcc"],
  },
  "base-devel": {
    buildRelated: true,
    executables: ["make", "gcc", "g++", "cc", "c++"],
    configure: ["gcc"],
  },
  "libc6-dev": { buildRelated: true },
  "libc-dev": { buildRelated: true },
  "musl-dev": { buildRelated: true },
  binutils: {
    buildRelated: true,
    executables: [
      "ld",
      "as",
      "ar",
      "ranlib",
      "objcopy",
      "objdump",
      "readelf",
      "nm",
      "strip",
      "strings",
      "size",
      "addr2line",
      "c++filt",
    ],
  },
  make: { buildRelated: true, executables: ["make", "gmake"] },
  gmake: { buildRelated: true, executables: ["make", "gmake"] },
  cmake: { buildRelated: true, executables: ["cmake", "ctest", "cpack"] },
  "ninja-build": { buildRelated: true, executables: ["ninja"] },
  ninja: { buildRelated: true, executables: ["ninja"] },
  meson: { buildRelated: true, executables: ["meson"] },
  "pkg-config": { buildRelated: true, executables: ["pkg-config", "pkgconf"] },
  pkgconf: { buildRelated: true, executables: ["pkg-config", "pkgconf"] },
  "pkgconf-pkg-config": { buildRelated: true, executables: ["pkg-config", "pkgconf"] },
  autoconf: {
    buildRelated: true,
    executables: ["autoconf", "autoheader", "autom4te", "autoreconf", "autoscan", "ifnames"],
  },
  automake: { buildRelated: true, executables: ["automake", "aclocal"] },
  libtool: { buildRelated: true, executables: ["libtool", "libtoolize"] },
  bison: { buildRelated: true, executables: ["bison", "yacc"] },
  flex: { buildRelated: true, executables: ["flex", "lex"] },
  m4: { buildRelated: true, executables: ["m4"] },
  ruby: { buildRelated: true, executables: ["ruby"] },
  "ruby-dev": { buildRelated: true },
  "ruby-devel": { buildRelated: true },
  python3: { buildRelated: true, executables: ["python3", "python"] },
  "python3-dev": { buildRelated: true },
  "python3-devel": { buildRelated: true },
  nodejs: { buildRelated: true, executables: ["node", "nodejs"] },
  perl: { buildRelated: true, executables: ["perl"] },
  git: { executables: ["git"] },
  curl: { executables: ["curl"] },
  jq: { executables: ["jq"] },
  zip: { executables: ["zip"] },
  gh: { executables: ["gh"] },
  openssl: { executables: ["openssl"] },
  "procps-ng": {
    executables: ["ps", "pgrep", "pkill", "top", "vmstat", "sysctl", "watch", "free", "slabtop"],
  },
  procps: {
    executables: ["ps", "pgrep", "pkill", "top", "vmstat", "sysctl", "watch", "free", "slabtop"],
  },
  "shadow-utils": {
    executables: [
      "useradd",
      "usermod",
      "userdel",
      "groupadd",
      "groupmod",
      "groupdel",
      "passwd",
      "chage",
      "newgrp",
      "sg",
    ],
  },
  shadow: {
    executables: [
      "useradd",
      "usermod",
      "userdel",
      "groupadd",
      "groupmod",
      "groupdel",
      "passwd",
      "chage",
      "newgrp",
      "sg",
    ],
  },
  "util-linux": {
    executables: [
      "lsblk",
      "mount",
      "umount",
      "findmnt",
      "blkid",
      "taskset",
      "setsid",
      "flock",
      "unshare",
      "nsenter",
      "su",
      "runuser",
      "script",
      "column",
      "rev",
      "hexdump",
      "logger",
    ],
  },
  time: { executables: ["time"] },
  strace: { executables: ["strace"] },
  ripgrep: { executables: ["rg"] },
  "fd-find": { executables: ["fd", "fdfind"] },
  gawk: { executables: ["gawk", "awk"] },
  mawk: { executables: ["mawk", "awk"] },
};

const DEV_SUFFIX = /(?:-devel|-dev|-headers?)$/;

function packageKey(packageName: string): string {
  return packageName.toLowerCase().split(":")[0]!.split("=")[0]!;
}

function profileFromSpec(
  key: string,
  spec: PackageProfileSpec,
  devLibrary: boolean,
): PackageProfile {
  const executables = new Set(
    [key, ...(spec.executables ?? [])].map((value) => value.toLowerCase()),
  );
  return {
    buildRelated: spec.buildRelated ?? false,
    devLibrary,
    executables,
    modules: new Set((spec.modules ?? []).map((value) => value.toLowerCase())),
    libraries: new Set((spec.libraries ?? []).map((value) => value.toLowerCase())),
    configure: new Set((spec.configure ?? []).map((value) => value.toLowerCase())),
    headers: new Set((spec.headers ?? []).map((value) => value.toLowerCase())),
  };
}

function derivedDevProfile(key: string): PackageProfile | undefined {
  if (!DEV_SUFFIX.test(key)) {
    return undefined;
  }
  const base = key.replace(DEV_SUFFIX, "");
  const names = new Set<string>([base]);
  if (base.startsWith("lib") && base.length > 3) {
    names.add(base.slice(3));
  }
  for (const name of [...names]) {
    const withoutDigits = name.replace(/\d+$/, "");
    if (withoutDigits.length >= 2) {
      names.add(withoutDigits);
    }
  }
  const list = [...names].filter((name) => /^[a-z0-9][a-z0-9+_.-]*$/.test(name));
  const headers = new Set<string>();
  for (const name of list) {
    headers.add(`${name}.h`);
    headers.add(`${name}/${name}.h`);
  }
  return {
    buildRelated: true,
    devLibrary: true,
    executables: new Set([key]),
    modules: new Set(list),
    libraries: new Set(list),
    configure: new Set(list),
    headers,
  };
}

function packageProfile(packageName: string): PackageProfile {
  const key = packageKey(packageName);
  const explicit = PACKAGE_PROFILES[key];
  if (explicit) {
    return profileFromSpec(key, explicit, key.includes("-dev") || key.includes("-devel"));
  }
  return derivedDevProfile(key) ?? profileFromSpec(key, {}, false);
}

const OPAQUE_BUILD_TOOLS = new Set([
  "configure",
  "make",
  "gmake",
  "cmake",
  "ninja",
  "meson",
  "autoconf",
  "autoreconf",
  "automake",
  "aclocal",
  "libtool",
  "libtoolize",
  "pkg-config",
  "pkgconf",
  "gcc",
  "g++",
  "cc",
  "c++",
  "clang",
  "clang++",
  "ld",
  "ld.lld",
  "ld.gold",
  "ar",
  "as",
  "ranlib",
  "nasm",
  "yasm",
  "rustc",
  "cargo",
  "zig",
  "xcodebuild",
  "dotnet",
  "mvn",
  "gradle",
  "gradlew",
]);

const BUILD_ACTIVITY_TOOLS = new Set([
  ...OPAQUE_BUILD_TOOLS,
  "npm",
  "pnpm",
  "yarn",
  "bun",
  "pip",
  "pip3",
  "pipx",
  "uv",
  "poetry",
  "pdm",
  "pytest",
  "tox",
  "nox",
  "python",
  "python3",
  "ruby",
  "node",
  "deno",
  "perl",
  "sh",
  "bash",
  "zsh",
  "java",
  "javac",
  "bundle",
  "bundler",
  "rake",
  "gem",
  "go",
  "rustup",
  "msbuild",
  "nmake",
  "waf",
  "scons",
  "bazel",
  "bazelisk",
]);

function toolName(value: string): string {
  return value
    .split("/")
    .at(-1)!
    .toLowerCase()
    .replace(/\.exe$/, "");
}

function effectiveInvocation(words: string[]): string[] {
  let index = 0;
  for (;;) {
    const name = toolName(words[index] ?? "");
    if (name === "env") {
      index++;
      while (/^[A-Za-z_]\w*=/.test(words[index] ?? "")) {
        index++;
      }
      continue;
    }
    if (
      name === "sudo" ||
      name === "command" ||
      name === "exec" ||
      name === "nohup" ||
      name === "time"
    ) {
      index++;
      while (words[index]?.startsWith("-")) {
        index++;
      }
      continue;
    }
    if (name === "runuser") {
      index++;
      while (words[index] && words[index] !== "--") {
        if (["-u", "-g", "-G"].includes(words[index]!)) {
          index += 2;
        } else {
          index++;
        }
      }
      if (words[index] === "--") {
        index++;
      }
      continue;
    }
    if (name === "taskset" || name === "setsid") {
      index++;
      while (words[index]?.startsWith("-")) {
        const option = words[index++]!;
        if (name === "taskset" && option === "-c") {
          index++;
        }
      }
      continue;
    }
    return words.slice(index);
  }
}

function libraryFlagMatches(flag: string, libraries: Set<string>): boolean {
  const normalized = flag
    .toLowerCase()
    .replace(/^-l/, "")
    .replace(/^:lib/, "")
    .replace(/\.(?:so|a).*$/, "");
  return libraries.has(normalized);
}

function argumentEvidence(args: string[], profile: PackageProfile): boolean {
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]!;
    const lower = arg.toLowerCase();
    if (lower.startsWith("--with-")) {
      const feature = lower.slice("--with-".length).split("=")[0]!;
      if (
        [...profile.configure].some((alias) => feature === alias || feature.startsWith(`${alias}-`))
      ) {
        return true;
      }
    }
    if (lower.startsWith("-l") && lower.length > 2) {
      if (libraryFlagMatches(lower, profile.libraries)) {
        return true;
      }
    }
    if (lower.startsWith("-wl,")) {
      for (const part of lower.split(",")) {
        if (part.startsWith("-l") && libraryFlagMatches(part, profile.libraries)) {
          return true;
        }
      }
    }
    if (lower === "-include" || lower === "-isystem" || lower === "-i") {
      const value = args[index + 1]?.toLowerCase();
      if (value && profile.headers.has(value)) {
        return true;
      }
    }
    if (lower.startsWith("-include=")) {
      if (profile.headers.has(lower.slice("-include=".length))) {
        return true;
      }
    }
    if (profile.headers.has(lower)) {
      return true;
    }
  }
  return false;
}

export function packageUsageEvidence(
  packageName: string,
  laterSteps: readonly WorkflowStep[],
): PackageUsageEvidence {
  const profile = packageProfile(packageName);
  let directUse = false;
  let buildActivity = false;
  let opaqueBuildActivity = false;

  for (const step of laterSteps) {
    const run = step.run ?? "";
    if (!run) {
      continue;
    }
    for (const rawWords of toolInvocations(run)) {
      const words = effectiveInvocation(rawWords);
      const tool = toolName(words[0] ?? "");
      if (!tool) {
        continue;
      }
      if (BUILD_ACTIVITY_TOOLS.has(tool)) {
        buildActivity = true;
      }
      if (OPAQUE_BUILD_TOOLS.has(tool)) {
        opaqueBuildActivity = true;
      }
      if (!profile.devLibrary && profile.executables.has(tool)) {
        directUse = true;
      }
      const args = words.slice(1);
      if (["pkg-config", "pkgconf"].includes(tool)) {
        for (const operand of invocationOperands(words)) {
          if (profile.modules.has(operand.toLowerCase())) {
            directUse = true;
          }
        }
      }
      if (OPAQUE_BUILD_TOOLS.has(tool) && argumentEvidence(args, profile)) {
        directUse = true;
      }
    }
  }

  return {
    directUse,
    packageBuildRelated: profile.buildRelated,
    buildActivity,
    opaqueBuildActivity,
  };
}
