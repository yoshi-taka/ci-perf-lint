// Usage: bun scripts/parity/docker.ts /absolute/old-ts-root /absolute/blood-executable
// Set PARITY_FILTER to rerun cases whose names contain a substring.
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";

const [tsRoot, bloodExe] = Bun.argv.slice(2);
if (Bun.argv.length !== 4 || !tsRoot || !bloodExe || !isAbsolute(tsRoot) || !isAbsolute(bloodExe)) {
  throw new Error("Expected absolute paths to the TypeScript checkout and Blood executable");
}
const { runCli } = await import(join(tsRoot, "src/main.ts"));

type Fixture = { name: string; files: Record<string, string>; args?: string[] };
const fixtures: Fixture[] = [];
const workflowPath = ".github/workflows/test.yml";
const workflow = (steps: string, jobOptions = "", workflowOptions = "") =>
  `name: test\non: push\n${workflowOptions}jobs:\n  test:\n    runs-on: ubuntu-latest\n${jobOptions}    steps:\n${steps}\n`;
const runStep = (command: string, options = "") =>
  `      - run: |\n${command
    .split("\n")
    .map((line) => `          ${line}`)
    .join("\n")}${options}`;
const build = (context = ".", dockerfile = "Dockerfile", extra = "") =>
  workflow(
    `      - uses: depot/build-push-action@v1\n        with:\n          context: ${context}\n          file: ${dockerfile}${extra}`,
  );

function docker(name: string, source: string, files: Fixture["files"] = {}) {
  fixtures.push({
    name: `docker/${name}`,
    files: { [workflowPath]: build(), Dockerfile: `${source}\n`, ".dockerignore": ".git\n", ...files },
    args: ["--repository-only"],
  });
}

const priorities = [
  ["maven-go-offline", "mvn dependency:go-offline", "pom.xml", "<project/>", "/root/.m2"],
  ["maven-build", "./mvnw clean package", "pom.xml", "<project/>", "/root/.m2"],
  ["gradle-dependencies", "./gradlew dependencies", "build.gradle.kts", "plugins { java }", "/root/.gradle"],
  [
    "gradle-build",
    "gradle build -x test",
    "settings.gradle",
    "rootProject.name = 'example'",
    "/root/.gradle",
  ],
  ["bundle-install", "bundle install", "Gemfile", "source 'https://rubygems.org'", "/usr/local/bundle/cache"],
  ["pnpm-unfrozen", "pnpm install --prod", "pnpm-lock.yaml", "lockfileVersion: '9.0'", "/pnpm/store"],
  ["uv-unfrozen", "uv sync --no-dev", "uv.lock", "version = 1", "/root/.cache/uv"],
  ["apt-upgrade", "apt-get upgrade -y", "", "", "/var/cache/apt"],
  ["go-build", "go build ./...", "go.mod", "module example.com/module\n\ngo 1.24", "/root/.cache/go-build"],
  [
    "cargo-locked",
    "cargo install ripgrep",
    "Cargo.toml",
    "[package]\nname = 'example'\nversion = '0.1.0'",
    "/root/.cargo/registry",
  ],
  ["apt-install", "apt-get install -y curl wget", "", "", "/var/lib/apt/lists"],
  ["npm-install", "npm install --omit=dev", "package-lock.json", "{}", "/root/.npm"],
];
for (const [name, command, manifest, content, cache] of priorities) {
  const [executable, ...args] = command.split(" ");
  const json = JSON.stringify([executable, ...args]);
  const variations = {
    plain: command,
    exec: json,
    "exec-shell": JSON.stringify(["/bin/sh", "-c", command]),
    "exec-nonstring": `[${JSON.stringify(executable)},42]`,
    "quoted-executable": `"${executable}" ${args.join(" ")}`,
    "escaped-executable": `${executable.slice(0, -1)}\\${executable.slice(-1)} ${args.join(" ")}`,
    wrapper: `env CI=1 ${command}`,
    assignment: `CI=1 ${command}`,
    chained: `echo ok && ${command}`,
    conditional: `if [ -f marker ]; then ${command}; fi`,
    "shell-group": `(${command})`,
    "shell-literal": `printf '%s' '${command}'`,
    continuation: `${executable} \\\n# skip this comment\n\t${args.join(" ")}`,
    heredoc: `<<-'EOS'\n\t${command}\n\tEOS`,
    "heredoc-literal": `cat <<'EOS' >/tmp/script\n${command}\nEOS`,
    cache: `--mount=type=cache,target=${cache} ${command}`,
    "cache-alias": `--mount=target=${cache}/.,type=cache ${command}`,
    "cache-quoted": `--mount="type=cache,target=${cache}" ${command}`,
    "cache-unrelated": `--mount=type=cache,target=/unrelated ${command}`,
    "mount-bind": `--mount=type=bind,target=${cache} ${command}`,
    "mount-multiple": `--mount=type=bind,target=/input --mount=type=cache,target=${cache} ${command}`,
    "mount-escaped": `--mount=type=cache,target=${cache.replace("/", "\\/")} ${command}`,
    "mount-before-json": `--mount=type=cache,target=${cache} ${json}`,
    "malformed-mount": `--mount='type=cache,target=${cache} ${command}`,
  };
  for (const [variation, run] of Object.entries(variations)) {
    docker(
      `${name}/${variation}`,
      `FROM debian:12\nWORKDIR /src\nRUN ${run}`,
      manifest ? { [manifest]: content } : {},
    );
  }
}

