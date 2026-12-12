import type { Program } from "oxc-parser";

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

export type SourceSyntaxFilename =
  string | { filename: string; positionSource: string; positionOffset?: number };
