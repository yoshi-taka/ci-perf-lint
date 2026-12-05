/** Bounded Cargo TOML subset. No Cargo execution, registry lookup or source scripts. */
export interface CargoProjectMetadata {
  hasPackage: boolean;
  hasWorkspace: boolean;
  members: string[];
  exclude: string[];
  packageWorkspace?: string;
  dependencyPaths: string[];
  inheritedDependencies: string[];
  workspaceDependencies: Record<string, string | undefined>;
  hasDependencies: boolean;
  packageAuditConfig: boolean;
  workspaceAuditConfig: boolean;
}

interface Token {
  text: string;
  value?: string;
  quoted?: boolean;
}

function tokenize(text: string): Token[] | undefined {
  const result: Token[] = [];
  const word = /[A-Za-z0-9_-]+/y;
  for (let i = 0; i < text.length;) {
    const char = text[i]!;
    if (char === "#") {
      while (i < text.length && text[i] !== "\n") {
        i++;
      }
    } else if (char !== "\n" && /\s/.test(char)) {
      i++;
    } else if (char === "'" || char === '"') {
      const start = i;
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
      const raw = text.slice(start, i);
      let value: string | undefined;
      if (!triple) {
        try {
          value = char === "'" ? raw.slice(1, -1) : JSON.parse(raw);
        } catch {
          /* unknown escape */
        }
      }
      result.push({ text: raw, value, quoted: true });
    } else {
      word.lastIndex = i;
      const value = word.exec(text)?.[0] ?? char;
      result.push({ text: value });
      i += value.length;
    }
    if (result.length > 50_000) {
      return undefined;
    }
  }
  return result;
}

function key(tokens: Token[]): string[] | undefined {
  if (!tokens.length || tokens.length % 2 === 0) {
    return undefined;
  }
  const names: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (i % 2) {
      if (token.text !== ".") {
        return undefined;
      }
    } else {
      const name = token.quoted ? token.value : token.text;
      if (name === undefined || name.includes("\0") || (!token.quoted && !/^[\w-]+$/.test(name))) {
        return undefined;
      }
      names.push(name);
    }
  }
  return names;
}

function stringArray(input: Token[]): string[] | undefined {
  const tokens = input.filter((t) => t.text !== "\n");
  if (tokens[0]?.text !== "[" || tokens.at(-1)?.text !== "]") {
    return undefined;
  }
  const values: string[] = [];
  for (let i = 1; i < tokens.length - 1; i += 2) {
    if (
      tokens[i]?.value === undefined ||
      (i + 1 < tokens.length - 1 && tokens[i + 1]?.text !== ",")
    ) {
      return undefined;
    }
    values.push(tokens[i]!.value!);
  }
  return values.length <= 512 ? values : undefined;
}

function inlineFields(value: Token[]): Map<string, Token[]> | undefined {
  if (value[0]?.text !== "{" || value.at(-1)?.text !== "}") {
    return undefined;
  }
  const fields = new Map<string, Token[]>();
  let start = 1,
    depth = 0;
  for (let i = 1; i < value.length; i++) {
    const token = value[i]!;
    if (!token.quoted && ["[", "{"].includes(token.text)) {
      depth++;
    } else if (!token.quoted && ["]", "}"].includes(token.text) && i < value.length - 1) {
      depth--;
    }
    if ((!token.quoted && token.text === "," && depth === 0) || i === value.length - 1) {
      const field = value.slice(start, i).filter((t) => t.text !== "\n");
      if (field.length) {
        const equals = field.findIndex((t) => t.text === "=");
        const name = key(field.slice(0, equals));
        if (name?.length !== 1 || fields.has(name[0]!)) {
          return undefined;
        }
        fields.set(name[0]!, field.slice(equals + 1));
      }
      start = i + 1;
    }
  }
  return fields;
}

