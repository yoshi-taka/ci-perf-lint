import { loadOxcParser } from "./oxc-parser.ts";
import { projectModuleFacts, emptyModuleFacts } from "./source-shared-module.ts";
import type { PlaywrightModuleFacts } from "./playwright-route-detector.ts";
import { importAuditDecisions, importSourceShape } from "./source-import-policy.ts";
import { sourceSuppressions } from "./source-suppressions.ts";
import { findInlineSnapshots } from "./jest-inline-snapshots.ts";
import { readStaticSourceTransfer, type StaticReference } from "./source-audit-static-transfer.ts";
import {
  moduleFactsFromModuleMetadata,
  referencesFromModuleMetadata,
} from "./source-audit-module-metadata.ts";
import type { Comment, Node, ParseResult, Program } from "oxc-parser";

export interface SourceProgramCapture {
  program: Program;
  visitorKeys: Record<string, string[]>;
  suppressed: (offset: number) => boolean;
  position: (offset: number) => { line: number; column: number };
}

export interface SourceImport {
  relativePath: string;
  source: string;
  line: number;
  column: number;
  names: string[];
  namespace: boolean;
  restricted: boolean;
  extensions: boolean;
  /** Local binding names for import declarations (aliases resolved). */
  locals?: string[];
  /** A local binding is used as JSX with attributes (props passed). */
  jsxPropsUsed?: boolean;
  /** Lazy references are audited, but do not count as eagerly loaded barrel dependencies. */
  dynamic?: true;
}

export interface SourceWildcardExport {
  relativePath: string;
  line: number;
  column: number;
  source: string;
}
export interface SourceSnapshot {
  relativePath: string;
  line: number;
  column: number;
  lineCount: number;
}
export interface SourceFileAudit {
  imports: SourceImport[];
  wildcardExports: SourceWildcardExport[];
  snapshots: SourceSnapshot[];
}

export function sourcePositions(
  source: string,
): (offset: number) => { line: number; column: number } {
  let indexed: ((offset: number) => { line: number; column: number }) | undefined;
  let plain: boolean | undefined;
  let knownOffset = 0;
  let knownLine = 1;
  let knownStart = 0;
  let scanned = 0;
  return (offset) => {
    // Exceptional offsets must not contaminate the forward cursor.
    if (Number.isNaN(offset) || offset < 0) {
      return { line: 1, column: offset + 1 };
    }
    if (indexed) {
      return indexed(offset);
    }
    const position = Math.min(source.length, Math.floor(offset));
    if (position === knownOffset) {
      return { line: knownLine, column: offset - knownStart + 1 };
    }
    const distance = position - knownOffset;
    plain ??= !/[\r\u2028\u2029]/.test(source);
    // Sparse forward lookups avoid indexing unused function/class bodies. Switch
    // permanently for backwards queries, mixed breaks, or repeated scanning cost.
    if (distance < 0 || !plain || scanned + distance + 256 > 4 * source.length) {
      indexed = indexedSourcePositions(source, plain);
      return indexed(offset);
    }
    // Keep each search inside the newly queried prefix, even on a huge single line.
    const between = source.slice(knownOffset, position);
    for (let at = between.indexOf("\n"); at >= 0; at = between.indexOf("\n", at + 1)) {
      knownLine++;
      knownStart = knownOffset + at + 1;
    }
    scanned += distance + 256;
    knownOffset = position;
    return { line: knownLine, column: offset - knownStart + 1 };
  };
}

function indexedSourcePositions(
  source: string,
  plain: boolean,
): (offset: number) => { line: number; column: number } {
  const starts = [0];
  // Skip ordinary runs with the runtime's string search; retain all JS line breaks.
  if (plain) {
    for (let index = source.indexOf("\n"); index >= 0; index = source.indexOf("\n", index + 1)) {
      starts.push(index + 1);
    }
  } else {
    const breaks = /\r\n|[\r\n\u2028\u2029]/g;
    for (let match = breaks.exec(source); match; match = breaks.exec(source)) {
      starts.push(match.index + match[0].length);
    }
  }
  return (offset) => {
    let low = 0;
    let high = starts.length;
    while (low + 1 < high) {
      const middle = (low + high) >>> 1;
      if (starts[middle]! <= offset) {
        low = middle;
      } else {
        high = middle;
      }
    }
    return { line: low + 1, column: offset - starts[low]! + 1 };
  };
}

