import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { LruMap } from "../src/repository-scan-context.ts";

// Policy-free invariants: bounded size, no phantom keys, last written value on
// get, and lazy TTL expiry. Which key gets evicted (FIFO vs LRU) is not asserted.
propTest(
  "LruMap stays bounded and coherent across set/get/delete/clear with TTL",
  property(
    gen.int({ min: 1, max: 4 }),
    gen.int({ min: 0, max: 5 }),
    gen.array(gen.int({ min: 0, max: 9 }), { maxLength: 40 }),
    (maxSize, ttl, codes) => {
      const realNow = Date.now;
      let now = 1_000;
      Date.now = () => now;
      try {
        const map = new LruMap<number, number>(maxSize, ttl);
        const shadow = new Map<number, { value: number; at: number }>();

        for (const code of codes) {
          now += code % 3;
          const key = (code >> 1) % 4;

          switch (code % 5) {
            case 0: {
              const value = code * 10 + 1;
              const before = [...map.keys()];
              map.set(key, value);
              shadow.set(key, { value, at: now });
              if (!before.includes(key) && before.length === maxSize) {
                const after = [...map.keys()];
                const evicted = before.filter((candidate) => !after.includes(candidate));
                if (after.length !== maxSize || !after.includes(key) || evicted.length !== 1) {
                  throw new Error(
                    `set(${key}) on a full map: ${JSON.stringify(before)} -> ${JSON.stringify(after)}`,
                  );
                }
                shadow.delete(evicted[0]!);
              }
              break;
            }
            case 1: {
              const got = map.get(key);
              const entry = shadow.get(key);
              const expired = entry !== undefined && ttl > 0 && now - entry.at > ttl;
              const expected = expired || entry === undefined ? undefined : entry.value;
              if (got !== expected) {
                throw new Error(
                  `get(${key}) at t=${now}: ${String(got)} for expected ${String(expected)}`,
                );
              }
              if (expired) {
                shadow.delete(key);
              }
              break;
            }
            case 2:
              map.delete(key);
              shadow.delete(key);
              break;
            case 3:
              map.clear();
              shadow.clear();
              break;
            default:
              break;
          }

          if (map.size > maxSize) {
            throw new Error(`size ${map.size} exceeds maxSize ${maxSize}`);
          }
          for (const [shadowKey, entry] of shadow) {
            if (ttl > 0 && now - entry.at > ttl) {
              continue;
            }
            if (map.get(shadowKey) !== entry.value) {
              throw new Error(
                `key ${shadowKey} at t=${now}: ${String(map.get(shadowKey))} for ${entry.value}`,
              );
            }
          }
          for (const mapKey of map.keys()) {
            if (!shadow.has(mapKey)) {
              throw new Error(`phantom key ${mapKey} at t=${now}`);
            }
          }
        }
      } finally {
        Date.now = realNow;
      }
    },
  ),
);
