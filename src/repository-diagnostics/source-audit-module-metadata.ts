import type { EcmaScriptModule } from "oxc-parser";
import type { StaticReference } from "./source-audit-static-transfer.ts";
import type { PlaywrightModuleFacts } from "./playwright-route-detector.ts";

/**
 * Reading `.program` deserializes the entire ESTree tree. `.module` carries the
 * same static import/export declarations as compact metadata, so the audit uses
 * it whenever it can reproduce the eager program semantics exactly. `undefined`
 * means the metadata is ambiguous and the caller must fall back to the program.
 */

const lineBreak = /[\r\n\u2028\u2029]/;

/** Skips whitespace and JavaScript comments, returning the next code offset. */
function skipTrivia(source: string, start: number): number {
  let index = start;
  while (index < source.length) {
    const char = source[index]!;
    if (char === "/" && source[index + 1] === "/") {
      index += 2;
      while (index < source.length && !lineBreak.test(source[index]!)) {
        index++;
      }
      continue;
    }
    if (char === "/" && source[index + 1] === "*") {
      const close = source.indexOf("*/", index + 2);
      if (close < 0) {
        return index;
      }
      index = close + 2;
      continue;
    }
    if (!/\s/.test(char)) {
      return index;
    }
    index++;
  }
  return index;
}

/** Whether `tokens` appear at `start` in order, with only trivia between them. */
function matchesTokens(source: string, start: number, tokens: readonly string[]): boolean {
  let index = start;
  for (const token of tokens) {
    index = skipTrivia(source, index);
    if (!source.startsWith(token, index)) {
      return false;
    }
    if (
      /^\w/.test(token) &&
      ((index > 0 && /\w/.test(source[index - 1]!)) ||
        /\w/.test(source[index + token.length] ?? ""))
    ) {
      return false;
    }
    index += token.length;
  }
  return true;
}

// `export {} from "x"` produces no metadata entries at all. A false positive
// here only costs the program fallback, so a textual check is conservative.
function hasEmptyReExport(source: string): boolean {
  for (
    let index = source.indexOf("export");
    index >= 0;
    index = source.indexOf("export", index + "export".length)
  ) {
    if (
      matchesTokens(source, index, ["export", "{", "}", "from"]) ||
      matchesTokens(source, index, ["export", "type", "{", "}", "from"])
    ) {
      return true;
    }
  }
  return false;
}

export function referencesFromModuleMetadata(
  module: EcmaScriptModule,
  source: string,
): StaticReference[] | undefined {
  if (hasEmptyReExport(source)) {
    return undefined;
  }

  const importStarts = new Set(module.staticImports.map((statement) => statement.start));
  const references: StaticReference[] = [];

  for (const statement of module.staticImports) {
    if (
      statement.entries.length === 0 &&
      matchesTokens(source.slice(statement.start, statement.end), 0, ["import", "type"])
    ) {
      // `import type {} from "x"` and `import "x"` both have no entries; only
      // the declaration text tells their runtime flag apart.
      return undefined;
    }

    const names: string[] = [];
    const locals: string[] = [];
    let namespace = false;
    let values = 0;
    for (const specifier of statement.entries) {
      if (specifier.isType) {
        continue;
      }
      if (typeof specifier.localName.value !== "string") {
        return undefined;
      }
      switch (specifier.importName.kind) {
        case "Default":
          names.push("default");
          values++;
          break;
        case "NamespaceObject":
          namespace = true;
          values++;
          break;
        case "Name":
          if (specifier.importName.name === null) {
            return undefined;
          }
          names.push(specifier.importName.name);
          values++;
          break;
        default:
          return undefined;
      }
      locals.push(specifier.localName.value);
    }

    references.push({
      start: statement.start,
      source: statement.moduleRequest.value,
      runtime: statement.entries.length === 0 || values > 0,
      names,
      namespace,
      wildcard: false,
      locals,
    });
  }

  for (const statement of module.staticExports) {
    // A local `export { name }` of an imported binding points back at the
    // import declaration; eager code only audits declarations with a source.
    if (importStarts.has(statement.start)) {
      continue;
    }
    const entries = statement.entries.filter((entry) => entry.moduleRequest !== null);
    if (entries.length === 0) {
      continue;
    }
    if (entries.length !== statement.entries.length) {
      return undefined;
    }
    const request = entries[0]!.moduleRequest!;
    if (entries.some((entry) => entry.moduleRequest!.value !== request.value)) {
      return undefined;
    }

    const wildcard = entries.every(
      (entry) => entry.importName.kind === "All" || entry.importName.kind === "AllButDefault",
    );
    if (wildcard) {
      const isType = entries.every((entry) => entry.isType);
      if (entries.some((entry) => entry.isType !== isType)) {
        return undefined;
      }
      references.push({
        start: statement.start,
        source: request.value,
        runtime: !isType,
        names: [],
        namespace: !isType,
        wildcard: true,
      });
      continue;
    }

    const names: string[] = [];
    for (const entry of entries) {
      if (entry.isType) {
        continue;
      }
      if (entry.importName.kind !== "Name" || entry.importName.name === null) {
        return undefined;
      }
      names.push(entry.importName.name);
    }
    references.push({
      start: statement.start,
      source: request.value,
      runtime: names.length > 0,
      names,
      namespace: false,
      wildcard: false,
    });
  }

  // Eager code emits facts in declaration order; imports and exports live in
  // separate metadata lists.
  references.sort((left, right) => left.start - right.start);
  return references;
}