/** Shared static facts; no source execution or module resolution. */
export async function parseSourceAudit(
  filename: string,
  source: string,
  resolvesOmittedExtension: (request: string) => boolean = () => false,
  syntaxFilename:
    string | { filename: string; positionSource: string; positionOffset?: number } = filename,
  captureOrOptions?:
    | ((parsed: SourceProgramCapture) => void)
    | { moduleObserver: (facts: PlaywrightModuleFacts | undefined) => void },
): Promise<SourceFileAudit | undefined> {
  const capture = typeof captureOrOptions === "function" ? captureOrOptions : undefined;
  const moduleObserver =
    typeof captureOrOptions === "object" ? captureOrOptions.moduleObserver : undefined;
  const { parseSync, visitorKeys, rawTransferSupported } = await loadOxcParser();
  const parserFilename =
    typeof syntaxFilename === "string" ? syntaxFilename : syntaxFilename.filename;
  const raw = rawTransferSupported();
  // SVG component imports need JSX usage facts from the full program, so
  // candidate files skip the static fast paths (only files mentioning an
  // SVG component form pay for the program walk).
  const svgComponentCandidate =
    source.includes(".svg") &&
    (source.includes("ReactComponent") ||
      source.includes("?react") ||
      source.includes("?vue") ||
      source.includes("?component"));
  if (raw && !capture && !svgComponentCandidate && !source.includes("InlineSnapshot")) {
    // Import-only rules need declarations, not function/class bodies. Normalize the
    // limited lazy schema explicitly; AST visitors and captures stay on eager ESTree.
    const metadataOptions: NonNullable<Parameters<typeof parseSync>[2]> & {
      experimentalLazy: boolean;
    } = { experimentalLazy: true };
    const metadata = parseSync(parserFilename, source, metadataOptions) as unknown as Pick<
      ReturnType<typeof parseSync>,
      "errors" | "module"
    > & { dispose(): void };
    try {
      if (metadata.errors.length) {
        return undefined;
      }
      if (!metadata.module.hasModuleSyntax && metadata.module.dynamicImports.length === 0) {
        moduleObserver?.(emptyModuleFacts());
        return { imports: [], wildcardExports: [], snapshots: [] };
      }
      if (metadata.module.dynamicImports.length === 0) {
        const transferred = readStaticSourceTransfer(metadata, source, parserFilename);
        if (transferred) {
          if (moduleObserver) {
            let facts: PlaywrightModuleFacts | undefined;
            try {
              facts = projectModuleFacts(
                (metadata as unknown as { program: unknown }).program,
                true,
              );
            } catch {
              // Unrecognized native shape falls back to the original Playwright path.
            }
            moduleObserver(facts);
          }
          return collectStatic(transferred.references, transferred.comments);
        }
      }
    } finally {
      // Also release before reparsing a module through the eager fallback.
      metadata.dispose();
    }
  }
  // Eager raw transfer preserves ESTree while avoiding JSON serialization and
  // parsing of every AST. Lazy transfer uses a different node schema; AST consumers
  // must use eager transfer. These experimental options are not in ParserOptions.
  const transferOptions: NonNullable<Parameters<typeof parseSync>[2]> & {
    experimentalRawTransfer: boolean;
  } = { experimentalRawTransfer: true };
  const eagerParsed = parseSync(parserFilename, source, raw ? transferOptions : undefined);
  if (eagerParsed.errors.length) {
    return undefined;
  }
  // `.module` and `.comments` deserialize compact metadata; `.program` would
  // deserialize the whole tree, so prefer the metadata when it is exact.
  const module = eagerParsed.module;
  if (
    capture === undefined &&
    !svgComponentCandidate &&
    !source.includes("InlineSnapshot") &&
    module.dynamicImports.length === 0
  ) {
    const references = referencesFromModuleMetadata(module, source);
    if (references) {
      if (!moduleObserver) {
        return collectStatic(references, eagerParsed.comments);
      }
      const projected = moduleFactsFromModuleMetadata(module, source, parserFilename);
      if (projected) {
        moduleObserver(projected.facts);
        return collectStatic(references, eagerParsed.comments);
      }
    }
  }
  moduleObserver?.(projectModuleFacts(eagerParsed.program, false));
  return collectProgram(eagerParsed);

  function collectStatic(
    references: readonly StaticReference[],
    comments: readonly Comment[],
  ): SourceFileAudit {
    const collector = createCollector(comments);
    for (const reference of references) {
      collector.addReference(reference);
    }
    return { imports: collector.facts, wildcardExports: collector.wildcardExports, snapshots: [] };
  }

  function collectProgram(parsed: ParseResult): SourceFileAudit {
    const collector = createCollector(parsed.comments);
    capture?.({
      program: parsed.program,
      visitorKeys,
      position: collector.position,
      suppressed: (offset) => collector.suppressed("jest/no-large-snapshots", offset),
    });
    for (const reference of referencesFromProgram(parsed.program)) {
      collector.addReference(reference);
    }
    if (svgComponentCandidate) {
      const withProps = collectJsxPropsLocals(parsed.program, visitorKeys);
      for (const fact of collector.facts) {
        if (!fact.namespace && fact.locals?.some((local) => withProps.has(local))) {
          fact.jsxPropsUsed = true;
        }
      }
    }
    function visit(node: Node) {
      if (node.type === "ImportExpression") {
        const request =
          node.source.type === "Literal" && typeof node.source.value === "string"
            ? node.source.value
            : node.source.type === "TemplateLiteral" && node.source.expressions.length === 0
              ? node.source.quasis[0]?.value.cooked
              : undefined;
        if (request !== undefined && request !== null) {
          // The namespace is loaded regardless of how the promise result is consumed.
          collector.add(node.start, request, true, [], { namespace: true, dynamic: true });
        }
      }
      const record = node as unknown as Record<string, unknown>;
      for (const key of visitorKeys[node.type] ?? []) {
        const value = record[key];
        for (const child of Array.isArray(value) ? value : [value]) {
          if (child && typeof child === "object" && "type" in child) {
            visit(child as Node);
          }
        }
      }
    }
    // Native module metadata also recognizes comments/whitespace and templates.
    // Avoid walking every expression in repositories with no dynamic imports.
    if (parsed.module.dynamicImports.length) {
      visit(parsed.program);
      collector.facts.sort((left, right) => left.line - right.line || left.column - right.column);
    }
    return {
      imports: collector.facts,
      wildcardExports: collector.wildcardExports,
      snapshots: source.includes("InlineSnapshot")
        ? findInlineSnapshots(parsed.program, visitorKeys, (offset) =>
            collector.suppressed("jest/no-large-snapshots", offset),
          ).map(({ offset, lineCount }) => ({
            relativePath: filename,
            ...collector.position(offset),
            lineCount,
          }))
        : [],
    };
  }

  function createCollector(comments: readonly Comment[]) {
    // Compact component units use parser-local offsets, mapped into the original file.
    const originalPosition = sourcePositions(
      typeof syntaxFilename === "string" ? source : syntaxFilename.positionSource,
    );
    const positionOffset =
      typeof syntaxFilename === "string" ? 0 : (syntaxFilename.positionOffset ?? 0);
    const position = positionOffset
      ? (offset: number) => originalPosition(offset + positionOffset)
      : originalPosition;
    const suppressed = sourceSuppressions(comments, (offset) => position(offset).line);
    const facts: SourceImport[] = [];
    const wildcardExports: SourceWildcardExport[] = [];
    function add(
      start: number,
      request: string,
      runtime: boolean,
      names: string[],
      options: { namespace: boolean; dynamic?: true; locals?: string[] },
    ) {
      const shape = importSourceShape(request);
      if (
        shape.relative &&
        shape.hasExtension &&
        !shape.hasQuery &&
        resolvesOmittedExtension(request)
      ) {
        shape.hasExtension = false;
      }
      facts.push({
        relativePath: filename,
        source: request,
        ...position(start),
        names,
        namespace: options.namespace,
        ...(options.locals ? { locals: options.locals } : {}),
        ...(options.dynamic ? { dynamic: true as const } : {}),
        ...importAuditDecisions({
          runtime,
          hasBindings: options.namespace || names.length > 0,
          ...shape,
          restrictedSuppressed: suppressed("no-restricted-imports", start),
          extensionsSuppressed: suppressed("import/extensions", start),
        }),
      });
    }
    function addReference(reference: StaticReference) {
      if (reference.wildcard && !suppressed("oxc/no-barrel-file", reference.start)) {
        wildcardExports.push({
          relativePath: filename,
          ...position(reference.start),
          source: reference.source,
        });
      }
      add(reference.start, reference.source, reference.runtime, reference.names, {
        namespace: reference.namespace,
        locals: reference.locals,
      });
    }
    return { position, suppressed, facts, wildcardExports, add, addReference };
  }
}

