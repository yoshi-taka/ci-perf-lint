interface Token {
  text: string;
  value?: string;
  quoted?: boolean;
  offset: number;
}

export interface HatchEnvironmentMetadata {
  values: Record<string, string | boolean | undefined>;
  unknown: boolean;
}

/** Static TOML subset only. Strings/comments are tokens, never declarations.
 * General values are skipped; only literal uv workspace arrays and the PEP 621
 * requires-python string are interpreted. No Python/config code is executed.
 */
function tokens(text: string): Token[] | undefined {
  const result: Token[] = [];
  const wordPattern = /[A-Za-z0-9_-]+/y;
  for (let i = 0; i < text.length;) {
    const char = text[i]!;
    if (char === "#") {
      while (i < text.length && text[i] !== "\n") {
        i++;
      }
      continue;
    }
    if (char !== "\n" && /[\s\uFEFF]/.test(char)) {
      i++;
      continue;
    }
    const offset = i;
    if (char === '"' || char === "'") {
      const triple = text.startsWith(char.repeat(3), i);
      const delimiter = char.repeat(triple ? 3 : 1);
      i += delimiter.length;
      let closed = false;
      while (i < text.length) {
        if (char === '"' && text[i] === "\\") {
          i += 2;
        } else if (text.startsWith(delimiter, i)) {
          i += delimiter.length;
          closed = true;
          break;
        } else if (!triple && /[\r\n]/.test(text[i]!)) {
          return undefined;
        } else {
          i++;
        }
      }
      if (!closed) {
        return undefined;
      }
      const raw = text.slice(offset, i);
      let value: string | undefined;
      if (!triple) {
        try {
          value = char === "'" ? raw.slice(1, -1) : JSON.parse(raw);
        } catch {
          // TOML escapes not supported by JSON are unknown, not executable text.
        }
      }
      result.push({ text: raw, value, quoted: true, offset });
    } else {
      wordPattern.lastIndex = i;
      const word = wordPattern.exec(text)?.[0];
      const value = word ?? char;
      result.push({ text: value, offset });
      i += value.length;
    }
    if (result.length > 50_000) {
      return undefined;
    }
  }
  return result;
}

function key(parts: Token[]): string | undefined {
  if (!parts.length || parts.length % 2 === 0) {
    return undefined;
  }
  const names: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    if (i % 2) {
      if (part.text !== ".") {
        return undefined;
      }
    } else {
      const name = part.quoted ? part.value : part.text;
      if (
        name === undefined ||
        name.includes("\0") ||
        (!part.quoted && !/^[A-Za-z0-9_-]+$/.test(name))
      ) {
        return undefined;
      }
      names.push(name);
    }
  }
  return names.join("\0");
}

function strings(parts: Token[]): string[] | undefined {
  const input = parts.filter((part) => part.text !== "\n");
  if (input[0]?.text !== "[" || input.at(-1)?.text !== "]") {
    return undefined;
  }
  const result: string[] = [];
  for (let i = 1; i < input.length - 1; i += 2) {
    const part = input[i]!;
    if (!part.quoted || part.value === undefined) {
      return undefined;
    }
    result.push(part.value);
    if (i + 1 < input.length - 1 && input[i + 1]?.text !== ",") {
      return undefined;
    }
  }
  return result.length <= 512 ? result : undefined;
}

