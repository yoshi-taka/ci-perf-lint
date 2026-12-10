import path from "node:path";
import { fixtureNames } from "./fixtures.generated.ts";

const fixturesDir = path.resolve(import.meta.dir, "fixtures");

const cache = new Map<string, string>();

function resolve(key: string): string {
  let cached = cache.get(key);
  if (!cached) {
    cached = path.resolve(fixturesDir, key);
    cache.set(key, cached);
  }
  return cached;
}

export const fixtures = new Proxy<{ [K in keyof typeof fixtureNames]: string }>(
  {} as { [K in keyof typeof fixtureNames]: string },
  {
    get(_, key: string) {
      const name = (fixtureNames as Record<string, string>)[key];
      if (!name) {
        return undefined;
      }
      return resolve(name);
    },
    ownKeys() {
      return Reflect.ownKeys(fixtureNames);
    },
    getOwnPropertyDescriptor() {
      return { enumerable: true, configurable: true };
    },
  },
);