function collectBindingNames(node: unknown, into: Set<string>): void {
  const record = node as Record<string, unknown> | null;
  if (!record || typeof record !== "object") {
    return;
  }
  switch (record.type) {
    case "Identifier":
      if (typeof record.name === "string") {
        into.add(record.name);
      }
      return;
    case "ObjectPattern":
      for (const property of record.properties as unknown[]) {
        collectBindingNames((property as Record<string, unknown> | null)?.value, into);
      }
      return;
    case "ArrayPattern":
      for (const element of record.elements as unknown[]) {
        collectBindingNames(element, into);
      }
      return;
    case "RestElement":
      collectBindingNames(record.argument, into);
      return;
    case "AssignmentPattern":
      collectBindingNames(record.left, into);
      return;
    default:
      return;
  }
}

/**
 * Local names used as JSX with at least one attribute, or referenced inside
 * a component element's attribute value (passed as a prop to another
 * component, including through conditionals/logical expressions), minus
 * names shadowed by a local declaration/parameter (unresolvable bindings
 * stay unresolved). Lowercase intrinsic elements do not count.
 */
function collectJsxPropsLocals(
  program: Program,
  visitorKeys: Record<string, string[]>,
): Set<string> {
  const used = new Set<string>();
  const shadowed = new Set<string>();
  function collectAttributeIdentifiers(node: unknown): void {
    if (!node || typeof node !== "object" || !("type" in node)) {
      return;
    }
    const record = node as Record<string, unknown>;
    if (
      (record.type === "Identifier" || record.type === "JSXIdentifier") &&
      typeof record.name === "string"
    ) {
      used.add(record.name);
    }
    for (const key of visitorKeys[String(record.type)] ?? []) {
      const value = record[key];
      for (const child of Array.isArray(value) ? value : [value]) {
        collectAttributeIdentifiers(child);
      }
    }
  }
  function visit(node: Node): void {
    const record = node as unknown as Record<string, unknown>;
    if (node.type === "JSXOpeningElement") {
      const name = record.name as Record<string, unknown> | undefined;
      const attributes = record.attributes as unknown[] | undefined;
      if (name?.type === "JSXIdentifier" && typeof name.name === "string" && attributes?.length) {
        used.add(name.name);
      }
      const isComponentElement =
        name?.type === "JSXMemberExpression" ||
        (name?.type === "JSXIdentifier" &&
          typeof name.name === "string" &&
          /^[A-Z]/.test(name.name));
      if (isComponentElement && attributes) {
        for (const attribute of attributes) {
          const entry = attribute as Record<string, unknown>;
          collectAttributeIdentifiers(entry.value ?? entry.argument);
        }
      }
    } else if (node.type === "VariableDeclarator") {
      collectBindingNames(record.id, shadowed);
    } else if (
      node.type === "FunctionDeclaration" ||
      node.type === "FunctionExpression" ||
      node.type === "ArrowFunctionExpression" ||
      node.type === "ClassDeclaration" ||
      node.type === "ClassExpression"
    ) {
      collectBindingNames(record.id, shadowed);
      for (const param of record.params as unknown[]) {
        collectBindingNames(param, shadowed);
      }
    } else if (node.type === "CatchClause") {
      collectBindingNames(record.param, shadowed);
    }
    for (const key of visitorKeys[node.type] ?? []) {
      const value = record[key];
      for (const child of Array.isArray(value) ? value : [value]) {
        if (child && typeof child === "object" && "type" in child) {
          visit(child as Node);
        }
      }
    }
  }
  visit(program);
  for (const name of shadowed) {
    used.delete(name);
  }
  return used;
}

