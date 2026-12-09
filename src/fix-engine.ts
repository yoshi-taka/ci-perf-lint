import path from "node:path";
import { writeFile } from "node:fs/promises";
import { readTextFile } from "./read-text-file.ts";
import type { Diagnostic, SuggestedEdit } from "./types.ts";

interface FixOutcome {
  applied: number;
  skipped: number;
  changedFiles: string[];
  diff: string;
}

const contextLines = 2;

function collectEdits(findings: readonly Diagnostic[]): SuggestedEdit[] {
  const unique = new Map<string, SuggestedEdit>();
  for (const finding of findings) {
    for (const edit of finding.edits ?? []) {
      unique.set(`${edit.path}\0${edit.start}\0${edit.end}\0${edit.replacement}`, edit);
    }
  }
  return [...unique.values()];
}

function acceptEdits(edits: readonly SuggestedEdit[]): SuggestedEdit[] {
  const sorted = [...edits].sort(
    (a, b) => a.start - b.start || a.end - b.end || a.replacement.localeCompare(b.replacement),
  );
  const accepted: SuggestedEdit[] = [];
  let lastEnd = -1;
  for (const edit of sorted) {
    if (edit.start < lastEnd) {
      continue;
    }
    accepted.push(edit);
    lastEnd = Math.max(lastEnd, edit.end);
  }
  return accepted;
}

function applyEdits(text: string, edits: readonly SuggestedEdit[]): string {
  let result = text;
  for (const edit of [...edits].sort((a, b) => b.start - a.start || b.end - a.end)) {
    result = result.slice(0, edit.start) + edit.replacement + result.slice(edit.end);
  }
  return result;
}

function lineStarts(text: string): number[] {
  const starts = [0];
  for (let index = 0; index < text.length; index++) {
    if (text[index] === "\n") {
      starts.push(index + 1);
    }
  }
  return starts;
}

function lineIndexAt(starts: readonly number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (starts[middle]! <= offset) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return low;
}

function newlineCount(text: string): number {
  return text.split("\n").length - 1;
}

/** Unified-style hunks derived from the known edit ranges. */
function renderDiff(
  relativePath: string,
  before: string,
  after: string,
  edits: readonly SuggestedEdit[],
): string {
  const beforeLines = before.split("\n");
  const afterLines = after.split("\n");
  const starts = lineStarts(before);
  const ranges = edits
    .map((edit) => ({
      edit,
      startLine: lineIndexAt(starts, edit.start),
      endLine: lineIndexAt(
        starts,
        Math.max(edit.start, edit.end - (edit.end > edit.start ? 1 : 0)),
      ),
    }))
    .sort((a, b) => a.startLine - b.startLine);

  const hunks: { oldStart: number; oldEnd: number; edits: typeof ranges }[] = [];
  for (const range of ranges) {
    const last = hunks.at(-1);
    if (last && range.startLine <= last.oldEnd + contextLines + 1) {
      last.oldEnd = Math.max(last.oldEnd, range.endLine);
      last.edits.push(range);
    } else {
      hunks.push({ oldStart: range.startLine, oldEnd: range.endLine, edits: [range] });
    }
  }

  const out = [`--- a/${relativePath}`, `+++ b/${relativePath}`];
  let lineShift = 0;
  for (const hunk of hunks) {
    const oldStart = Math.max(0, hunk.oldStart - contextLines);
    const oldEnd = Math.min(beforeLines.length - 1, hunk.oldEnd + contextLines);
    const oldSlice = beforeLines.slice(oldStart, oldEnd + 1);
    const delta = hunk.edits.reduce((sum, { edit }) => {
      return (
        sum + newlineCount(edit.replacement) - newlineCount(before.slice(edit.start, edit.end))
      );
    }, 0);
    const newStart = oldStart + lineShift;
    const newSlice = afterLines.slice(newStart, newStart + oldSlice.length + delta);

    out.push(`@@ -${oldStart + 1},${oldSlice.length} +${newStart + 1},${newSlice.length} @@`);

    let prefix = 0;
    while (
      prefix < oldSlice.length &&
      prefix < newSlice.length &&
      oldSlice[prefix] === newSlice[prefix]
    ) {
      prefix += 1;
    }
    let suffix = 0;
    while (
      suffix < oldSlice.length - prefix &&
      suffix < newSlice.length - prefix &&
      oldSlice.at(-1 - suffix) === newSlice.at(-1 - suffix)
    ) {
      suffix += 1;
    }
    for (let index = 0; index < prefix; index++) {
      out.push(` ${oldSlice[index]}`);
    }
    for (let index = prefix; index < oldSlice.length - suffix; index++) {
      out.push(`-${oldSlice[index]}`);
    }
    for (let index = prefix; index < newSlice.length - suffix; index++) {
      out.push(`+${newSlice[index]}`);
    }
    for (let index = suffix; index > 0; index--) {
      out.push(` ${oldSlice.at(-index)}`);
    }
    lineShift += delta;
  }

  return out.join("\n");
}

/**
 * Apply (or preview) the suggested edits attached to findings. Overlapping
 * edits are skipped; identical edits are applied once.
 */
export async function applySuggestedEdits(
  findings: readonly Diagnostic[],
  repoRoot: string,
  options: { write: boolean },
): Promise<FixOutcome> {
  const byPath = new Map<string, SuggestedEdit[]>();
  for (const edit of collectEdits(findings)) {
    byPath.set(edit.path, [...(byPath.get(edit.path) ?? []), edit]);
  }

  let applied = 0;
  let skipped = 0;
  const changedFiles: string[] = [];
  const diffs: string[] = [];

  for (const [relativePath, edits] of [...byPath].sort(([a], [b]) => a.localeCompare(b))) {
    const accepted = acceptEdits(edits);
    skipped += edits.length - accepted.length;
    if (accepted.length === 0) {
      continue;
    }

    const before = await readTextFile(path.join(repoRoot, relativePath));
    const after = applyEdits(before, accepted);
    if (after === before) {
      continue;
    }

    changedFiles.push(relativePath);
    applied += accepted.length;
    diffs.push(renderDiff(relativePath, before, after, accepted));
    if (options.write) {
      await writeFile(path.join(repoRoot, relativePath), after);
    }
  }

  return { applied, skipped, changedFiles, diff: diffs.join("\n") };
}
