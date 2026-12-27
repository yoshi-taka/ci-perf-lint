/**
 * Count submodule sections in a `.gitmodules` git-config document.
 * Comments and unrelated config sections are ignored; names are case-sensitive
 * while the `submodule` section keyword is matched case-insensitively.
 */
export function countGitSubmoduleEntries(text: string): number {
  const names = new Set<string>();
  let inSubmodule = false;
  let currentName = "";
  let hasPath = false;

  const flush = () => {
    if (inSubmodule && currentName && hasPath) {
      names.add(currentName);
    }
  };

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith("#") || line.startsWith(";")) {
      continue;
    }
    const section = /^\[\s*submodule\s+"((?:[^"\\]|\\.)*)"\s*\](.*)$/i.exec(line);
    if (section) {
      flush();
      inSubmodule = true;
      currentName = section[1]!.replace(/\\(.)/g, "$1");
      hasPath = false;
      continue;
    }
    if (/^\[[^\]]*\]/.test(line)) {
      flush();
      inSubmodule = false;
      currentName = "";
      hasPath = false;
      continue;
    }
    if (!inSubmodule) {
      continue;
    }
    const key = /^([^=#;]+?)\s*=/.exec(line)?.[1]?.trim().toLowerCase();
    if (key === "path") {
      hasPath = true;
    }
  }
  flush();
  return names.size;
}