export function readPythonProjectMetadata(
  text: string,
  readPdmConfig = false,
  hatchFormat?: "pyproject" | "standalone",
):
  | {
      members: string[];
      exclude: string[];
      managed: boolean;
      projectName?: string;
      requiresPython?: { value: string; line: number };
      pdmUseUv?: boolean;
      hatchEnvironments?: Record<string, HatchEnvironmentMetadata>;
      hatchHasEnvironments?: boolean;
      hatchUnknown?: boolean;
    }
  | undefined {
  if (Buffer.byteLength(text) > 262_144) {
    return undefined;
  }
  const input = tokens(text);
  if (!input) {
    return undefined;
  }
  const result: NonNullable<ReturnType<typeof readPythonProjectMetadata>> = {
    members: [],
    exclude: [],
    managed: true,
  };
  const seen = new Set<string>();
  const tables = new Set<string>();
  const hatchPrefix = hatchFormat === "standalone" ? "envs" : "tool\0hatch\0envs";
  const hatchEnvironments: Record<string, HatchEnvironmentMetadata> = Object.create(null);
  if (hatchFormat) {
    result.hatchEnvironments = hatchEnvironments;
  }
  const hatchEnvironment = (name: string) =>
    (hatchEnvironments[name] ??= { values: Object.create(null), unknown: false });
  let table = "";
  let i = 0;
  while (i < input.length) {
    if (input[i]!.text === "\n") {
      i++;
      continue;
    }
    if (input[i]!.text === "[") {
      const array = input[i + 1]?.text === "[";
      i += array ? 2 : 1;
      const start = i;
      while (i < input.length && !["]", "\n"].includes(input[i]!.text)) {
        i++;
      }
      const name = key(input.slice(start, i));
      if (!name || input[i++]?.text !== "]") {
        return undefined;
      }
      if (array && input[i++]?.text !== "]") {
        return undefined;
      }
      if (input[i] && input[i]!.text !== "\n") {
        return undefined;
      }
      if (readPdmConfig && (name === "use_uv" || name.startsWith("use_uv\0"))) {
        return undefined;
      }
      if (array && (name === "tool\0uv\0workspace" || name.startsWith("tool\0uv\0workspace\0"))) {
        return undefined;
      }
      if (!array && ["project", "tool\0uv", "tool\0uv\0workspace"].includes(name)) {
        if (tables.has(name)) {
          return undefined;
        }
        tables.add(name);
      }
      table = array ? `array\0${name}` : name;
      if (hatchFormat && (name === hatchPrefix || name.startsWith(`${hatchPrefix}\0`))) {
        result.hatchHasEnvironments = true;
      }
      if (hatchFormat && name.startsWith(`${hatchPrefix}\0`)) {
        const parts = name.slice(hatchPrefix.length + 1).split("\0");
        const environment = hatchEnvironment(parts[0]!);
        if (
          array ||
          ["matrix", "overrides", "installer", "uv-path", "type", "template", "detached"].includes(
            parts[1] ?? "",
          )
        ) {
          environment.unknown = true;
        }
        if (!array) {
          if (tables.has(name)) {
            return undefined;
          }
          tables.add(name);
        }
      }
      continue;
    }
    const start = i;
    while (i < input.length && !["=", "\n"].includes(input[i]!.text)) {
      i++;
    }
    const name = key(input.slice(start, i));
    if (!name || input[i++]?.text !== "=") {
      return undefined;
    }
    const full = table ? `${table}\0${name}` : name;
    const valueStart = i;
    const nesting: string[] = [];
    while (i < input.length) {
      const part = input[i]!;
      if (!part.quoted) {
        if (part.text === "\n" && !nesting.length) {
          break;
        }
        if (["[", "{"].includes(part.text)) {
          nesting.push(part.text);
        }
        if (["]", "}"].includes(part.text)) {
          if (nesting.pop() !== (part.text === "]" ? "[" : "{")) {
            return undefined;
          }
        }
      }
      i++;
    }
    if (nesting.length) {
      return undefined;
    }
    const value = input.slice(valueStart, i);
    if (hatchFormat) {
      // Inline/parent tables are not expanded. Never read strings/comments as settings.
      const parents =
        hatchFormat === "standalone" ? [hatchPrefix] : ["tool", "tool\0hatch", hatchPrefix];
      if (parents.includes(full)) {
        result.hatchUnknown = true;
        if (full === hatchPrefix) {
          result.hatchHasEnvironments = true;
        }
      } else if (full.startsWith(`${hatchPrefix}\0`)) {
        result.hatchHasEnvironments = true;
        const parts = full.slice(hatchPrefix.length + 1).split("\0");
        const environment = hatchEnvironment(parts[0]!);
        if (
          parts.length === 1 ||
          ["matrix", "overrides"].includes(parts[1] ?? "") ||
          (parts.length > 2 &&
            ["installer", "uv-path", "type", "template", "detached"].includes(parts[1] ?? ""))
        ) {
          environment.unknown = true;
        } else if (
          parts.length === 2 &&
          ["installer", "uv-path", "type", "template", "detached"].includes(parts[1]!)
        ) {
          if (seen.has(full)) {
            return undefined;
          }
          seen.add(full);
          const scalar = value.length === 1 ? value[0] : undefined;
          environment.values[parts[1]!] =
            scalar?.value ??
            (scalar && ["true", "false"].includes(scalar.text)
              ? scalar.text === "true"
              : undefined);
        }
      }
    }
    if (
      full === "tool\0uv\0workspace" ||
      (["tool", "tool\0uv"].includes(full) && value[0]?.text === "{")
    ) {
      return undefined;
    } // Inline uv tables are not expanded.
    if (full === "tool\0uv\0workspace\0members" || full === "tool\0uv\0workspace\0exclude") {
      if (seen.has(full)) {
        return undefined;
      }
      seen.add(full);
      const array = strings(value);
      if (!array) {
        return undefined;
      }
      result[full.endsWith("\0members") ? "members" : "exclude"] = array;
    } else if (full === "tool\0uv\0managed") {
      if (seen.has(full) || value.length !== 1 || !["true", "false"].includes(value[0]!.text)) {
        return undefined;
      }
      seen.add(full);
      result.managed = value[0]!.text === "true";
    } else if (readPdmConfig && full.startsWith("use_uv\0")) {
      return undefined;
    } else if (readPdmConfig && full === "use_uv") {
      if (seen.has(full) || value.length !== 1 || !["true", "false"].includes(value[0]!.text)) {
        return undefined;
      }
      seen.add(full);
      result.pdmUseUv = value[0]!.text === "true";
    } else if (full === "project\0name") {
      if (seen.has(full) || value.length !== 1 || !value[0]!.value) {
        return undefined;
      }
      seen.add(full);
      result.projectName = value[0]!.value;
    } else if (full === "project\0requires-python") {
      if (seen.has(full) || value.length !== 1 || value[0]!.value === undefined) {
        return undefined;
      }
      seen.add(full);
      result.requiresPython = {
        value: value[0]!.value,
        line: text.slice(0, input[start]!.offset).split("\n").length,
      };
    }
  }
  return result;
}
