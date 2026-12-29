// Offsets are UTF-16 indices into the original source. Never chain mutations.
export type Mutant = {
  file: string;
  line: number;
  column: number;
  start: number;
  from: string;
  to: string;
  kind: string;
  context: string;
};

// Skip literals (including ${...} expressions), comments, and nested strings
// inside interpolations. Keep offsets and line breaks intact.
function mask(source: string) {
  const chars = source.split("");
  let i = 0;
  function skip() {
    if (source[i] !== "\n") chars[i] = " ";
    i++;
  }
  function quoted(quote: string) {
    skip();
    while (i < source.length) {
      if (source[i] === quote) return skip();
      if (source[i] === "\\" || (quote === '"' && source.startsWith("$$", i))) {
        skip();
        if (i < source.length) skip();
      } else if (quote === '"' && source.startsWith("${", i)) {
        skip();
        skip();
        code(true);
      } else skip();
    }
    throw Error("Unterminated Blood literal");
  }
  function code(interpolation: boolean) {
    let depth = 1;
    while (i < source.length) {
      if (source.startsWith("//", i)) {
        while (i < source.length && source[i] !== "\n") skip();
      } else if (source.startsWith("/*", i)) {
        let nesting = 0;
        do {
          if (source.startsWith("/*", i)) {
            nesting++;
            skip();
            skip();
          } else if (source.startsWith("*/", i)) {
            nesting--;
            skip();
            skip();
          } else skip();
        } while (nesting && i < source.length);
        if (nesting) throw Error("Unterminated comment");
      } else if (source[i] === '"' || source[i] === "'") quoted(source[i]);
      else if (interpolation) {
        if (source[i] === "{") depth++;
        if (source[i] === "}") depth--;
        skip();
        if (!depth) return;
      } else i++;
    }
    if (interpolation) throw Error("Unterminated interpolation");
  }
  code(false);
  return chars.join("");
}

const replacements = new Map([
  ["&&", "||"],
  ["||", "&&"],
  ["==", "!="],
  ["!=", "=="],
  ["<=", "<"],
  [">=", ">"],
  ["<", "<="],
  [">", ">="],
  ["true", "false"],
  ["false", "true"],
  ["!", ""],
]);

export function generate(file: string, source: string): Mutant[] {
  const lines = source.split("\n");
  const sites: Mutant[] = [];
  let offset = 0;
  for (const [i, line] of mask(source).split("\n").entries()) {
    const add = (column: number, from: string, to: string, kind: string) => {
      sites.push({
        file,
        line: i + 1,
        column: column + 1,
        start: offset + column,
        from,
        to,
        kind,
        context: lines[i].trim(),
      });
    };
    // Avoid changing common loop termination tests. Only shift inequalities
    // against numeric literals, never type parameters, arrows or bit shifts.
    if (!/\bwhile\b/.test(line)) {
      for (const match of line.matchAll(
        /&&|\|\||==|!=|\b(?:true|false)\b|!(?!=)|(?<![<>=-])[<>]=?(?=\s*\d)/g,
      )) {
        const op = match[0];
        const kind =
          op === "!"
            ? "negation"
            : op === "true" || op === "false"
              ? "boolean"
              : op === "&&" || op === "||"
                ? "logical"
                : /[<>]/.test(op)
                  ? "boundary"
                  : "equality";
        add(match.index, op, replacements.get(op)!, kind);
      }
      // Negate a simple if guard, without touching pattern bindings.
      const guard = /\bif\s+([a-zA-Z_]\w*(?:\.\w+)*(?:\([^(){}]*\))?)\s*\{/.exec(line);
      if (guard && !/^(true|false|let)$/.test(guard[1])) {
        const pos = guard.index + guard[0].indexOf(guard[1], 2);
        const text = lines[i].slice(pos, pos + guard[1].length);
        add(pos, text, `!${text}`, "guard");
      }
    }
    offset += line.length + 1;
  }
  return sites.sort((a, b) => a.start - b.start);
}

export function apply(source: string, site: Mutant) {
  const end = site.start + site.from.length;
  if (source.slice(site.start, end) !== site.from) throw Error("Stale mutation");
  return source.slice(0, site.start) + site.to + source.slice(end);
}
