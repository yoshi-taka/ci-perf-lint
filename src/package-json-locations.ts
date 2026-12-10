import { isMap, isScalar, parseDocument } from "./yaml/index.ts";
import { lineColumnForIndex } from "./rules/shared/command-patterns.ts";

/** Locate only a direct member of the selected JSON object, not a same-named script/override. */
export function packageJsonMemberLocation(text: string, sections: readonly string[], key: string) {
  const document = parseDocument(text, { uniqueKeys: false });
  if (isMap(document.contents)) {
    for (const section of sections) {
      const object = document.contents.items.findLast(
        (pair) => isScalar(pair.key) && pair.key.value === section,
      )?.value;
      if (!isMap(object)) {
        continue;
      }
      const pair = object.items.findLast(
        (item) =>
          isScalar(item.key) &&
          item.key.value === key &&
          isScalar(item.value) &&
          typeof item.value.value === "string" &&
          item.value.value.trim().length > 0,
      );
      if (pair && isScalar(pair.key)) {
        return lineColumnForIndex(text, pair.key.range[0]);
      }
    }
  }
  return { line: 1, column: 1 };
}
