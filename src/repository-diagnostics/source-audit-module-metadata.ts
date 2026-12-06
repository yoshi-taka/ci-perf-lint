import type { EcmaScriptModule } from "oxc-parser";
import type { StaticReference } from "./source-audit-static-transfer.ts";
import type { PlaywrightModuleFacts } from "./playwright-route-detector.ts";

/**
 * Reading `.program` deserializes the entire ESTree tree. `.module` carries the
 * same static import/export declarations as compact metadata, so the audit uses
 * it whenever it can reproduce the eager program semantics exactly. `undefined`
 * means the metadata is ambiguous and the caller must fall back to the program.
 */

// `export {} from "x"` produces no metadata entries at all. A false positive
// here only costs the program fallback, so a textual check is conservative.
const emptyReExport = /\bexport\s+(?:type\s+)?\{\s*\}\s*from\b/;

export function referencesFromModuleMetadata(
  module: EcmaScriptModule,
  source: string,
): StaticReference[] | undefined {
  if (emptyReExport.test(source)) {
    return undefined;
  }

  const importStarts = new Set(module.staticImports.map((statement) => statement.start));
  const references: StaticReference[] = [];

  for (const statement of module.staticImports) {
    if (
      statement.entries.length === 0 &&
      /^import\s+type\b/.test(source.slice(statement.start, statement.end))
    ) {
      // `import type {} from "x"` and `import "x"` both have no entries; only
      // the declaration text tells their runtime flag apart.
      return undefined;
    }

    const names: string[] = [];
    let namespace = false;
    let values = 0;
    for (const specifier of statement.entries) {
      if (specifier.isType) {
        continue;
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
    }

    references.push({
      start: statement.start,
      source: statement.moduleRequest.value,
      runtime: statement.entries.length === 0 || values > 0,
      names,
      namespace,
      wildcard: false,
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
    const declarationIsType = /^import\s+type\b/.test(source.slice(statement.start, statement.end));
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
      if (entry.exportName.kind === "Default" && /^export\s+default\b/.test(text)) {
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
  const declaration = text.replace(/^export\s+default\s*/, "").trim();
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
