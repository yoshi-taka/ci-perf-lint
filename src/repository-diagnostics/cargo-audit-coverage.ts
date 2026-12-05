import { cargoProjectIndex, cargoRelativePath, type CargoWorkspace } from "../cargo-projects.ts";
import { shellInvocations } from "../rules/shared/shell-invocations.ts";
import {
  createRustTestProjectReader,
  rustWorkflowDirectory,
} from "../rules/shared/rust-test-project.ts";
import type { RepositoryDiagnosticContext } from "./collector-types.ts";

/** Executed check coverage, not repository-wide installation/name evidence. */
export async function collectCargoAuditCoverage(context: RepositoryDiagnosticContext) {
  const index = cargoProjectIndex(context.scanContext);
  const read = createRustTestProjectReader(context.scanContext, true);
  const workspaces = new Map<string, CargoWorkspace>();
  const checkedWorkspaces = new Set<string>(),
    uncertainWorkspaces = new Set<string>();
  const recursiveRoots: string[] = [];
  let unknownCoverage = false;
  const root = await index.resolve(".", true);
  if (root) {
    workspaces.set(root.directory, root);
  }
  for (const workflow of context.workflows) {
    for (const job of workflow.jobs) {
      for (const step of job.steps) {
        if (/^bnjbvr\/cargo-machete@/.test(step.uses ?? "")) {
          const checkouts = job.steps.filter((s) => /^actions\/checkout@/.test(s.uses ?? ""));
          if (
            checkouts.length > 1 ||
            checkouts[0]?.with?.repository !== undefined ||
            (step.with && Object.keys(step.with).length)
          ) {
            unknownCoverage = true;
          } else {
            recursiveRoots.push(".");
          }
        }
        for (const [tool, ...input] of shellInvocations(step.run ?? "", false)) {
          let args = input,
            action: string | undefined;
          if (tool === "cargo") {
            if (args[0]?.startsWith("+")) {
              args = args.slice(1);
            }
            action = args[0];
            args = args.slice(1);
          } else if (/^cargo-(?:shear|machete|udeps)$/.test(tool ?? "")) {
            action = tool!.slice(6);
          } else {
            continue;
          }
          const audit = ["shear", "machete", "udeps"].includes(action ?? "");
          if (
            !audit &&
            !["build", "check", "test", "bench", "clippy", "doc", "run", "nextest"].includes(
              action ?? "",
            )
          ) {
            continue;
          }
          if (args.some((arg) => ["--help", "-h", "--version", "-V"].includes(arg))) {
            continue;
          }
          if (action === "machete") {
            const cwd = rustWorkflowDirectory(workflow, job, step);
            const paths: string[] = [];
            let unknown = cwd === undefined;
            for (const arg of args) {
              if (["--with-metadata", "--json", "--quiet"].includes(arg)) {
                continue;
              }
              const target =
                cwd === undefined || arg.startsWith("-") ? undefined : cargoRelativePath(cwd, arg);
              if (target === undefined || target.includes("*") || !(await index.owned(target))) {
                unknown = true;
              } else {
                paths.push(target);
              }
            }
            if (unknown) {
              unknownCoverage = true;
            } else {
              recursiveRoots.push(...(paths.length ? paths : [cwd!]));
            }
            const project = await read(workflow, job, step, []);
            if (project) {
              workspaces.set(project.directory, project.workspace);
            }
            continue;
          }
          const project = await read(workflow, job, step, args);
          if (!project) {
            if (audit) {
              unknownCoverage = true;
            }
            continue;
          }
          workspaces.set(project.directory, project.workspace);
          if (!audit) {
            continue;
          }
          const scopeArgs = args.filter(
            (arg) =>
              ![
                "--deny-warnings",
                "--fix",
                "--expand",
                "--all-targets",
                "--all-features",
                "--workspace",
                "--all",
              ].includes(arg) && !arg.startsWith("--format="),
          );
          if (
            scopeArgs.length ||
            (action === "udeps" &&
              project.workspace.metadata.hasWorkspace &&
              !args.some((arg) => ["--workspace", "--all"].includes(arg)))
          ) {
            uncertainWorkspaces.add(project.directory);
          } else {
            checkedWorkspaces.add(project.directory);
          }
        }
      }
    }
  }
  return {
    workspaces: [...workspaces.values()].sort((a, b) => a.directory.localeCompare(b.directory)),
    covered: (workspace: string, directory: string) =>
      checkedWorkspaces.has(workspace) ||
      recursiveRoots.some(
        (base) => base === "." || directory === base || directory.startsWith(`${base}/`),
      ),
    uncertain: (workspace: string) => unknownCoverage || uncertainWorkspaces.has(workspace),
  };
}
