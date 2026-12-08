/**
 * Pure comparison for matrix-shard-denominator-mismatch. `undefined` means the
 * value was not statically known.
 */
export function shardDenominatorMismatches(
  denominator: number | undefined,
  shardCount: number | undefined,
): boolean {
  return denominator !== undefined && shardCount !== undefined && denominator !== shardCount;
}
