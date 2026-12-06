import { getFullRepositoryFixtureReport } from "./helpers.ts";

export function getFixtureReport(
  cwd: string,
  options: Parameters<typeof getFullRepositoryFixtureReport>[1],
) {
  return getFullRepositoryFixtureReport(cwd, options);
}
