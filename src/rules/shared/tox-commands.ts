import { shellInvocations } from "./shell-invocations.ts";

export function stepIsToxRun(run: string): boolean {
  return shellInvocations(run).some(
    ([tool, ...args]) =>
      tool === "tox" && !args.some((arg) => ["--help", "-h", "--version"].includes(arg)),
  );
}

function isToxUvSpec(value: string): boolean {
  return /^tox-uv(?:$|[<>=!~;[])/i.test(value);
}

function isToxSpec(value: string): boolean {
  return /^tox(?:$|[<>=!~;[])/i.test(value);
}

const installValueOptions = new Set([
  "-r",
  "--requirement",
  "-c",
  "--constraint",
  "--index-url",
  "--extra-index-url",
  "--target",
  "--prefix",
  "--cache-dir",
  "--config-settings",
  "--python",
]);

function installsToxUvWithPip(args: string[]): boolean {
  if (args[0] !== "install") {
    return false;
  }
  if (args.some((arg) => ["--help", "-h", "--version", "--dry-run"].includes(arg))) {
    return false;
  }
  for (let index = 1; index < args.length; index++) {
    const arg = args[index]!;
    if (installValueOptions.has(arg)) {
      index++;
    } else if (isToxUvSpec(arg)) {
      return true;
    }
  }
  return false;
}

function uvToolArgs(args: string[]): string[] | undefined {
  if (args[0] !== "tool" || args[1] !== "install") {
    return undefined;
  }
  return args.slice(2);
}

function installsToxUvWithUvTool(args: string[]): boolean {
  const toolArgs = uvToolArgs(args);
  if (!toolArgs) {
    return false;
  }
  let hasTox = false;
  let hasToxUv = false;
  for (let index = 0; index < toolArgs.length; index++) {
    const arg = toolArgs[index]!;
    if (arg === "--with" || arg === "-w") {
      const value = toolArgs[++index];
      hasToxUv ||= value !== undefined && isToxUvSpec(value);
      continue;
    }
    if (arg.startsWith("--with=") || arg.startsWith("-w=")) {
      hasToxUv ||= isToxUvSpec(arg.slice(arg.indexOf("=") + 1));
      continue;
    }
    if (arg.startsWith("-")) {
      continue;
    }
    hasTox ||= isToxSpec(arg);
  }
  return hasTox && hasToxUv;
}

function installsToxUvWithPipx(args: string[]): boolean {
  return args[0] === "inject" && isToxSpec(args[1] ?? "") && args.slice(2).some(isToxUvSpec);
}

export function stepInstallsToxUv(run: string): boolean {
  return shellInvocations(run).some(([tool, ...args]) => {
    if (tool === "uv") {
      if (args[0] === "pip") {
        return installsToxUvWithPip(args.slice(1));
      }
      return installsToxUvWithUvTool(args);
    }
    if (tool === "pipx") {
      return installsToxUvWithPipx(args);
    }
    if (!/^pip(?:3(?:\.\d+)?)?$/.test(tool ?? "")) {
      return false;
    }
    return installsToxUvWithPip(args);
  });
}
