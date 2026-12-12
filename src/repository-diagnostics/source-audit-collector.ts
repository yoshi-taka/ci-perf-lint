import type { Comment } from "oxc-parser";
import { importAuditDecisions, importSourceShape } from "./source-import-policy.ts";
import { sourceSuppressions } from "./source-suppressions.ts";
import { sourcePositions } from "./source-audit-positions.ts";
import type { StaticReference } from "./source-audit-static-transfer.ts";
import type {
  SourceImport,
  SourceSyntaxFilename,
  SourceWildcardExport,
} from "./source-audit-types.ts";

export function createSourceAuditCollector(
  filename: string,
  source: string,
  syntaxFilename: SourceSyntaxFilename,
  resolvesOmittedExtension: (request: string) => boolean,
  comments: readonly Comment[],
) {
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