const dockerVariations = {
  "stage-from-alias": "FROM node:22 AS tools\nRUN npm ci\nFROM tools AS app\nCOPY . .",
  "stage-copy-alias-case":
    "FROM node:22 AS Tools\nRUN npm ci\nFROM alpine:3.22\nCOPY --from=tools /src/dist /app",
  "stage-copy-numeric": "FROM node:22 AS tools\nRUN npm ci\nFROM alpine:3.22\nCOPY --from=0 /src/dist /app",
  "stage-copy-quoted":
    'FROM node:22 AS tools\nRUN npm ci\nFROM alpine:3.22\nCOPY --from="tools" ["/src/dist","/app"]',
  "stage-bind-from":
    "FROM node:22 AS tools\nRUN npm ci\nFROM alpine:3.22\nRUN --mount=type=bind,from=tools,source=/src,target=/tmp cp -r /tmp/dist /app",
  "stage-base-expand": "ARG BASE=node:22\nFROM ${BASE} AS builder\nRUN npm ci\nFROM builder AS app\nCOPY . .",
  "stage-order":
    "FROM debian:12 AS base\nRUN npm ci\nFROM base AS final\nENV npm_config_cache=/x\nRUN --mount=type=cache,target=/x npm ci",
  "stage-user-home":
    "FROM node:22 AS base\nUSER node\nFROM base\nRUN --mount=type=cache,target=/home/node/.npm npm ci",
  "stage-reset":
    "FROM node:22 AS base\nENV npm_config_cache=/x\nFROM node:22\nRUN --mount=type=cache,target=/x npm ci",
  "copy-link": "FROM alpine:3.22\nCOPY --link app.txt /app.txt",
  "copy-link-with-source":
    "FROM alpine:3.22 AS build\nCOPY app.txt /app.txt\nFROM scratch\nCOPY --link --from=build /app.txt /",
  "copy-broad-json": 'FROM node:22\nWORKDIR /app\nCOPY [".","./"]\nRUN npm ci',
  "copy-broad-escaped": "FROM node:22\nWORKDIR /app\nCOPY \\./ ./\nRUN npm ci",
  "copy-invalid-json": 'FROM node:22\nCOPY [".",3]\nRUN npm ci',
  "copy-escaped-space": "FROM alpine:3.22\nCOPY hello\\ world /tmp/\nRUN chown -R user:user /tmp",
  "copy-json-space":
    'FROM alpine:3.22\nCOPY ["hello world","/tmp/hello world"]\nRUN chown user:user "/tmp/hello world"',
  "copy-json-unicode": String.raw`FROM alpine:3.22
COPY ["hello\u0020world","/tmp/hello\u0020world"]
RUN chown user:user "/tmp/hello world"`,
  "copy-json-trailing-comma":
    'FROM alpine:3.22\nCOPY ["hello","/tmp/hello",]\nRUN chown user:user /tmp/hello',
  "copy-json-invalid-escape": String.raw`FROM alpine:3.22
COPY ["hello","/tmp/\hello"]
RUN chown user:user /tmp/hello`,
  "copy-json-invalid-keyword-isolation":
    'FROM alpine:3.22 AS build\nRUN echo data\nFROM scratch\nCOPY --from=build ["hello","/tmp/hello",]',
  "add-json-trailing-comma": 'FROM alpine:3.22\nADD ["hello","/tmp/hello",]',
  "add-json-absolute-url": String.raw`FROM alpine:3.22
ADD ["https:\u002f\u002fexample.com/app.tar.gz","/opt/"]`,
  "copy-archive":
    'FROM alpine:3.22\nCOPY ["hello world.tar","/tmp/hello world.tar"]\nRUN tar -xf "/tmp/hello world.tar" -C /opt',
  "add-url": "FROM alpine:3.22\nADD https://example.com/app.tar.gz /opt/",
  "add-local-json": 'FROM alpine:3.22\nADD ["app.txt","/app.txt"]',
  "add-local-heredoc": "FROM alpine:3.22\nADD <<-EOF /app.txt\n\thello\n\tEOF",
  "run-workdir-normalize":
    "FROM alpine:3.22\nWORKDIR /app\nRUN cd sub/../dist/ && make\nRUN cd sub/../dist/ && make test",
  "run-workdir-nbsp": "FROM alpine:3.22\nRUN\u00a0cd /app && make\nRUN\u00a0cd /app && make test",
  "escape-backtick": "# escape=`\nFROM debian:12\nRUN apt-get `\n  upgrade -y\n",
  "escape-continuation-inline": "FROM alpine:3.22\nRUN apk add \\\n  curl \\\t\n  wget",
  "escape-bom-crlf": "\uFEFF# escape=`\r\nFROM debian:12\r\nRUN apt-get `\r\n  upgrade -y\r",
  "heredoc-multi":
    "FROM debian:12\nRUN cat <<A 3<<-'B'\nRUN apt-get upgrade\nA\n\tFROM latest\n\tB\nRUN apt-get upgrade -y",
  "heredoc-onbuild": "FROM debian:12 AS builder\nONBUILD RUN <<EOF\nRUN apt-get upgrade\nEOF\nFROM builder",
  "heredoc-unterminated": 'FROM debian:12\nRUN cat <<"EOF"\nRUN apt-get upgrade',
  "heredoc-embedded-redirect": "FROM debian:12\nRUN cat<<EOF\nRUN apt-get upgrade -y\nEOF",
  "heredoc-arithmetic": "FROM debian:12\nRUN echo $((2<<4))\nRUN apt-get upgrade -y",
  "heredoc-escaped-delimiter":
    "FROM debian:12\nRUN cat <<E\\OF\nRUN apt-get upgrade\nEOF\nRUN apt-get upgrade -y",
  "heredoc-composed-delimiter": `FROM debian:12\nRUN cat <<'E'OF\nRUN apt-get upgrade\nEOF\nRUN apt-get upgrade -y`,
  "heredoc-empty-delimiter": "FROM debian:12\nRUN cat <<''\necho data\n\nRUN apt-get upgrade -y",
  "heredoc-onbuild-invalid-instruction": "FROM debian:12\nONBUILD NOTREAL <<EOF\nRUN apt-get upgrade -y\nEOF",
  "heredoc-header-flag": 'FROM debian:12\nRUN --mount=type=secret,id="bad <<EOF\nRUN apt-get upgrade -y\nEOF',
  "heredoc-apt-inline": "FROM debian:12\nRUN <<EOF\napt-get upgrade -y\nEOF",
  "apt-exec-escaped": String.raw`FROM debian:12
RUN ["apt-\u0067et","upgrad\u0065","-y"]`,
  "apt-onbuild": "FROM debian:12\nONBUILD RUN apt-get upgrade -y",
  "apt-onbuild-json-invalid": 'FROM debian:12\nONBUILD RUN ["apt-get","upgrade",]',
  "apt-bare-command": "FROM debian:12\nRUN apt-get",
  "apt-options-skipped": "FROM debian:12\nRUN apt-get -o upgrade update",
  "apt-simulate": "FROM debian:12\nRUN apt-get update && apt-get -s dist-upgrade",
  "apt-cross-command": "FROM debian:12\nRUN apt-get install upgrade",
  "apt-redirection": "FROM debian:12\nRUN apt-get upgrade >/dev/null",
};
for (const [name, source] of Object.entries(dockerVariations)) docker(name, source);
for (const context of [
  "./services/api",
  "./services/api/../api",
  "./services//api",
  "./services/with space",
]) {
  for (const file of [
    "services/api/app.container",
    "services/api/../api/app.container",
    "services/with space/app.container",
  ]) {
    docker(`build-path/${context}/${file}`, "FROM scratch", {
      [workflowPath]: build(JSON.stringify(context), JSON.stringify(file)),
      [file.replace("/../api", "")]: "FROM node:latest\nCOPY . .\nRUN npm ci\n",
      "services/api/package-lock.json": "{}",
      "services/with space/package-lock.json": "{}",
    });
  }
}

