import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import {
  isSubset,
  jaccardIndex,
  setDifference,
  setIntersection,
  setUnion,
} from "../src/set-algebra.ts";

const valueArray = gen.array(gen.int({ min: 0, max: 5 }), { maxLength: 8 });

function bruteIntersection(a: number[], b: number[]): number[] {
  return [...new Set(a)].filter((value) => b.includes(value)).sort((x, y) => x - y);
}

function bruteDifference(a: number[], b: number[]): number[] {
  return [...new Set(a)].filter((value) => !b.includes(value)).sort((x, y) => x - y);
}

function sorted(values: Iterable<number>): number[] {
  return [...values].sort((x, y) => x - y);
}

propTest(
  "set operations agree with brute force and jaccard is symmetric and bounded",
  property(valueArray, valueArray, (a, b) => {
    if (JSON.stringify(sorted(setIntersection(a, b))) !== JSON.stringify(bruteIntersection(a, b))) {
      throw new Error(`intersection ${JSON.stringify(a)} ${JSON.stringify(b)}`);
    }
    if (JSON.stringify(sorted(setDifference(a, b))) !== JSON.stringify(bruteDifference(a, b))) {
      throw new Error(`difference ${JSON.stringify(a)} ${JSON.stringify(b)}`);
    }

    const union = setUnion(a, b);
    if (!isSubset(setIntersection(a, b), union) || !isSubset(a, union) || !isSubset(b, union)) {
      throw new Error(`union ${JSON.stringify(a)} ${JSON.stringify(b)}`);
    }

    const similarity = jaccardIndex(a, b);
    if (similarity !== jaccardIndex(b, a)) {
      throw new Error(`asymmetry ${JSON.stringify(a)} ${JSON.stringify(b)}`);
    }
    if (similarity < 0 || similarity > 1) {
      throw new Error(`out of range ${similarity}`);
    }
    const unionSize = new Set([...a, ...b]).size;
    const expected = unionSize === 0 ? 0 : bruteIntersection(a, b).length / unionSize;
    if (similarity !== expected) {
      throw new Error(`jaccard ${similarity} for expected ${expected}`);
    }
  }),
);