/** String-literal import/export names are not identifiers to the detector. */
function isIdentifierName(
  source: string,
  name: { name: string | null; start: number | null; end: number | null },
): boolean {
  if (name.start === null || name.end === null) {
    return true;
  }
  return !/^["'`]/.test(source.slice(name.start, name.end));
}

interface ModuleMetadataFacts {
  /** Matches the eager program projection, including its `undefined` outcomes. */
  facts: PlaywrightModuleFacts | undefined;
}

const typeScriptSource = /\.[cm]?tsx?$/i;

export function moduleFactsFromModuleMetadata(
  module: EcmaScriptModule,
  source: string,
  filename: string,
): ModuleMetadataFacts | undefined {
  // Eager ESTree omits `importKind` for JavaScript, and the program projection
  // rejects any import declaration without it. Reproduce that outcome without
  // deserializing the program.
  if (!typeScriptSource.test(filename) && module.staticImports.length > 0) {
    return { facts: undefined };
  }

  let importsPlaywrightTest = false;
  const localImports = new Set<string>();
  const localTestImports = new Set<string>();
  for (const statement of module.staticImports) {
    const request = statement.moduleRequest.value;
    const declarationIsType = matchesTokens(source.slice(statement.start, statement.end), 0, [
      "import",
      "type",
    ]);
    if (request.startsWith(".")) {
      localImports.add(request);
    }
    const entrypoint = request === "@playwright/test" || request === "playwright/test";
    for (const specifier of statement.entries) {
      if (entrypoint && !declarationIsType && !specifier.isType) {
        importsPlaywrightTest = true;
      }
      if (
        request.startsWith(".") &&
        specifier.importName.kind === "Name" &&
        specifier.importName.name === "test" &&
        isIdentifierName(source, specifier.importName) &&
        // The original detector ignores declaration-level type-only imports
        // here, but not specifier-level ones.
        (declarationIsType || !specifier.isType)
      ) {
        localTestImports.add(request);
      }
    }
  }

  let exportsTest = false;
  for (const statement of module.staticExports) {
    const text = source.slice(statement.start, statement.end);
    if (/^import\b/.test(text)) {
      // A local `export { name }` of an imported binding points back at its
      // import; the metadata cannot tell it apart from other resolved exports.
      return undefined;
    }
    for (const entry of statement.entries) {
      if (entry.importName.kind === "All" || entry.importName.kind === "AllButDefault") {
        continue;
      }
      if (entry.exportName.kind === "Default" && matchesTokens(text, 0, ["export", "default"])) {
        const classified = classifyDefaultExport(text);
        if (classified === undefined) {
          return undefined;
        }
        exportsTest ||= classified;
      } else if (
        entry.exportName.kind === "Name" &&
        entry.exportName.name === "test" &&
        isIdentifierName(source, entry.exportName)
      ) {
        const classified = classifyNamedTestExport(text);
        if (classified === undefined) {
          return undefined;
        }
        exportsTest ||= classified;
      }
    }
  }

  return {
    facts: {
      importsPlaywrightTest,
      localImports: [...localImports],
      localTestImports: [...localTestImports],
      exportsTest,
    },
  };
}

/** Mirrors the detector: any identifier default export counts, not only `test`. */
function classifyDefaultExport(text: string): boolean | undefined {
  let start = 0;
  for (const token of ["export", "default"]) {
    start = skipTrivia(text, start) + token.length;
  }
  const declaration = text.slice(skipTrivia(text, start)).trim();
  if (/^\(*\s*[A-Za-z_$][\w$]*\s*\)*\s*;?$/.test(declaration)) {
    return true;
  }
  if (
    /^(?:function|class|async\b|\{|\[|["'`]|\d|new\b|await\b)/.test(declaration) ||
    /^[A-Za-z_$][\w$]*\s*[(!.[]/.test(declaration) ||
    /^[A-Za-z_$][\w$]*\s+(?:as|satisfies)\b/.test(declaration)
  ) {
    return false;
  }
  return undefined;
}

/** Classifies what kind of `test` export the declaration text represents. */
function classifyNamedTestExport(text: string): boolean | undefined {
  if (/^export\s+(?:type\s+)?\{/.test(text)) {
    return true;
  }
  if (/^export\s+(?:declare\s+)?(?:const|let|var)\b/.test(text)) {
    return true;
  }
  if (
    /^export\s+(?:declare\s+)?(?:async\s+)?function\b/.test(text) ||
    /^export\s+(?:declare\s+)?(?:abstract\s+)?class\b/.test(text) ||
    /^export\s+(?:declare\s+)?(?:type|interface|enum|namespace|module)\b/.test(text)
  ) {
    return false;
  }
  return undefined;
}
