import { isScalar, type Pair, type YAMLMap } from "./index.ts";

const yamlMapPairIndexCache = new WeakMap<
  YAMLMap<unknown, unknown>,
  Map<string, Pair<unknown, unknown>>
>();

export function getScalarString(value: unknown): string | undefined {
  if (typeof value === "string") {
    return value;
  }

  if (isScalar(value) && typeof value.value === "string") {
    return value.value;
  }

  return undefined;
}

export function getPairIndex(map: YAMLMap<unknown, unknown>): Map<string, Pair<unknown, unknown>> {
  const cached = yamlMapPairIndexCache.get(map);
  if (cached) {
    return cached;
  }

  const index = new Map<string, Pair<unknown, unknown>>();
  for (const item of map.items) {
    const key = getScalarString(item.key);
    if (key !== undefined) {
      index.set(key, item);
    }
  }

  yamlMapPairIndexCache.set(map, index);
  return index;
}
