import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import {
  SharedGenerationCancelled,
  finishShared,
  getSharedRecord,
  prepareShared,
  registerSharedAudit,
} from "../src/repository-diagnostics/source-shared-records.ts";

type SharedRecord = NonNullable<Awaited<ReturnType<typeof getSharedRecord>>>;

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((innerResolve) => {
    resolve = innerResolve;
  });
  return { promise, resolve };
}

function payload(): { audit: { ok: true; value: undefined }; mode: "negative"; module: undefined } {
  return { audit: { ok: true, value: undefined }, mode: "negative", module: undefined };
}

const FILES = ["a.ts", "b.ts", "c.ts", "d.ts"];

propTest(
  "shared records read each file once whatever order their reads resolve in",
  property(
    gen.array(gen.int({ min: 0, max: 99 }), { minLength: 1, maxLength: 4 }),
    async (order) => {
      const context = {};
      const handle = prepareShared(context, true, { files: 16, modulePayload: 1_000_000 });
      const calls = new Map<string, number>();
      const pending = new Map<string, Deferred<ReturnType<typeof payload>>>();

      registerSharedAudit(
        context,
        () => true,
        (filename) => {
          calls.set(filename, (calls.get(filename) ?? 0) + 1);
          const entry = deferred<ReturnType<typeof payload>>();
          pending.set(filename, entry);
          return entry.promise;
        },
      );

      const files = FILES.slice(0, order.length);
      const requests = files.map((file) => getSharedRecord(context, file, "audit"));
      if (requests.some((request) => request === undefined)) {
        throw new Error("a record was not shared");
      }

      for (const code of order) {
        pending.get(files[code % files.length]!)?.resolve(payload());
      }
      for (const file of files) {
        pending.get(file)?.resolve(payload());
      }

      const records = await Promise.all(requests as Promise<SharedRecord>[]);
      for (const [index, file] of files.entries()) {
        if (calls.get(file) !== 1) {
          throw new Error(`${file} read ${calls.get(file)} times`);
        }
        if (records[index]!.path !== file) {
          throw new Error(`${file} resolved as ${records[index]!.path}`);
        }
      }

      await finishShared(context, handle);
    },
  ),
);

propTest(
  "finishing or replacing a generation cancels in-flight records",
  property(gen.constantFrom("a.ts", "b.ts"), async (file) => {
    const context = {};

    const oldHandle = prepareShared(context, true);
    const oldPending = deferred<ReturnType<typeof payload>>();
    registerSharedAudit(
      context,
      () => true,
      () => oldPending.promise,
    );
    const oldRequest = getSharedRecord(context, file, "audit")!;

    const newHandle = prepareShared(context, true);
    registerSharedAudit(
      context,
      () => true,
      () => Promise.resolve(payload()),
    );
    const fresh = await getSharedRecord(context, file, "audit")!;

    oldPending.resolve(payload());
    let oldError: unknown;
    try {
      await oldRequest;
    } catch (error) {
      oldError = error;
    }
    if (!(oldError instanceof SharedGenerationCancelled)) {
      throw new Error(`old generation was not cancelled: ${String(oldError)}`);
    }
    if (fresh.path !== file) {
      throw new Error(`new generation resolved as ${fresh.path}`);
    }

    await finishShared(context, oldHandle);
    await finishShared(context, newHandle);
    if (getSharedRecord(context, file, "audit") !== undefined) {
      throw new Error("a record was shared after the last generation finished");
    }
  }),
);