const db = "services:\n  db:\n    image: postgres:17\n";
const redis = "  cache:\n    image: redis:7\n";
function compose(name: string, command: string, files: Fixture["files"], job = "", main = "", step = "") {
  fixtures.push({
    name: `compose/${name}`,
    files: { [workflowPath]: workflow(runStep(command, step), job, main), ...files },
  });
}
const composeCommands = {
  default: "docker compose up -d",
  legacy: "docker-compose up -d",
  "file-short": "docker compose -f configs/base.custom up",
  "file-long": "docker compose --file=configs/base.custom up",
  "file-concatenated": "docker compose -fconfigs/base.custom up",
  "file-after-up": "docker compose up -f configs/base.custom",
  "file-quoted": "docker compose -f 'configs/base custom' up",
  "file-escaped": "docker compose -f configs/base\\ custom up",
  "file-repeat": "docker compose -f configs/base.custom -f configs/override.custom up",
  "file-short-equals": "docker compose -f=configs/base.custom up",
  "env-file": "COMPOSE_FILE=configs/base.custom docker compose up",
  sudo: "sudo -E docker compose up",
  "wrapper-env": "env COMPOSE_FILE=configs/base.custom docker compose up",
  "cwd-cd": "cd ./configs// && docker compose up",
  "cwd-subshell": "(cd configs && docker compose up)\ndocker compose up",
  "cwd-conditional": "if test -d configs; then cd configs; fi\ndocker compose up",
  "cwd-normalize": "cd ./configs/../configs && docker compose up",
  "project-directory": "docker compose --project-directory configs up",
  "project-directory-file": "docker compose --project-directory=configs -f base.custom up",
  "profile-named": "docker compose --profile ci up",
  "profile-wildcard": "docker compose --profile '*' up",
  "run-selected": "docker compose run --rm cache",
  "run-no-deps": "docker compose run --no-deps cache",
  "start-selected": "docker compose start cache",
  "docker-context": "docker --context default compose up",
};
const dbVariants = {
  bare: db,
  "tmpfs-string": `${db}    tmpfs: /var/lib/postgresql/data:rw,size=64m\n`,
  "tmpfs-path": `${db}    tmpfs: ["/var/lib//postgresql/data/"]\n`,
  "tmpfs-volume": `${db}    volumes: [{ type: tmpfs, target: /var/lib/postgresql/data }]\n`,
  "pgdata-env": `${db}    environment: [PGDATA=/custom/db]\n    tmpfs: ["/custom:rw"]\n`,
  "command-array": `${db}    command: ["postgres", "-c", "fsync=off"]\n`,
  "profile-dependency": `${db}    profiles: [ci]\n${redis}    depends_on: [db]\n`,
};
for (const [name, command] of Object.entries(composeCommands)) {
  for (const [variant, definition] of Object.entries(dbVariants)) {
    compose(`${name}/${variant}`, command, {
      "compose.yml": definition + (variant === "profile-dependency" ? "" : redis),
      "configs/compose.yaml": definition,
      "configs/base.custom": definition,
      "configs/base custom": definition,
      "configs/override.custom": "services:\n  db:\n    command: [postgres, -c, fsync=off]\n",
    });
  }
}
for (const command of ["docker compose up", "docker compose -f explicit.custom up"]) {
  compose(
    `file-precedence/${command}`,
    command,
    {
      "selected/first.custom": db,
      "selected/second.custom": db,
      "selected/explicit.custom": db,
      "selected/compose.yml": db,
    },
    "    env: { COMPOSE_FILE: second.custom }\n",
    "env: { COMPOSE_FILE: compose.yml }\n",
    "\n        working-directory: selected\n        env: { COMPOSE_FILE: first.custom }",
  );
}
for (const [name, definition] of Object.entries({
  "volumes-unicode-tab": `${db}    tmpfs: "/tmp\\u00a0/var/lib/postgresql/data"\n`,
  "volumes-array-unicode-tab": `${db}    tmpfs: ["/tmp\\u2003/var/lib/postgresql/data"]\n`,
  "malformed-yaml": `${db}    command: [broken\n`,
  "yaml-duplicate-image": `${db}    image: postgres:18\n`,
  "yaml-merge": `x-db: &db\n  image: postgres:17\nservices:\n  db:\n    <<: *db\n`,
  "yaml-alias": `x-db: &db\n  image: postgres:17\nservices:\n  db: *db\n`,
  "yaml-defined-include": `include: null\n${db}`,
  "unknown-image": db.replace("postgres:17", '"postgres:${MAJOR}"'),
  "service-order": `${db}  mysql:\n    image: mysql:8\n  mongodb:\n    image: mongo:8\n`,
  "none-deployed": `${db}    profiles: [ci]\n`,
  "negative-profiles": `${db}    profiles: [-]\n`,
  "mongodb-empty-dbpath":
    'services:\n  db:\n    image: mongo:8\n    command: ["mongod", "--dbpath", "/my-data"]\n    tmpfs: ["/my-data"]\n',
})) {
  compose(`yaml/${name}`, "docker compose up", { "compose.yml": definition });
}
for (const spec of [
  ".",
  "{context: ., dockerfile: Buildfile}",
  "{context: ./app, dockerfile: ../Buildfile}",
  "{context: ./app, target: prebuilt}",
  "{context: ./app, dockerfile_inline: 'FROM alpine:latest'}",
]) {
  const services = `services:\n  app:\n    build: ${spec}\n`;
  fixtures.push({
    name: `compose/buildkite/${spec}`,
    files: {
      "compose.yaml": services,
      ".buildkite/pipeline.yml":
        "steps:\n  - command: test\n    plugins:\n      - docker-compose#v5.12.1:\n          run: app\n  - command: test2\n    plugins:\n      - docker-compose#v5.12.1:\n          run: app\n",
    },
  });
  compose(`build/${spec}`, "docker compose build app", {
    "compose.yaml": services,
    Dockerfile: "FROM alpine:latest\nRUN apk add curl\n",
    Buildfile: "FROM alpine:latest\nRUN apk add curl\n",
    "app/Dockerfile":
      "FROM node:latest AS prebuilt\nRUN npm ci\nFROM scratch\nCOPY --from=prebuilt /app /app\n",
  });
}
for (const fields of [
  "",
  "        options: --cpus 2\n",
  "        options: --entrypoint java\n",
  "        env: { JAVA_OPTS: '-Xmx1g' }\n",
  "        volumes: [ './elasticmq.conf:/opt/elasticmq.conf' ]\n",
]) {
  fixtures.push({
    name: `docker/elasticmq-service/${fields.trim() || "default"}`,
    files: {
      [workflowPath]: workflow(
        runStep("echo testing"),
        `    services:\n      queue:\n        image: softwaremill/elasticmq:1.6.7\n${fields}`,
      ),
    },
  });
}

