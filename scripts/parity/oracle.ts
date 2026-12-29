import { join } from "node:path";
const [ts, root, ...args] = process.argv.slice(2);
const { runCli } = await import(join(ts, "src/main.ts"));
let stdout = "",
  stderr = "";
const exit = await runCli(args, root, {
  log: (s: string) => (stdout += s + "\n"),
  error: (s: string) => (stderr += s + "\n"),
});
process.stdout.write(JSON.stringify({ exit, stderr, report: JSON.parse(stdout) }));
