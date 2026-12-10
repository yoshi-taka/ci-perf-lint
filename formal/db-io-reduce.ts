/** Optional Bun + Z3/WASM check for db-io-reduce's database decision.
 * Model scope: facts after YAML/shell parsing (tmpfs presence, flush config,
 * PGDATA visibility). Image and option parsing is connected by finite
 * differential tables, not proved.
 */
import assert from "node:assert/strict";
import { init, killThreads, type Bool as Z3Bool } from "z3-solver";
import {
  detectDbType,
  postgresTmpfsPath,
  serviceIsOptimized,
  textHasFlushConfig,
  type DbType,
} from "../src/rules/shared/db-io-decision.ts";

const api = await init();
try {
  const context = new api.Context("dbIoReduce");
  const { Bool, Int, Solver } = context;
  const And = context.And.bind(context),
    Not = context.Not.bind(context),
    Or = context.Or.bind(context);
  const solver = new Solver();
  solver.set("timeout", 10_000);

  async function check(formula: Z3Bool<"dbIoReduce">, expected: "sat" | "unsat") {
    solver.reset();
    solver.add(formula);
    const actual = await solver.check();
    assert.equal(
      actual,
      expected,
      `Expected ${expected}; got ${actual}${actual === "unknown" ? ` (${solver.reasonUnknown()})` : ""}: ${formula.sexpr()}`,
    );
  }

  // --- Abstract service decision: tmpfs or a supported flush config. ---
  const tmpfs = Bool.const("tmpfs");
  const config = Bool.const("config");
  const supportsConfig = Bool.const("supportsConfig");
  const decision = Or(tmpfs, And(config, supportsConfig));

  // A tmpfs mount always counts as optimized.
  await check(And(tmpfs, Not(decision)), "unsat");
  // Without tmpfs, optimization requires a config the DB actually supports.
  await check(And(decision, Not(tmpfs), Not(config)), "unsat");
  await check(And(decision, Not(tmpfs), Not(supportsConfig)), "unsat");

  // Broken-model control: treating any config as supported is detectable.
  const ignoresSupport = config;
  await check(And(ignoresSupport, Not(supportsConfig), Not(decision)), "sat");

  // Differential: every DB type against concrete docker-option strings.
  const dbTypes: DbType[] = [
    "mysql",
    "postgres",
    "mongodb",
    "clickhouse",
    "cockroachdb",
    "minio",
    "kafka",
    "rabbitmq",
  ];
  const optionCases = [
    "",
    "--tmpfs /var/lib/mysql",
    "--mount type=tmpfs,destination=/data",
    "--innodb_flush_log_at_trx_commit=2",
    "-c fsync=off",
    "--store type=mem",
    "--unrelated flag",
  ];
  const configDetected = (dbType: DbType, options: string): boolean =>
    dbType === "mysql"
      ? options.includes("innodb_flush_log_at_trx_commit")
      : dbType === "postgres"
        ? options.includes("fsync=off") || options.includes("-c fsync")
        : dbType === "cockroachdb"
          ? /--store[= ]type=mem\b/.test(options)
          : false;
  const tmpfsDetected = (options: string): boolean =>
    options.includes("--tmpfs") || /--mount(?:=|\s+)type=tmpfs\b/.test(options);

  let compared = 0;
  for (const dbType of dbTypes) {
    for (const options of optionCases) {
      const actual = serviceIsOptimized(dbType, options);
      solver.reset();
      solver.add(tmpfs.eq(tmpfsDetected(options)));
      solver.add(config.eq(configDetected(dbType, options)));
      solver.add(
        supportsConfig.eq(
          dbType === "mysql" || dbType === "postgres" || dbType === "cockroachdb",
        ),
      );
      solver.add(decision.eq(actual));
      assert.equal(
        await solver.check(),
        "sat",
        `Z3 and TS disagree on ${dbType} ${JSON.stringify(options)}`,
      );
      compared += 1;
    }
  }

  // Compose-services path only sees the command text; for non-postgres DBs it
  // must agree with the docker-run decision on that same text.
  for (const dbType of dbTypes) {
    if (dbType === "postgres") {
      continue;
    }
    for (const options of optionCases) {
      assert.equal(
        serviceIsOptimized(dbType, options),
        tmpfsDetected(options) || textHasFlushConfig(dbType, options),
        `compose/docker disagreement on ${dbType} ${JSON.stringify(options)}`,
      );
    }
  }

  // --- PostgreSQL data-directory resolution. ---
  const pgdataValid = Bool.const("pgdataValid");
  const pgdataPresent = Bool.const("pgdataPresent");
  const bitnami = Bool.const("bitnami");
  const majorDefined = Bool.const("majorDefined");
  const major = Int.const("major");
  const resolved = Int.const("resolved"); // 0 undefined, 1 root, 2 data, 3 bitnami, 4 PGDATA

  const pathCaseList = [
    And(pgdataValid, resolved.eq(4)),
    And(Not(pgdataValid), pgdataPresent, resolved.eq(0)),
    And(Not(pgdataPresent), bitnami, resolved.eq(3)),
    And(Not(pgdataPresent), Not(bitnami), majorDefined, major.ge(18), resolved.eq(1)),
    And(Not(pgdataPresent), Not(bitnami), majorDefined, major.lt(18), resolved.eq(2)),
    And(Not(pgdataPresent), Not(bitnami), Not(majorDefined), resolved.eq(0)),
  ];
  const pathCases = Or(...pathCaseList);
  const pathInputs = Or(
    pgdataValid,
    And(Not(pgdataValid), pgdataPresent),
    And(Not(pgdataPresent), bitnami),
    And(Not(pgdataPresent), Not(bitnami), majorDefined),
    And(Not(pgdataPresent), Not(bitnami), Not(majorDefined)),
  );
  const pathAssumptions = And(
    context.Implies(pgdataValid, pgdataPresent),
    context.Implies(majorDefined, major.ge(0)),
  );
  // Every legal fact combination matches at least one case.
  await check(And(pathAssumptions, Not(pathInputs)), "unsat");
  // Cases are pairwise disjoint, so at most one resolution applies.
  for (let i = 0; i < pathCaseList.length; i += 1) {
    for (let j = i + 1; j < pathCaseList.length; j += 1) {
      await check(And(pathCaseList[i]!, pathCaseList[j]!), "unsat");
    }
  }
  // Valid PGDATA wins over every other source.
  await check(And(pathAssumptions, pathCases, pgdataValid, Not(resolved.eq(4))), "unsat");

  const pathKind = (value: string | undefined): number =>
    value === undefined
      ? 0
      : value === "/var/lib/postgresql"
        ? 1
        : value === "/var/lib/postgresql/data"
          ? 2
          : value.startsWith("/bitnami/")
            ? 3
            : 4;

  const pathTable: [string, Record<string, unknown> | undefined, number][] = [
    ["postgres:17", undefined, 2],
    ["postgres:17.5", undefined, 2],
    ["postgres:18", undefined, 1],
    ["postgres:18.1", undefined, 1],
    ["postgres", undefined, 0],
    ["bitnami/postgresql:16", undefined, 3],
    ["postgres:17", { PGDATA: "/custom/data" }, 4],
    ["postgres:17", { PGDATA: "relative" }, 0],
    ["postgres:17", { PGDATA: "" }, 0],
  ];
  let pathsCompared = 0;
  for (const [image, env, expected] of pathTable) {
    const actual = pathKind(postgresTmpfsPath(image, env));
    assert.equal(actual, expected, `postgres tmpfs path for ${image} ${JSON.stringify(env)}`);
    solver.reset();
    solver.add(pgdataPresent.eq(env?.PGDATA !== undefined));
    solver.add(
      pgdataValid.eq(
        typeof env?.PGDATA === "string" && /^\/[\w/.-]+$/.test(env.PGDATA),
      ),
    );
    solver.add(bitnami.eq(expected === 3));
    solver.add(majorDefined.eq(expected === 1 || expected === 2));
    if (expected === 1 || expected === 2) {
      solver.add(major.eq(expected === 1 ? 18 : 17));
    }
    solver.add(resolved.eq(actual));
    assert.equal(await solver.check(), "sat", `path model rejects ${image}`);
    pathsCompared += 1;
  }

  // --- Image detection table. ---
  const imageTable: [string, DbType | undefined][] = [
    ["mysql:8", "mysql"],
    ["bitnami/mariadb:latest", "mysql"],
    ["postgres:16", "postgres"],
    ["bitnami/postgresql:16", "postgres"],
    ["mongo:7", "mongodb"],
    ["clickhouse/clickhouse-server:24", "clickhouse"],
    ["cockroachdb/cockroach:v23", "cockroachdb"],
    ["minio/minio:latest", "minio"],
    ["apache/kafka:3", "kafka"],
    ["rabbitmq:3", "rabbitmq"],
    ["ghcr.io/acme/postgres:16", "postgres"],
    ["docker.io/library/postgres@sha256:abc", "postgres"],
    ["redis:7", undefined],
  ];
  for (const [image, expected] of imageTable) {
    assert.equal(detectDbType(image), expected, `db type for ${image}`);
  }

  console.log(
    `Z3 db-io-reduce properties passed; ${compared} option decisions, ${pathsCompared} path cases and ${imageTable.length} image cases match TS.`,
  );
} finally {
  await killThreads(api.em);
}