type Finding = {
  ruleId: string;
  message: string;
  location?: { path?: string; line?: number; column?: number };
};
function describe(finding: Finding) {
  const loc = finding.location;
  return `${finding.ruleId} ${loc?.path ?? ""}:${loc?.line ?? ""}:${loc?.column ?? ""} ${finding.message}`;
}

const selected = fixtures.filter(
  (fixture) => !process.env.PARITY_FILTER || fixture.name.includes(process.env.PARITY_FILTER),
);
if (!selected.length) throw new Error("No cases match PARITY_FILTER");
const scratch = await mkdtemp(join(tmpdir(), "docker-parity-"));
const hits = new Map<string, number>();
let mismatches = 0;
try {
  for (const [index, fixture] of selected.entries()) {
    const root = join(scratch, String(index));
    for (const [name, content] of Object.entries(fixture.files)) {
      const path = join(root, name);
      await mkdir(dirname(path), { recursive: true });
      await Bun.write(path, content);
    }
    const args = [
      ".",
      "--format",
      "json",
      "--mode",
      "exploratory",
      "--findings-only",
      ...(fixture.args ?? []),
    ];
    const child = Bun.spawn([bloodExe, ...args], {
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 10_000,
    });
    let tsOutput = "";
    let tsError = "";
    const [tsExit, bloodExit, bloodOutput, bloodError] = await Promise.all([
      runCli(args, root, {
        log: (text: string) => {
          tsOutput += `${text}\n`;
        },
        error: (text: string) => {
          tsError += `${text}\n`;
        },
      }),
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    let tsFindings: Finding[];
    let bloodFindings: Finding[];
    try {
      tsFindings = JSON.parse(tsOutput);
      bloodFindings = JSON.parse(bloodOutput);
      if (!Array.isArray(tsFindings) || !Array.isArray(bloodFindings))
        throw new Error("Expected finding arrays");
    } catch {
      mismatches++;
      console.log(`${fixture.name}: invalid CLI output`, {
        tsExit,
        bloodExit,
        tsOutput,
        bloodOutput,
        tsError,
        bloodError,
      });
      continue;
    }
    for (const ruleId of new Set(tsFindings.map((finding) => finding.ruleId))) {
      hits.set(ruleId, (hits.get(ruleId) ?? 0) + 1);
    }
    if (tsExit === bloodExit && tsError === bloodError && isDeepStrictEqual(tsFindings, bloodFindings))
      continue;
    mismatches++;
    const onlyTs = tsFindings.filter(
      (finding) => !bloodFindings.some((other) => isDeepStrictEqual(finding, other)),
    );
    const onlyBlood = bloodFindings.filter(
      (finding) => !tsFindings.some((other) => isDeepStrictEqual(finding, other)),
    );
    console.log(`${fixture.name}: TS exit ${tsExit}, Blood exit ${bloodExit}`);
    for (const finding of onlyTs) console.log(`  TS    ${describe(finding)}`);
    for (const finding of onlyBlood) console.log(`  Blood ${describe(finding)}`);
    if (tsError !== bloodError) console.log({ tsError, bloodError });
    if (!onlyTs.length && !onlyBlood.length && !isDeepStrictEqual(tsFindings, bloodFindings)) {
      console.log("  finding order or multiplicity differs");
    }
  }
} finally {
  await rm(scratch, { recursive: true, force: true });
}
console.log(
  `${selected.length - mismatches}/${selected.length} cases match; TS rule occurrences by fixture:`,
);
console.log(JSON.stringify(Object.fromEntries([...hits.entries()].sort()), null, 2));
if (mismatches) process.exitCode = 1;
