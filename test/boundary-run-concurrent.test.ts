import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { runConcurrent } from "../src/rule-engine/utils.ts";

propTest(
  "runConcurrent keeps order, processes every item once and respects its bound",
  property(
    gen.array(gen.int({ min: 0, max: 9 }), { maxLength: 24 }),
    gen.int({ min: 1, max: 6 }),
    async (items, concurrency) => {
      let inFlight = 0;
      let maxInFlight = 0;
      let calls = 0;

      const results = await runConcurrent(
        items,
        async (item) => {
          calls += 1;
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          // Yield so sibling workers overlap instead of running to completion.
          await Promise.resolve();
          await Promise.resolve();
          inFlight -= 1;
          return item * 2;
        },
        concurrency,
      );

      const bound = Math.min(concurrency, items.length);
      if (calls !== items.length) {
        throw new Error(`${calls} call(s) for ${items.length} item(s)`);
      }
      if (maxInFlight > bound) {
        throw new Error(`${maxInFlight} concurrent call(s) with bound ${bound}`);
      }
      const expected = items.map((item) => item * 2);
      if (results.length !== expected.length || results.some((value, i) => value !== expected[i])) {
        throw new Error(`order lost: ${JSON.stringify(results)} for ${JSON.stringify(items)}`);
      }
    },
  ),
);