export function readCargoProjectMetadata(text: string): CargoProjectMetadata | undefined {
  if (Buffer.byteLength(text) > 262_144) {
    return undefined;
  }
  const input = tokenize(text);
  if (!input) {
    return undefined;
  }
  const result: CargoProjectMetadata = {
    hasPackage: false,
    hasWorkspace: false,
    members: [],
    exclude: [],
    dependencyPaths: [],
    inheritedDependencies: [],
    workspaceDependencies: Object.create(null),
    hasDependencies: false,
    packageAuditConfig: false,
    workspaceAuditConfig: false,
  };
  const tables = new Set<string>(),
    seen = new Set<string>();
  let table: string[] = [];
  let arrayTable = false;
  let i = 0;
  while (i < input.length) {
    if (input[i]!.text === "\n") {
      i++;
      continue;
    }
    if (input[i]!.text === "[") {
      arrayTable = input[i + 1]?.text === "[";
      i += arrayTable ? 2 : 1;
      const start = i;
      while (i < input.length && !["]", "\n"].includes(input[i]!.text)) {
        i++;
      }
      const names = key(input.slice(start, i));
      if (!names || input[i++]?.text !== "]" || (arrayTable && input[i++]?.text !== "]")) {
        return undefined;
      }
      if (input[i] && input[i]!.text !== "\n") {
        return undefined;
      }
      table = names;
      const id = names.join("\0");
      if (!arrayTable) {
        if (tables.has(id)) {
          return undefined;
        }
        tables.add(id);
      }
      if (names[0] === "workspace") {
        if (arrayTable) {
          return undefined;
        }
        result.hasWorkspace = true;
      }
      if (
        (names[0] === "workspace" && ["members", "exclude"].includes(names[1] ?? "")) ||
        (names[0] === "package" && names[1] === "workspace")
      ) {
        return undefined;
      }
      if (names[0] === "package" && names.length === 1) {
        if (arrayTable) {
          return undefined;
        }
        result.hasPackage = true;
      }
      if (
        ["package", "workspace"].includes(names[0] ?? "") &&
        names[1] === "metadata" &&
        /^(?:cargo-)?(?:shear|machete)$/.test(names[2] ?? "")
      ) {
        if (arrayTable) {
          return undefined;
        }
        result[names[0] === "package" ? "packageAuditConfig" : "workspaceAuditConfig"] = true;
      }
      continue;
    }
    const start = i;
    while (i < input.length && !["=", "\n"].includes(input[i]!.text)) {
      i++;
    }
    const names = key(input.slice(start, i));
    if (!names || input[i++]?.text !== "=") {
      return undefined;
    }
    const full = [...table, ...names];
    const id = full.join("\0");
    const valueStart = i,
      nesting: string[] = [];
    while (i < input.length) {
      const token = input[i]!;
      if (!token.quoted) {
        if (token.text === "\n" && !nesting.length) {
          break;
        }
        if (["[", "{"].includes(token.text)) {
          nesting.push(token.text);
        }
        if (["]", "}"].includes(token.text) && nesting.pop() !== (token.text === "]" ? "[" : "{")) {
          return undefined;
        }
      }
      i++;
    }
    if (nesting.length) {
      return undefined;
    }
    const value = input.slice(valueStart, i);
    if (arrayTable) {
      continue;
    }
    if (seen.has(id)) {
      return undefined;
    }
    seen.add(id);
    const scalar = value.length === 1 ? value[0]?.value : undefined;
    if (["package", "workspace"].includes(full[0] ?? "") && full[1] === "metadata") {
      if (full.length === 2) {
        return undefined;
      }
      if (/^(?:cargo-)?(?:shear|machete)$/.test(full[2] ?? "")) {
        if (full.length === 3 && value[0]?.text !== "{") {
          return undefined;
        }
        result[full[0] === "package" ? "packageAuditConfig" : "workspaceAuditConfig"] = true;
      }
    }
    if (
      (full[0] === "workspace" &&
        ["members", "exclude"].includes(full[1] ?? "") &&
        full.length !== 2) ||
      (full[0] === "package" && full[1] === "workspace" && full.length !== 2)
    ) {
      return undefined;
    }
    if (["workspace", "package"].includes(full[0] ?? "") && full.length === 1) {
      return undefined;
    }
    if (
      full[0] === "workspace" &&
      ["members", "exclude"].includes(full[1] ?? "") &&
      full.length === 2
    ) {
      const values = stringArray(value);
      if (!values) {
        return undefined;
      }
      result.hasWorkspace = true;
      result[full[1] as "members" | "exclude"] = values;
    } else if (id === "package\0workspace") {
      if (scalar === undefined) {
        return undefined;
      }
      result.packageWorkspace = scalar;
    }
    const depIndex =
      full[0] === "workspace" && full[1] === "dependencies"
        ? 1
        : /^(?:dev-|build-)?dependencies$/.test(full[0] ?? "")
          ? 0
          : full[0] === "target" && /^(?:dev-|build-)?dependencies$/.test(full[2] ?? "")
            ? 2
            : -1;
    if (depIndex < 0) {
      continue;
    }
    const alias = full[depIndex + 1];
    if (!alias) {
      return undefined;
    } // Inline dependency tables are deliberately unsupported.
    result.hasDependencies = true;
    const workspaceDependency = full[0] === "workspace";
    if (workspaceDependency) {
      result.workspaceDependencies[alias] ??= undefined;
    }
    const field = full[depIndex + 2];
    if (["path", "workspace"].includes(field ?? "") && full.length !== depIndex + 3) {
      return undefined;
    }
    if (!field && value[0]?.text !== "{" && scalar === undefined) {
      return undefined;
    }
    let pathValue: Token[] | undefined, inheritedValue: Token[] | undefined;
    if (!field && value[0]?.text === "{") {
      const fields = inlineFields(value);
      if (!fields) {
        return undefined;
      }
      pathValue = fields.get("path");
      inheritedValue = fields.get("workspace");
    } else if (field === "path") {
      pathValue = value;
    } else if (field === "workspace") {
      inheritedValue = value;
    }
    if (pathValue) {
      if (pathValue.length !== 1 || pathValue[0]?.value === undefined) {
        return undefined;
      }
      if (workspaceDependency) {
        result.workspaceDependencies[alias] = pathValue[0].value;
      } else {
        result.dependencyPaths.push(pathValue[0].value);
      }
    }
    if (inheritedValue) {
      if (inheritedValue.length !== 1 || inheritedValue[0]?.text !== "true") {
        return undefined;
      }
      result.inheritedDependencies.push(alias);
    }
  }
  return result.hasPackage || result.hasWorkspace ? result : undefined;
}
