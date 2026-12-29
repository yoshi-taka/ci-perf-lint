# Blood 言語メモ (port 中に学んだこと / 不具合 / 要望)

actions-performance-lint の Blood port で実際に踏んだものだけ。現在の toolchain は 0.0.26 (移行前は 0.0.19)。

### 0.0.26 への更新

- [リリースノート](https://github.com/anomalyco/blood/releases/tag/v0.0.26)。`package.blood` で版を固定し、`blood pkg update` で `git`、`walk` と推移依存を同期する。
- UTF-8 の探索起点は `walk.Options.from_strs`。`Walk.next()` は UTF-8 名だけを返す。生の OS パスを扱う場合だけ `next_raw()` を使う。
- `entry.rel`、`entry.name`、`entry.path` は `OsPath`。文字列として扱う箇所では `.to_str()` の失敗を処理する。直下だけを列挙する指定は `opts.max_depth = .Some(1)`。
- `std.sys.SystemFs.list` と `list_lossless` は名前順にソートする。`walk` 側で `sorted = false` にしても、下層で失われた列挙順は復元できない。実装は `blood show std.sys.SystemFs` で確認できる。
- `std.sys.Fs.read_text` で読み込んだ UTF-8 の先頭に BOM が残る。旧 CLI と同じ編集範囲を使うため、ワークフローの解析と修正で `read_workflow_text` を共有する。
- 借用した文字列を含む `Option` を所有値に変える箇所では `.cloned()` を使う。
- パターンの `{ CONST }` はローカル束縛になる。定数との照合には `{ CONST: CONST }` と書く。

## 学んだこと: 言語仕様の罠

### 所有権・ビュー

- `str` は owner。`s[a..b]` は `view str` で、ローカルを越えて保持・返却・フィールド保存できない。
  エラーは `view_escapes` / `unsupported ownership`。`.clone()` で所有に戻す (view の場合もテキストごと複製)。
- `for x in owned_vec` は要素を **view** で渡す。Vec を消費したい場合は
  `for x in move v` が使える (0.0.24 で確認済み。`for move x in v` は syntax_error)。
  `try_pop()` ループ、`append_move(v)`、`drain_with(...)` も使える。
- read パラメータはローカルに代入しただけでは「保持」とみなされない。
  `let s = image` → 後で再代入すると `unsupported ownership`。最初から `image.clone()`。
- パラメータのフィールドを戻り値に移すと `moved_read_param`。`.clone()` か `move` パラメータ。
- struct の一部フィールドを move した後は、その struct 全体を使えない (部分 move)。
- `Map.get(K)` は `V fails { NotFound }` を返す (キー欠落時は失敗)。
  `m.get(k) ?? fallback` が定番。`Option<V>` が欲しい場合は 0.0.23 では
  `get_cloned` / `lookup` / `get_view` を使う。
- `Set<T>` は `T: Eq + Hash` 必須。`yaml.NodeId` は `Eq` だけで `Hash` が無いため `Set<NodeId>` 不可。
  `node.idx` (u32) を入れる回避策を採用。
- クロージャは second-class。キャプチャしない `fn` なら 0.0.23 で struct フィールドに置き、
  Vec から取り出して呼べる (`let run = r.run; run(x)`)。キャプチャするクロージャは不可。
- 入れ子の名前付き関数や、状態をキャプチャする再帰は書けない。再帰は全状態を引数で渡す。
- メソッドのレシーバに `self` は使えない。`fn Severity.rank(s: Severity)` のように引数として書く。
- `mut` はパラメータと呼び出し側のみ。ローカルは既定で可変 (`let mut` は廃止済みで old_syntax エラー)。
- 呼び出しで `mut` 引数を渡すときは呼び側にも `mut x` と書く。dot call のレシーバは自動。
- `Vec` を push するヘルパーは `mut v: Vec<T>` と宣言し、呼び出しは `f(mut v, ...)`。
- `vec![]` マクロは無い。空 `Vec.new()` に `push` する。
- `move` パラメータは呼び出し側で `move x` と書く。

### 型・式

- ジェネリクスは山括弧: `Option<str>`、`Vec<u8>`。角括弧 (`Option[str]`) は構文エラー。
- dot variant (`.Some`) は期待型が決まっている場所でのみ書ける。曖昧なスロットは `Type.Some(...)` に。
- `as` キャストは無い。`.to_i64()` / `.to_u64()`。
- `find` / `rfind` は `NotFound` で失敗する。`contains` でガードしても `?? 0` が必要。
- `try` は失敗型がちょうど 1 つの時だけ `Result<T,E>` を作る。2 つ以上なら
  `catch { _ => ... }` か型注釈が要る。
- `try` を `match` の scrutinee に直接書くのは構文エラー (`let r = try f()` で受ける)。
- 空 `Vec.new()` は後から再代入すると型が開いたまま (`Vec<?1>`) になる。
  `let v: Vec<str> = Vec.new()` と注釈するか `Vec.new<str>()`。
- 整数リテラルはスロットから型が決まらないと `untyped_literal`。`let n: u64 = 0`。
- クロージャ本体は式。`()` が期待される場所で値を返す if はエラー:
  `let _ = result.insert(...)` のように文にする。
- 条件内の末尾クロージャは括弧が必要: `if (f { x => ... }) { ... }`。
- 0.0.23 では再帰 enum (Vec 経由) の `@derive(Eq, Show)` は check を通る。
  `Copy` は `invalid_copy` で明確に拒否される (旧版の循環的な `Eq_for_T` エラーは解消)。
  この port の回避実装は 0.0.22 時点のもの。
- 文字列に `+` は無い。補間 `"$a/$b"` か `push`。
- 配列リテラルは固定長配列 (`[str; 3]`) で、`Vec` のメソッド (`.slice` など) は無い。
  `Vec` が必要なら `Vec` を組むか、要素を条件分岐で個別に扱う。
- `mut` を付けてよいのはパラメータと呼び出し側。`fn f(mut out: str)` のように宣言し、
  呼び出しは `f(mut out)`。ローカル変数は既定で可変なので `let mut` は不要 (old_syntax)。
- `move` パラメータには呼び出し側で `move x`。リテラルも `f(move 1)` と書ける。
- `str` の添字はコンパイル時定数風の範囲だけ: `text[pos]` (pos が変数) は
  `index_nominal` で拒否される。`text[pos..pos + 1]` の range view を使う。
- `Vec.slice(start, end)` は `start > len()` で bounds_check に落ちる (TS の slice と違う)。
  長さを確認してから切る。
- **文字列中の `$` は補間**: `$name`、`${expr}`。リテラルの `$` は `$$`。
  うっかり `"${{ matrix.x }}"` と書くと「補間穴が閉じない」系の
  分かりにくい `unterminated_string` が別の行に出る。`"$${{ ... }}"` が正しい。
- `$` を含む既知の値 (`$GITHUB_ENV` など) も `"$$GITHUB_ENV"`。
- 文字列リテラルの `\t` が文脈によって `unexpected \ in interpolation hole` になる現象を踏んだ
  (実際の原因は近くの未終端補間だった可能性が高い)。`.lines()` などで回避。

- `yaml_doc` の `scalar_value` は空スカラーを `.Null` にするため、YAML の `""` と null を
  区別できない。空文字列も対象の判定では `.Null` を空文字として扱う必要がある。

### 名前空間・その他

- 1 パッケージ = 1 名前空間なので、**別ファイルでも同名定義はエラー** (`duplicate_definition`)。
  ヘルパーは接頭辞で分ける (`step_fact_with_str`、`docker_run_value_options` など)。
- **`test "..."` も名前空間レベルの項目**なので、別ファイルの同名テストがエラーになる。
- ドキュメントコメント中の `\d` が 0.0.22 以前は `unknown literal escape` になった。
  0.0.23 では通るようになった (旧ツールチェインでの経験)。
- パラメータの型注釈に角括弧を混ぜると `expected '=', found '['` という分かりにくいエラーになる。

## issue 候補の現状 (0.0.24 時点)

強い候補 (既存 open issue 検索で一致なし):

1. `yaml` パッケージがノードのソース位置を公開していない (内部 `RawNode.start/len` には有る)。
   位置付き診断のため vendored コピーに `Doc.source_start` / `source_len` を足した。
   0.0.24 でも未公開、#7190 open。
2. `yaml` パッケージがコメントを公開していない (pin/ratchet 注記の port ができない)。
   `emit` がコメントを落とす #446 とは別に、パーサ API から取得不能。
   0.0.26 でも未公開。[#11600](https://github.com/anomalyco/blood/issues/11600) で読み取り API を提案した。
3. ~~`for move x in v` / `Vec.into_iter()` のような by-value 反復ができない~~
   → **`for x in move v` は既存対応** (0.0.24 で確認、maintainer comment 済み)。
   `for move x in v` は syntax_error のままで、#7193 は parser hint 改善に限定する必要あり。
4. `yaml.NodeId` が `Hash` を derive していない (`Copy, Eq, Show` のみ)。
   `Set<NodeId>` / `Map<NodeId, _>` のキーにできず、`node.idx` (u32) へ回避。
   0.0.24 でも未対応、#7196 open。
5. メソッドのレシーバに `self` を書けない (`fn Foo.get(self: Foo)` は
   `self` is a keyword の syntax_error)。移植では全メソッドを第一引数化した。
   0.0.24 でも同じ。`r#self` で回避可能。

弱め・要検討:

- `Map.get(K)` が `V fails { NotFound }` で、欠落を `Option<V>` で扱えない。
  0.0.24 でも同じ。`get_cloned` / `lookup` / `get_view` があり、API 設計の好みに近い。
- ~~`str` に `bytes()` が無く `std.text.byte(s, i)` を回す~~
  → **`str` は `[u8]` スロットへ自動借用される** (`let bytes: [u8] = s`、
  `[u8]` 引数/return/struct field で copy なし。#7201 の前提は誤りで maintainer comment 済み)。
  0.0.24 で `std.text.into_bytes(move s: str) -> std.bytes.Bytes` も追加されたが、
  これは move 消費で borrowed view を返す helper ではない。明示的な
  `std.text.bytes` / `view_of_str` の需要は discoverability 程度。
- ジェネリック構造体フィールドの `Option[str]` が `expected comma, newline or }` に
  なる (角括弧を使うべき旨が出ない)。#5817 の裸 parse error 改善と近い。
  0.0.24 でも同じ (#7204 open)。

解消・除外:

- `.blood` ストアの増加は 0.0.22 の `blood cache prune` と 0.0.23 のユーザーキャッシュ移行で解決。
- 再帰 enum の `Copy` は明確な `invalid_copy`、`Eq`/`Show` は通る。
- fn フィールドの struct を Vec に入れて呼ぶ経路は 0.0.23 で動作。
- ドキュメントコメント中の `\\d` は 0.0.23 で check 通過。
- キャプチャするクロージャ / second-class は既存 issue 多数 (#2185, #2534, #2632 など)。
- `_test.blood` のローダ除外は再現条件が未確定のため候補から外す。

## 0.0.24 更新時のメモ

- `blood update` で 0.0.23 から 0.0.24 へ更新した。`blood --version` は
  `blood 0.0.24 (store vintage #e480e909)`。
- 0.0.24 の ownership 強化で `(opt ?? default).field.clone()` のような
  一時値からの借用が `view_escapes` になった。`repository_diagnostics_docker_archive`
  の pending directory はローカルへ clone して回避。
- `blood check` 成功、`blood test` 1303 passed、release build 成功。
- `std.text.into_bytes(move s: str) -> std.bytes.Bytes` が追加された。
  `str` を move 消費して `Bytes` にする API。`str` は元々 `[u8]` スロットへ
  自動借用され、借用 view の明示 helper は別件 (#7201 の主要前提は誤り)。

## 0.0.23 更新時のメモ

- `blood update` で 0.0.22 から 0.0.23 へ更新した。`blood --version` は
  `blood 0.0.23 (#d1b78d0b, store vintage #ce5d0f30)`。
- default store がユーザーキャッシュ (`<cache>/v1/ws/<key>/f36/`) に移動し、
  リポジトリ内 `.blood/` は使われなくなった。旧 `blood/.blood` (約6GB) は削除済み。
- 0.0.23 で doc comment 内の `\d` は check エラーにならなくなった。
- `std.Map.lookup` / `get_cloned` / `get_view` が Option を返す API として整理されている
  (`Map.get` は従来どおり `V fails { NotFound }` のまま)。
- `std.text.split_whitespace` / `std.text.ascii_lower_str` が追加された。
  `std.text.bytes()` のような名前の helper は無い (ただし `str` は `[u8]`
  スロットへ自動借用される)。
- 0.0.23 でも `let x: Option<u64> = map.get(k) ?? .None` の型推論は
  Map の値型が Option の場合通る。旧メモの失敗例は Map 値型と fallback の型が
  不一致だったケース。
- 0.0.23 でも `if h.opt is .Some(t) { t.field.insert(...) }` は
  `cannot_mutate_immutable_borrow`。エラーメッセージは明示的になった。
- 0.0.23 で再帰 enum の `@derive(Eq, Show)` は check 通過、`Copy` は明確な
  `invalid_copy`。fn フィールドを持つ struct の Vec 取得も動作する。
- 性能: 0.0.23 release binary は `sample-repo` / `workflow-efficiency-like`
  (workflow-only) で約 5ms (TS 約 100ms)。`dd-trace-js` は workflow-only
  約 0.97s vs TS 約 0.35s、full 約 1.66s vs TS 約 0.38s
  (`fill_workflow_fact_caches` と `--workflow-only` の repo diagnostics skip 後)。

## 0.0.22 更新時のメモ

- `blood update` で 0.0.19 から 0.0.22 へ更新した。`blood --version` は
  `blood 0.0.22 (#609f4152, store vintage #97d9c993)`。
- store vintage / `CACHE_FORMAT` が上がるため、旧 `.blood` キャッシュは初回に無効化される。
  ディスクが詰まったら `blood cache prune --dry-run` → `blood cache prune --max-gb N` か
  `.blood` 削除で回収する。
- 0.0.22 の breaking change: user package 間でも `priv` struct field の読み取りが
  `sealed_field_read` で拒否される。この port の独自 struct は公開フィールド中心で、
  新規 helper でも cross-file で読むフィールドは `pub` にする。
- 0.0.22 新エラー: `do not escape quotes inside ${...}; write inner literals unescaped`。
  `"Job \"${job.id}\" runs..."` のような補間穴内の `\"` は拒否される。
  補間外で `\"` を使うか、埋め込む文字列を別変数にしてから補間する。
- 0.0.22 では `if context.opt is .Some(t) { t.field.insert(...); context.opt = ... }` が
  `cannot_mutate_immutable_borrow` / `live_view` で拒否される。`is` の束縛は scrutinee の
  コピーまたは view なので、`let opt = context.opt.clone()` してから
  `if opt is .Some(t) { let v = t.clone(); ...; context.opt = .Some(v) }` のように
  明示的なローカルへ clone して書き戻す。mut パラメータへは呼び出し側も `mut x` を書く。
- 0.0.22 で `let x: Option<u64> = map.get(k) ?? .None` が
  `expected Map<?0, Option<u64>>` のような型推論エラーになる例を踏んだ。
  `map.contains(k)` で分岐して `map.get(k) ?? 0` を使うか、明示 fallback 値で回避。
- `WorkflowDocument` など `Show` 未実装型を文字列補間すると `trait_impl`。
  テストの YAML 組み立ては文書値ではなく元の source 文字列を連結する。
- **ファイル名が `_test.blood` で終わるファイルは `blood build` / `blood run` の
  ローダから除外される**? `cargo_build_before_test.blood` が `unbound_name` に
  なったため `cargo_build_before_test_rule.blood` に改名して回避した
  (`blood check` / `blood test` では読み込まれる)。
- 任意の workflow / run テキストを走査する関数で `text[i..i + 1]` と1バイトコピー
  すると、絵文字や日本語で `utf8_boundary` trap になる。`utf8_char_end` で
  文字境界までコピーし、case-insensitive 検索は byte 比較にする。
  `ascii_lower`, `starts_with_ci`/`contains_ci`, shell parser, JSON escape で踏んだ。
- 0.0.22 の skill docs (`share/skill/references/language.md`, `traps.md`, `errors.md`) を確認。
  `Vec.get_view` / `Map.get_view` / `get_cloned`、`.get` が clone+fail であること、
  `Vec.append_move`、`std.mem.replace/take`、closure の brace 記法などの指針は従来通り。
- 新しい `blood map --sig std` で `std.f64.PI/cos`, `std.u64.to_f64`,
  `std.path`, `blood cache prune` を確認済み。

## この port での回避策まとめ

- yaml は vendored source (`src/vendor_yaml/`) + スパン accessor 追加。
- fn フィールドは registry (id → match) に分離。
- `Set<NodeId>` は `Set<u32>` (idx)。
- Map アクセスは `get(k) ?? fallback`、存在確認は `contains`。
- Vec の消費は `append_move` / `try_pop` ループ / `drain_with`。
- 文字列リテラル内のリテラル `$` は `$$`。
