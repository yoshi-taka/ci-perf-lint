# Blood port conventions

Port of the original TypeScript modules into `src/*.blood`, one TS module per Blood file, same
relative path. Keep the TS file open beside you; behavior and comments follow
the original.

## Naming and layout

- One namespace for the whole package: `namespace actions_performance_lint`
  at the top of every file. Cross-file references are plain names; no imports.
- TS camelCase becomes snake_case (`ruleId` -> `rule_id`). Types stay PascalCase.
- String unions become enums with a variant per value. Add `label()` (the
  serialized string) and `parse(text) -> Option<T>` when the original parses.
- `interface X` -> `struct X` with named `pub` fields. Optional fields become
  `Option<T>`; provide `X.new()` defaults when many fields are optional.
- `Record<string, T>` -> `Map<str, T>` or a concrete struct when the keys are
  known.
- Stored closures (function fields in TS) become methods on the owning struct.
- Prefix a name when two TS modules would collide in the shared namespace
  (e.g. `yaml_parse_workflow`).

## Language gotchas (learned the hard way)

- No `self`: name the receiver (`fn Severity.rank(s: Severity)`).
- No `as` casts: use `.to_i64()`, `.to_u64()`. `len()` already returns `u64`.
- No `let mut`: locals are mutable until borrowed.
- Dot enum variants (`.Some`) need a known expected type; qualify otherwise
  (`Severity.Warning`).
- Generics use angle brackets: `Option<str>`, `Vec<u8>`.
- `str` owns its text and never copies: no `Copy` derive on a struct with a
  `str` field. Params are read borrows, so storing one in a struct needs
  `.clone()` (or a `move` parameter). `.to_owned()` only exists on views.
  In Blood 0.0.26 use `opt.cloned()` to turn `Option<view T>` into `Option<T>`
  when an owned result is needed. Keep borrowed values for immediate reads.
- A `for` element over `Vec<str>` is a borrowed view: `.clone()` before keeping
  it past the loop body.
- `Set`/`Map` are not iterable in `for`: use `.for_each { x => ... }` or
  `.items_view()`.
- A closure body is an expression: when the expected type is `()`, wrap a
  value-returning call as `let _ = expr`.
- A trailing-brace closure inside a condition needs parentheses:
  `if (s.bytes().all { b => ... }) { ... }` - or move it to a helper fn.
- `str` has `.byte(i)`, `.len()`, `.chars()`; there is no `.bytes()`.
- `find`/`rfind` fail with `NotFound`: guard with `.contains(..)` + `??`, or
  `catch`.
- Integer literals need a type in ambiguous slots: `let n: u64 = 0`.
- Floating point math uses `std.f64.PI`, `std.f64.cos(x)`, and casts such as
  `std.u64.to_f64(n)` (`f64` literals like `0.5` infer fine).
- No `+` on strings: use interpolation `"$a/$b"` or `push`. A literal `$` in a
  string is `$$` (so `"$${{"` is the text `${{`); `\t` inside a string is
  rejected in some positions - compare bytes instead.
- No ternary `cond ? a : b`: use `if cond { a } else { b }` (works as an
  expression).
- Strings are double-quoted only; single quotes are one-character literals
  (`'a'`), so never write a single-quoted string.
- Test YAML: leave `${{ ... }}` values as plain scalars instead of wrapping
  them in double quotes - the expression itself may contain double quotes.
- `fn` is not file-private: there is one package namespace, so a helper in
  another file is callable (but a same-named definition anywhere is a
  `duplicate_definition` error). Prefix helper names to avoid collisions.
- `Vec.slice(start, end)` returns a view range; `Vec.index_of(x)` returns
  `Option<u64>`.
- `?` propagates; `??` defaults; `catch` must cover every failure variant or
  end with `_ => ?`.
- Parameters are read borrows; return `.clone()` when returning a parameter.
- Recursive enums cannot `@derive(Eq, Show, Copy)`; write a manual deep-copy
  (`YamlValue.dupe`) and compare via `match`/labels in tests.
- To return a payload of a parameter, take it as `move` (e.g.
  `fn steps_is_seq(move v: YamlValue)`) and pass `move x` at the call site.
- A struct with a function-typed field cannot be stored in a `Vec` or matched:
  even indexing such an element is rejected as a second-class closure. Keep
  fn pointers out of data structs and put them in a registry keyed by id.
- `Map.get` returns `Option<V>` and also fails `NotFound`: `m.get(k) ?? fallback`
  handles both. Annotate the binding (`let n: u64 = ...`) when the fallback is
  a bare literal.
- Moving one field out of an owned struct is fine (partial move), but the rest
  of the struct cannot be used afterwards; order field moves last.
- `x[i]` and `for x in v` yield views; `.clone()` before storing them.
- `str` cannot be indexed by a runtime u64 (`text[pos]` is `index_nominal`);
  use a range view `text[pos..pos + 1]` instead. `Vec` indexing by variable is
  fine.
- `Vec.slice(start, end)` traps when `start > len()`; guard with
  `if v.len() > start { v.slice(start, v.len()) } else { Vec.new() }`.
- Matching on `rfind`/`find` without a `contains` guard hits the `NotFound`
  failure; guard first and still use `??`.
- Reading a non-Copy field out of an owned struct moves it; clone the field
  first when later fields of the same struct are still needed.
- No generators or object identity: store documents in a `Vec` and refer to
  them by `u64` index (`reusable_workflows`), and return a materialized `Vec`
  from traversal functions. `Vec.sort_by { a, b => ... }` accepts a helper
  returning `Ordering` (`.Less` / `.Equal` / `.Greater`).
- Simple enums used in comparisons/assertions can use `@derive(Copy, Eq, Show)`.
- 0.0.22 enforces `priv` field reads across user packages (`sealed_field_read`);
  struct fields read from other files/tests must be `pub`. Escaped quotes inside
  interpolations (`"\"${job.id}\""`) are rejected: move the literal outside
  `${...}` or bind it to a local first. Mutating through `is .Some(t)` copies is
  rejected in 0.0.22: clone the Option, mutate an owned clone, assign back to the
  `mut` parameter (caller writes `mut x`). Byte-by-byte string copies on
  arbitrary text (`text[i..i + 1]`) trap `utf8_boundary` on non-ASCII input: use
  `utf8_char_end(text, i)` and byte comparisons for case-insensitive searches.
  Files whose name ends in `*_test.blood` are excluded by `blood build`/`run`
  loaders (rename to `*_rule.blood`). Store cleanup:
  `blood cache prune --dry-run` / `--max-gb N` (or delete `.blood`).



## Tests

- `src/foo_tests.blood` mirrors the TS test intent with `test "..."` blocks.
- Prefer exact numbers/strings from the TS tests so the port stays faithful.
- A test helper that parses can be declared
  `fn f(...) -> WorkflowDocument fails { WorkflowParseError }` and end with
  `parse_workflow(...)?`; `?` inside a `test` block fails that test.
- YAML plain scalars containing colon tokens such as `:all:` can fail to parse
  as intended in test workflows; use a block scalar (`run: |`) around the
  command instead.
- Run `blood test` and `blood check` from the repository root after each module.