/** Eager ESTree declarations in body order, normalized for the audit. */
function referencesFromProgram(program: Program): StaticReference[] {
  const references: StaticReference[] = [];
  for (const declaration of program.body) {
    if (declaration.type === "ImportDeclaration") {
      const values =
        declaration.importKind === "type"
          ? []
          : declaration.specifiers.filter(
              (entry) => entry.type !== "ImportSpecifier" || entry.importKind !== "type",
            );
      references.push({
        start: declaration.start,
        source: declaration.source.value,
        runtime:
          declaration.importKind !== "type" &&
          (declaration.specifiers.length === 0 || values.length > 0),
        names: values.flatMap((entry) =>
          entry.type === "ImportDefaultSpecifier"
            ? ["default"]
            : entry.type === "ImportSpecifier"
              ? [entry.imported.type === "Identifier" ? entry.imported.name : entry.imported.value]
              : [],
        ),
        namespace: values.some((entry) => entry.type === "ImportNamespaceSpecifier"),
        wildcard: false,
        locals: values.map((entry) => entry.local.name),
      });
    } else if (declaration.type === "ExportNamedDeclaration" && declaration.source) {
      const values =
        declaration.exportKind === "type"
          ? []
          : declaration.specifiers.filter((entry) => entry.exportKind !== "type");
      references.push({
        start: declaration.start,
        source: declaration.source.value,
        runtime: values.length > 0,
        names: values.map((entry) =>
          entry.local.type === "Identifier" ? entry.local.name : entry.local.value,
        ),
        namespace: false,
        wildcard: false,
      });
    } else if (declaration.type === "ExportAllDeclaration") {
      references.push({
        start: declaration.start,
        source: declaration.source.value,
        runtime: declaration.exportKind !== "type",
        names: [],
        namespace: declaration.exportKind !== "type",
        wildcard: true,
      });
    }
  }
  return references;
}
