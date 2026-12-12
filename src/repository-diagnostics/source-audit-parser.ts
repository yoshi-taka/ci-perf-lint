import { loadOxcParser } from "./oxc-parser.ts";
import { projectModuleFacts, emptyModuleFacts } from "./source-shared-module.ts";
import type { PlaywrightModuleFacts } from "./playwright-route-detector.ts";
import { findInlineSnapshots } from "./jest-inline-snapshots.ts";
import { readStaticSourceTransfer, type StaticReference } from "./source-audit-static-transfer.ts";
import {
  moduleFactsFromModuleMetadata,
  referencesFromModuleMetadata,
} from "./source-audit-module-metadata.ts";
import { createSourceAuditCollector } from "./source-audit-collector.ts";
import { collectJsxPropsLocals, referencesFromProgram } from "./source-audit-references.ts";
import type {
  SourceFileAudit,
  SourceProgramCapture,
  SourceSyntaxFilename,
} from "./source-audit-types.ts";
import type { Comment, Node, ParseResult } from "oxc-parser";

/** Shared static facts; no source execution or module resolution. */
export async function parseSourceAudit(
  filename: string,
  source: string,
  resolvesOmittedExtension: (request: string) => boolean = () => false,
  syntaxFilename: SourceSyntaxFilename = filename,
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
    const collector = createSourceAuditCollector(
      filename,
      source,
      syntaxFilename,
      resolvesOmittedExtension,
      comments,
    );
    for (const reference of references) {
      collector.addReference(reference);
    }
    return { imports: collector.facts, wildcardExports: collector.wildcardExports, snapshots: [] };
  }

  function collectProgram(parsed: ParseResult): SourceFileAudit {
    const collector = createSourceAuditCollector(
      filename,
      source,
      syntaxFilename,
      resolvesOmittedExtension,
      parsed.comments,
    );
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
}
