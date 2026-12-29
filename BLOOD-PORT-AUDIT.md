# Blood 移植の差分監査（2026-12-29）

初回の比較対象は `9219b1a` の TypeScript 1.7.0 と `74ad008` の Blood 1.8.0。
macOS arm64、Bun 1.5.0、Blood 0.0.25、`blood build`。同じリポジトリと
CLI オプションで、共有ルールの診断、警告、位置、終了値、修正結果が保存されるかを調べた。
以下の初回監査の件数・行番号は修正前のもの。固定例に含まれなかった入力で、検出漏れと余分な診断を確認した。

## 第3回の方法（Blood 0.0.26）

比較対象は引き続き `9219b1a`。旧版の `src/` 744ファイルについて Git の
blob と比較用コピーの一致を確認した。再実行の手順、公開リポジトリのコミット、
対照例と生成器は [scripts/parity](scripts/parity/README.md) にある。
旧版の依存は一時ディレクトリにだけ導入し、配布物と CI の必須工程には加えていない。

- 旧解説の共有359件のうち358件で、診断が出る入力と、特定のファイルの内容や
  サイズ・ファイル数を変えて診断が消える入力を用意した。同じ文字列を一括置換する
  例もある。閾値の例は10 MiBとその1バイト下、1,000ファイルと999ファイル。
  YAML、JSON、TOML、JS/TS は両側で構文も検査する。CI のスキーマ検証や実行は行わない。
- `prefer-inner-loop-checks` はダミーの認証情報と固定した GitHub API 応答を使い、
  非公開の確認、活動量、所要時間、ページ送り、除外、失敗時を比較する。
  実サービスへの接続、Windows の非 UTC タイムゾーンは未確認。
- 旧 `src/fuzz/mutator.ts` にルール ID 由来のシードを渡し、さらに数値の前後、
  CRLF、ジョブ・ステップ無効化、ランナー、証拠の重複を変化させる。
  数値は変更対象の文字列にある先頭3個まで。すべてが判定閾値とは限らない。
  変異で壊れたソースや設定の扱いも比較する。各言語のパーサ全体の同値性は保証しない。
- 公開25リポジトリを strict と exploratory で実行する。旧版は同一プロセスで
  composite action 展開済みのオブジェクトを再利用し、同じ strict を2回実行しても
  結果が変わる例があったため、毎回新しいプロセスにした。専用ルールが上位5件から
  共有ルールを押し出す影響を避けるため `--top 1000` を指定した。

### 対照例での発火数

| 旧 CLI の条件 | 対象 ID が発火した例 / 入力数 |
|---|---:|
| exploratory、発火例 | 358 / 358 |
| exploratory、非発火例 | 0 / 358 |
| strict、発火例 | 311 / 358 |
| exploratory、`--workflow-only` | 185 / 358 |
| exploratory、`--repository-only` | 176 / 358 |

下3行では同じ発火例の引数を変更し、旧 CLI と Blood の結果を比較した。
両スコープで発火した ID が5件、スコープを限定すると両方で消えた ID が2件ある。
これは入力ごとの観測数で、全ルールを排他的に分類した件数ではない。

### 第3回で確認した例

| 入力 | 観測と対応 |
|---|---|
| `psf/requests` | `macOS-latest` を旧版の `macos-` 判定に合わせた。混在表記では同時実行上限を警告しない。 |
| `astral-sh/setup-uv` | `ignore-scripts = true` の空白で `.npmrc` の説明が異なっていた。ワークフローとパッケージで同じキー判定を使う。 |
| `vitejs/vite-plugin-react` | 型位置の `import()` と戻り値に型注釈がある関数内の動的 import を区別した。旧版の275ファイル596件に一致。 |
| GitHub API の模擬応答 | 実行履歴を取得する Git と curl の出力を捕捉し、ページ送りと60秒の境界を検査した。 |
| `.ruby-version` が `3` のみ | 有効な `major.minor` がないので Gemfile の `~> 3.2.0` を使う。 |
| `packageManager: pnpm@11.28.L5` | 不正なパッチ部分を無視して旧版と判定していた。CI と同じバージョン構文で検査する。 |
| `lint-staged` の重複キー | JSON.parse と同じく最後の値を一度だけ数える。 |
| `buildkite/agent` | シェルスクリプト、Makefile、npm scripts への委譲先を実際の CLI から追跡し、テスト分割済みの4件を除外した。 |
| `yoshi-taka/fast-cache-action` | `for await` を誤って構文エラー扱いする問題を修正し、ソース監査の警告が消えた。 |

### 第3回の結果

macOS arm64、Bun 1.5.0、Blood 0.0.26、`blood build --dev --opt 0`。
対照例と各スコープ1,790回、API 模擬48ケース、OSS 25件×2モードが一致。
OSS は共有診断延べ1,274件。旧テストの6,535入力も再実行し、共有ルール別件数、
終了値、標準エラーの差と実行エラーはいずれも0。残りは警告順13件、文中の列挙順
8件、専用診断由来2件。制御文字の扱いを見直した後、変異・YAML・OSS を再比較した。
`blood test` は2,018件合格（実行1,487、キャッシュ531）。

| 生成・変異の比較 | 実行 | 差あり |
|---|---:|---:|
| 対照例からの変異 | 2,838 | 51 |
| シェル・Actions | 1,580 | 0 |
| 依存バージョン | 1,013 | 0 |
| Dockerfile・Compose | 554 | 0 |
| Buildkite・CircleCI・GitLab | 556 | 0 |
| ワークフロー YAML | 230 | 8 |
| JS/TS | 134 | 0 |
| 合計 | 6,905 | 59 |

比較項目はスイートごとに異なる。依存バージョンと JS/TS は対象の診断、
Docker は `--findings-only`、対照例・変異・OSS は正規化した JSON レポートを使う。
全件で旧 CLI の全分岐を通したという意味ではない。

`run.ts` は判断済みの差も失敗として返す。59件中39件では終了値も異なる。

- 変異50件は生の制御文字48件と崩れた YAML マッピング2件。
- YAML 専用8件は生の制御文字、孤立サロゲート、フロー区切り、Unicode エスケープ、ブロック
  ヘッダー、インデント中のタブ、予約文字、文書終端の解釈や警告の違い。
- `outdated-pydantic-v2-crlf` は正常な `pyproject.toml`。旧版は LF で分割後に
  残った CR を行末の正規表現で扱えず、`pydantic>=2.0,<2.13` の診断を落とす。
  Blood は LF と CRLF で同じ診断を出すため、その挙動を維持した。

### YAML 差分の判断

当初の12件と、旧版に合わせて CI だけ生の制御文字を許す例外を外して増えた46件を
調べた。58件すべてを上流の [pkg/yaml](https://github.com/anomalyco/blood/tree/f8f2a7690ba706c359bdfdbf79c8ea567de0f521/pkg/yaml)
の `parse` と Ruby の `Psych.parse_stream` が拒否した。警告文だけ異なる例もある。
生の C0 制御文字やプレーンスカラーの DEL は YAML 1.2.2 の
[文字集合](https://yaml.org/spec/1.2.2/#51-character-set)から外れる。
二重引用符内の `\e` は引き続き受理し、`run` に ESC が渡ることを回帰テストにした。

`@actions/workflow-parser` 0.3.62 は区切り忘れなどをエラーにする一方、
孤立サロゲートや `run` 内の生の ESC を受理した。GitHub 本番での実行可否は未確認。
破損した入力を解析して改善案を出すための特例や、エラー文だけを揃える変更は見送った。
上流の不具合として報告する根拠は確認できなかった。

## 第2回の結果（`98a8edb`、Blood 0.0.26）

旧 CLI の6,535入力を3通りで再実行。計19,605回で共有ルール別の診断件数、
終了値、標準エラーに差はなく、実行エラーも0。追加の2,402入力でも
共有診断の全フィールド、警告（順序を除く）、標準エラー、終了値が一致した。

| モード | 正規化後のレポート一致 | 警告順のみ | 文中の列挙順のみ | 専用ルール由来 | その他 |
|---|---:|---:|---:|---:|---:|
| 旧テストの指定 | 6,513 | 12 | 8 | 2 | 0 |
| strict 固定 | 6,514 | 11 | 8 | 2 | 0 |
| exploratory 固定 | 6,514 | 11 | 8 | 2 | 0 |

列挙順は Dockerignore 7件と Pyramid 1件。警告と該当する列挙部分だけをソートし、
専用ルールを含まない差分でレポート全体の一致を確認した。専用ルールを含む2件は
共有診断の全フィールドを比較した。件数は今回の実行値で、警告順は変動する。

- `blood test` は1,967件合格（実行208、キャッシュ1,759）。CLI 比較と並行した
  初回は Unicode の MemFs 検査が seed 4 で30秒を超えた。比較終了後、同じ制限で
  8ケースすべてを含めて再実行し、失敗・拒否・スキップ0。
- 旧 CLI・golden は732一致、`--version` だけ不一致（1.7.0 / 1.8.0、比較コマンドは終了1）。
  固定636入力の GitHub、GitLab、SARIF、`--diff` は SARIF の版番号を除き全件一致。
- `bash scripts/check-blood.sh all`、`git diff --check`、サイトのビルドと18テストが通過。

### 旧 CLI で発火を確認した診断

`9219b1a` の `runCli` を exploratory で再実行し、`findings[].ruleId` を入力ごとに
重複排除して集計した。旧版の解説362件から Blood 専用の3件を除き、
`npm-ci-over-npm-install.md` は `prefer-npm-ci` として数えた。

| 入力 | 共有の解説359件中 | `RULE_REGISTRY` 238件中 |
|---|---:|---:|
| 採取した6,535入力 | 301 | 223 |
| 固定636入力を加えた7,171入力 | 358 | 238 |

残る `prefer-inner-loop-checks` は GitHub Actions 上での非公開リポジトリの確認と
実行履歴が必要。Blood には活動データを渡す単体テストがあるが、今回の CLI 比較では
トークンを外しており、API 取得から報告までの発火経路は未検証。
また358件中77件は1入力でしか発火していない。この集計は旧版での発火を示すもので、
各条件分岐や、診断を出さない条件の網羅率を示すものではない。

## 第2回の監査方法

初期移植の `f15abfa`、TS 削除前の `9219b1a`、移植記録と現行コードを照合した。
GitHub Actions、共通ヘルパー、他の CI、YAML、JS ソース、JS 依存解決、
Python、JVM・Rust ほか、Docker・Compose、出力・修正処理の10分野に分けた。
各分野で、既存テストに合格する実装にも別の入力を与え、実際の CLI で差を確認した。

旧テストをさらに60ファイル実行（1,161合格）。以下の2,402入力を exploratory で比較した。
元の6,535呼び出しとは別集計で、同じ内容が含まれ得る。

- パーサーに渡された重複のない1,976種類のソースを `.github/workflows/ci.yml` として再実行。
- テストが作った185リポジトリで対象パスとスコープを再現。
- 241リポジトリで CI を `echo ok` だけに差し替え、無関係な設定が診断を発火させないか検査。

`6ffb484` では26入力に差があり、共有診断の件数差12、終了値の差5、診断内容の差15、
警告の差14、標準エラーの差8（重複あり）。警告は順序を除き重複を含めて比較した。

### 修正例

- 収集処理の実行とスキップ記録に同じ判定結果を使用。無関係な CI でも
  Oxfmt、Jest、Python、Elixir などが報告されるケースを修正。
- CircleCI の展開済みコマンドと Gradle orb、GitLab・Buildkite のコマンドを
  Gradle の判定に反映。`-P` とリポジトリ外の Gradle user home を区別。
- Docker の `COPY` 元と代替ファイルをビルドコンテキスト基準で解決。
  Compose で明示したファイル、Dockerfile の継続行、個別の ignore ファイルを検査。
- YAML のマージ、構文エラー、UTF-16 の位置、シェルの空白や引用、無効なステップ、
  Cargo の環境変数の型と区切り文字、Windows 用 ccache の条件を修正。
- JS/TS の型専用 import、JSX、SFC、ワークスペースの所有範囲、各種ロックファイル、
  Hatch/PDM の作業ディレクトリとリンク切れ、JVM・Rust の設定の解釈を修正。
- CDK、Jest、Docker の引き継ぎ文、ネストした Buildkite ディレクトリの表示パス、
  修正処理とレポートの集計を再検査。

### 個別の検証

- JS/TS ソース35例、依存解決23例、YAML 境界値16例、ccache・Cargo・Gradle の
  条件8例で、各検査対象の診断が一致した。これらは各分野で抽出した項目の比較。
- 書き込み権限がないファイルの `--fix` は終了2、標準エラーは両方とも
  `EACCES: permission denied, open '…'`。権限を迂回してファイルを置き換えない。
- BOM 付き UTF-8、`é.yml` と `z.yml` の同時編集、末尾改行の有無の4例で、
  `--diff` の出力と終了値、プレビュー時の非変更、`--fix` の終了値と書き込み後の
  全文を比較した。変更のあるファイルは旧版と同じく BOM なしで書き戻す。
  ファイル名は Latin-1 のアクセントと結合文字を考慮するが、完全な ICU 照合ではない。
- 警告の到着順について、差のあった11入力を旧 CLI だけで各8回再実行した。
  PDM・Hatch の一部では同一入力でも順序が変化した。`9219b1a` の `src/repo.ts:383`
  でワークフローとリポジトリを並行評価し、警告を同じ配列に追加している。
  再実行で順序が一定の例もあり、すべてを並行処理に帰すことはできない。
- Dockerignore と Pyramid は文中のディレクトリ名に列挙順の差がある。
  例：`tests, docs` と `docs, tests`。Blood 0.0.26 の `std.sys.SystemFs.list`
  は名前順に並べる。リポジトリのファイルシステム抽象化を保ち、この差を記録した。

### 小さな再現例

以下は別々のリポジトリで `.github/workflows/ci.yml` の通常の Ubuntu ジョブに
各 `run` を置き、`--mode exploratory --format json` で比較できる。

| `run` | 追加ファイル | 期待する共有診断 |
|---|---|---|
| `docker build app` | 空の `build.gradle` と `app/build.gradle.kts`、`app/Dockerfile` に `FROM gradle:8` と `COPY ./build.gradle /app/` | `app/Dockerfile:2` に `docker-cache-copy-path-mismatch` |
| `./gradlew build -Pfoo=1` | `settings.gradle` に `include 'sub'`、`build.gradle` に `plugins {}` | `gradle-parallel-not-enabled` あり |
| `./gradlew build --gradle-user-home /tmp/gradle` | 同上 | ユーザー設定が確認できないため `gradle-parallel-not-enabled` なし |
| `cargo build`、次のステップで `cargo test` | 各ステップの `env` を `{A: true}` と `{A: 'true'}` にする | `cargo-build-before-test` なし |

通常の回帰テストは `src/repository_diagnostics_tests.blood`、
`src/repository_diagnostics_gates_parity_tests.blood`、`src/fix_engine_tests.blood`、
`src/rules/cargo_build_before_test_tests.blood` などに収録した。

## 第1回の再比較（Blood 0.0.26、`6ffb484`）

| モード | 比較回数 | 共有診断 ID 別件数の差 | 終了値の差 | 正規化後のレポート一致 | 差あり |
|---|---:|---:|---:|---:|---:|
| 旧テストの指定 | 6,535 | 0 | 0 | 6,483 | 52 |
| strict 固定 | 6,535 | 0 | 0 | 6,482 | 53 |
| exploratory 固定 | 6,535 | 0 | 0 | 6,482 | 53 |

実行エラーは全行で0。共有 `findings` は `message` と `aiHandoff` を除くと、
順序・位置・重大度・スコア・修正候補を含め一致した。差の内訳は以下のとおり。

- 31回：CDK の `Add` と `add`（17）、Docker COPY の相対パスと絶対パス（4）、
  Jest の未取得値 `unknown` と `undefined`（2）、Dockerignore と Pyramid の
  ディレクトリ列挙順（7と1）。Blood は相対パスとソート済みの列挙を維持した。
- 2回：Blood 専用の `missing-blood-cache` を含むレポートとその集計。
- 5回：Blood だけが出した警告。外部の Python 設定を読み飛ばした警告が4入力で計7件、
  閉じ括弧のない `e2e/broken.spec.ts` のソース解析警告が1入力で1件。警告は維持した。
- 残り14回（モード固定時は各15回）：警告の順序のみ。

## 初回監査の比較範囲

- `5764c66` が TS 実装と旧テストを削除（親が `9219b1a`）。`56dcdec` が形式モデルを復元、
  `75c94e0` が Blood をルートに移動、`983ba42` が npm 配布を復元、
  `74ad008` がレポート・ワークスペース等を追加。`PORT-STATUS.md:6–45` の最終記録を再検証した。
- `src/rule-engine/rule-id.ts` の登録 ID 238 件は全て `src/rule_id.blood` にある。
  追加は `prefer-reftable-checkout-for-many-refs`、`prefer-submodule-filter-propagation`、
  `missing-blood-cache`。この一覧は全診断を網羅しない。`docs/rules` の解説は README を除いて362件。
  `prefer-npm-ci` の解説名は旧版と同じ `npm-ci-over-npm-install.md`。
- `blood test`: 1,755 合格（実行150、キャッシュ1,605）。旧 `blood/scripts/parity.ts --cli --golden`:
  732 一致、版番号だけ不一致、実行エラー0。既存の比較は主に固定例の `--findings-only` と
  選択した golden 出力を扱う。テスト中に作られる一時リポジトリは含まれない。
- 固定636入力を exploratory で再比較。`--format github` と `--diff` は各636件で一致。
  GitLab 636件、SARIF 601件で整形等の文字列差。JSONとして比較すると両形式とも全件一致
  （SARIF のツール版のみ正規化）。`src/reporters_gitlab.blood:18–40` の改行等は検出漏れに含めない。

## 動的入力の突き合わせ（修正前）

旧 `test/*.test.ts` 525ファイルのうち、`analyze-repository*`、`repository-*`、
`source-*` の280ファイルを `FAST_CHECK_SEED=121 bun test --no-isolate` で実行。
7,263合格、展開漏れの `.github/workflows` に依存した1件は同じ版の `.github` を復元後に単独合格。
一時コピー上で `src/repo.ts:911` の `analyzeRepository` 入口から `cwd` が `/apl-tmp-` を
含む入力を呼び出しごとに退避した。モックの `innerLoopActivity` を使う入力と退避先外の
ターゲットを除外。旧 `runCli` と Blood CLI に同じ作業ディレクトリ・対象・モード・スコープ・
visibility を渡し、`--format json` で比較。`topCount` は CLI 既定に統一。時刻を除外し、
`measureCompleteness` の配列から Blood 専用3 ID を除いた。件数は呼び出し単位で、重複がある。

| 比較項目 | 6,535回中の差 |
|---|---:|
| JSON・stderr・終了値のいずれか | 456 |
| `findings` 全フィールド（順序・位置・説明込み） | 385 |
| 共有診断 ID ごとの出現数 | 287 |
| `analysisWarnings`（順序込み） | 232 |
| `measureCompleteness` | 30 |
| 終了値 1 → 0 | 17 |
| 終了値 0 → 1 | 22 |

各行は重複する。位置だけの違いを検出漏れと数えないよう、共有診断 ID をソートし重複を保って比較。
287回のうちリンクを含む3回を分離し、284回を新規ディレクトリに通常ファイルだけで再構成した。
計測用変更を戻した旧 `bun src/cli.ts` と Blood を別プロセスで起動し直し、
**283回（引数とファイルの組で277通り）で診断 ID の増減と終了値を再現**。
115回で減少、174回で増加、両方を含む回が6回。減少50 ID、増加47 ID、和集合70 ID。
これは独立したバグの数ではない。`pyramid-config-scan-unrestricted` の1回は再構成で
差が消えた。リンクを含む Hatch の終了値差は外部の実在ファイルを作り再現した。
残りのリンク2回は同条件で再構成していない。

## 終了値の差（修正前）

旧版の `test/analyze-repository-<名前>.test.ts` にある入力と期待値を参照。
行番号は `9219b1a` のもの。`git show 9219b1a:test/analyze-repository-<名前>.test.ts` で取得できる。
表は39回全て。0は診断なし、1は診断あり（既定の `--fail-on suggestion`）。

| 旧テスト名・行 | TS → Blood | 回数 | 条件と差 |
|---|---|---:|---|
| `faster-python-type-checker:102,114,207` | 1 → 0 | 6 | 空・コメント・他セクションの plugins、明示した設定ファイル等で mypy 移行提案が消える |
| `faster-python-type-checker:140,158` | 0 → 1 | 16 | 別ステップ等のプラグイン、依存グループ・Poetry・`[tool.*]` にある既採用の検査器を見落とす |
| `pyright-milestone:203` | 1 → 0 | 2 | Buildkite / GitLab の `rye sync --all-features` と `requirements-dev.lock` の pyright 1.1.364 |
| `ci-consistency:76` | 1 → 0 | 3 | CircleCI / Buildkite / GitLab の `pip install pydantic` と pyproject の 2.12.0。`--repository-only` で `outdated-pydantic-v2` 欠落 |
| `yaml-inheritance:83` | 1 → 0 | 2 | CircleCI / Buildkite の複数 `<<` から継承した `docker build --no-cache .`。`--workflow-only --mode exploratory` |
| `docker-command-evidence:92,102` | 1 → 0 | 2 | Compose の `working-directory: infra`、別コンテキストの `Dockerfile.prod`。dockerignore と npm の診断欠落 |
| `node-run-compatibility:31` | 1 → 0 | 1 | `engines.node: ">=18 >=22"` と npm スクリプト間呼出し |
| `cdk-version-regressions:222` | 1 → 0 | 1 | 直下の aws-cdk-lib 2.263.0 とネストした 2.267.0 が共存 |
| `checkout-context-regressions:33` | 0 → 1 | 2 | `actions/github-script` が相対 `require` / `await import` でリポジトリ内を読むのに checkout 削除を提案 |
| `reusable-workflow-missing-concurrency:238` | 0 → 1 | 1 | 呼出し元が `if: ${{ false }}` でも並行制御を提案 |
| `tooling-supplemental-gates:48–85` | 0 → 1 | 1 | `echo ok` だけの CI と120件の再エクスポートで `--repository-only` に `detected-large-barrel-file` |
| `gradle-static-rules:75` | 0 → 1 | 1 | 未所属の `examples/demo/build.gradle` に `gradle-formatter-apply-in-compile` |
| `hatch-workflow-context:333` | 0 → 1 | 1 | 子の `hatch.toml` がリポジトリ外を指すリンクでも `hatch-without-uv-installer` |

特に `src/repository_diagnostics_python_type_checker.blood:241–265,330–346` には
`pyproject.toml` の代替検査器を読む処理があるが、呼出し側が `is_manifest` に同ファイルを
含めていない。ヘルパーの存在だけを確認するとこの欠落を見逃す。

終了値が変わらない差も多い。通常ファイルで再現した例では、`prefer-mypy-num-workers` が13回、
`consider-eslint-warning-rules-off-in-ci` と `missing-gradle-build-cache` が各8回減少。
`missing-if-changed` は23回、`prefer-nock-memory-fixes` は14回、
`prefer-nextest-for-heavy-rust-tests` は12回増加。別の診断が1件でも残ると終了値は同じになる。

## 独立した CLI 再現（修正前）

以下は上記集計とは別の合成入力。`.github/workflows/ci.yml` に置いて `--mode exploratory --format json`
で比較した。YAML の旧契約は `test/boundary-ci-yaml-references.test.ts:78` と
`test/boundary-yaml-contract.test.ts` も参照。

- `on: push`、`jobs: {b: *missing}` は旧版だけがパーサー警告を出す。
  `jobs: {b: {1: one, 1.0: two}}` も同じ。`true` と `"true"` の組では逆に Blood だけが重複警告。
  `src/yaml_doc.blood:144–245` のキー比較と参照解決を確認する。
- `jobs` 内で `b: &base {runs-on: ubuntu-latest, steps: [{run: npm install}]}` と
  `copy: {<<: *base}` を使うと、旧版は警告・終了0、Blood は継承して5診断・終了1。
  `"<<"` を引用した場合も Blood は継承する。旧版では通常のキー。`src/yaml_doc.blood:356–403`。
- `  b: {runs-on: ubuntu-latest, steps: [{name: "🌟", run: npm install}]}` と空の
  `package-lock.json`（`{}`）で `prefer-npm-ci` の列が57 → 59。UTF-16 とバイト位置の差。
  `src/yaml_doc.blood:727–755`。`--show-workflows` の `a, A2, ci, Z` も `A2, Z, a, ci` の順になる。
- `actions/setup-python@v5` の後の `python -m pip --no-input install requests` で
  `missing-dependency-cache` が消え、`python -m pip install --help` では増える。
  `src/rules/shared/tools_text.blood:546–560`。`npx semantic-release` の候補は両版同じ結果だった。
- `on: pull_request`、`swatinem/rust-cache@v2` の `save-if: "startswith(github.ref,'refs/tags/')"`
  で `ineffective-cache-save-condition` が消える。`src/rules/ineffective_cache_save_condition.blood:377–381`。
- 旧 `docker-cache-export-without-import-like` 相当の修正対象で、ファイル0444、親ディレクトリ0555の
  `--fix` は旧版が EACCES・終了2。Blood は未変更のまま書込エラー表示なし・終了1。
  `src/fix_engine.blood:312–322` は書込前に適用数を増やし失敗を捨てる。親が書込可能だと
  Blood はファイルを置換できた。書込可能な通常例に別の壊れた `jobs: [` を置くと、
  修正後の警告は1回 → 2回。`src/cli.blood:1945–1974` の再実行経路を参照。

## 配布と保守（修正前）

- `README.md:29–30` は Releases のアーカイブを案内する。
  `.github/workflows/publish.yml:778–784` には添付指定がなく、ワークフローは
  `scripts/package-release.sh` を呼ばない。手動で添付された実績の有無は未調査。
- 手動公開用 `verify`（同94–97行）は `publish.needs`（686–691行）にない。
  検証失敗が公開を止めない構造。タグ公開時の検証省略は `docs/publishing.md` に記載済み。
- `docs/docs-site-publishing.md:21`、`site/serve.ts:28`、`formal/README.md:16–26`
  は削除済みのルートスクリプトを案内する。`PACKAGING.md` の全ジョブ共通の検証説明も
  `.github/workflows/ci.yml` のクロスビルドと異なる。`PORT-STATUS.md` の `blood/src` や
  `docs/internal/source-audit-port-gap-2026-12-27.md` は現ツリーで参照できない。
- タイミング・内部状態の簡略化、不正な workspaces 値を空として扱う挙動は
  `PORT-STATUS.md:40–45` に明記済み。廃止した TS 開発ツールとともに検出漏れから除外。

## 修正内容

- Blood 0.0.26 に固定し、依存ロック・CI・夜間検査・公開用ビルドを同期。
  `walk` のパスと深さの指定、借用値の扱いは [移行メモ](BLOOD-NOTES.md) を参照。
- GitHub Actions の checkout、無効ジョブ、キャッシュ、ランナー、再利用ワークフロー、
  Buildkite のコマンドとプラグイン、GitLab の参照と重複、CircleCI 等の YAML 継承を修正。
- JS のロックファイルとバージョン範囲、MSW・Testcontainers のソース判定、
  Python の依存宣言・設定・ワークスペース、JVM・Rust のプロジェクトとコマンド判定を修正。
- Docker のビルド対象・ステージ・パッケージキャッシュ・COPY/ADD・作業ディレクトリ、
  Compose の明示ファイルと上書き設定の扱いを修正。
- `--fix` 書き込み失敗を終了2で報告し、再検査での警告の重複を解消。
  読み取り専用ファイルと書き込み不可の親ディレクトリで、元ファイルの不変も確認。
- 手動公開は検証成功を必須にし、安定版タグで npm と同じ実行ファイルをアーカイブにする。
  手元の npm 1.8.0 の実行ファイルで5種類の梱包とチェックサムを確認した。

## 追加検証の手順

採取した6,535回の内訳は strict 3,387回、exploratory 3,148回。うち
`--workflow-only` は1,224回、`--repository-only` は7回。各入力を元のモードで比較し、
さらにモードだけを strict、exploratory に固定して両方で調べる。同一入力の再利用を含む。
比較用の旧実装・採取データ・スクリプトは一時ディレクトリに置いた。

1. `9219b1a` の `src/main.ts` の `runCli` と、現ツリーを `blood build` でビルドした
   CLI に同じ引数を渡す。両方の作業ディレクトリは採取した各リポジトリのルート。
2. JSON を読み、`scannedAt` と前述の専用 ID を正規化する。共有診断の ID 別件数、
   終了値、標準エラー、レポート全体を個別に突き合わせる。警告の順序のみの差も記録する。
3. strict では表示されない提案が `propagationClusters` にだけ現れることがある。
   実際に、元のモードで共有 ID と終了値が一致した段階でも、全入力を exploratory にすると
   MSW の別パッケージへの別名・ロック解決等で5回、Buildkite の `Tests` ラベルで1回、
   余分な診断が出た。依存バージョンの解決と単語境界の判定を修正し、回帰テストを追加した。

## 第1回の固定入力と動作確認（`6ffb484`）

- `blood test` は1,872件合格（実行190、キャッシュ1,682）、失敗・拒否・スキップ0。
  CLI 比較を並行実行中の初回は Unicode の MemFs テストが seed 4 で30秒を超えた。
  同じ制限で再実行し、同テストの8ケースを含め全件合格した。
- 旧 `blood/scripts/parity.ts --cli --golden` は732一致、1不一致、実行エラー0。
  不一致は `--version`（1.7.0 と 1.8.0）で、比較スクリプト自体は終了1。
- 636入力 × 4種類（GitHub、GitLab、SARIF、`--diff`）は標準出力・標準エラー・
  終了値が一致。SARIF の版番号だけを正規化した。
- `--fix` の書き込み拒否は両方とも終了2。旧版の `EACCES` と Blood の
  `Cannot write suggested edit target` で文面は異なる。壊れた YAML と修正対象が
  同居する例では、再検査しても解析警告は1回だった。
- `bash scripts/check-blood.sh all` と `git diff --check` を通過。
  自リポジトリの `--workflow-only` で5ワークフローを解析。サイトは367ページ、
  362ルール、内部リンク5,731件を確認し、テスト18件が合格した。

## 互換性の判定基準案

基準は `9219b1a` で利用者が観測できる挙動。専用ルールとその集計、時刻、版番号、
警告順、診断文に列挙するディレクトリの順序を除外し、他の差は個別に判断する。
警告や列挙要素の欠落・重複、診断順位の変化は順序の例外に含めない。

1. 旧版の登録表、解説、実際の出力を照合し、共有診断ごとに発火例と、条件を一つだけ
   変えて発火しなくなる例を残す。複数の CI や取得経路がある場合は経路ごとに確認する。
2. 旧 CLI と同じリポジトリ・引数で診断全文、位置、順位、集計、警告、終了値を比較する。
   `--diff` の非変更、`--fix` の書き込み結果と再適用、失敗時のファイル状態も確認する。
3. 旧テストで採取できなかった経路を列挙し、生成入力と実リポジトリを加える。
   比較手順と最小化した反例を保存し、別の作業環境で再実行できるようにする。
4. 対応 OS・CPU ごとに配布物を実行し、パス、改行、権限、リンクなどに依存する結果を確認する。
   クロスビルド成功と対象 OS での動作確認は別々に記録する。

これらは今後の受け入れ基準案で、今回の合格項目の一覧ではない。

## 検証の限界

対象は macOS arm64 上の採取済み入力。絶対パス、外部リンク、ディレクトリ列挙順、
非同期の警告順などは実行環境の影響を受ける。リンクの検証には実在する外部ファイルを
使う回帰テストも用いる。全入力の同値性、外部 API、他 OS での実行、実際の公開は未検証。
第2回では YAML のコレクションキーと日付も検査した。特殊タグ、極端な数値キー、
CircleCI の正規表現、壊れた Compose YAML の復旧、Dockerfile の JSON・ヒアドキュメント、
非 ASCII のファイル名照合、内部状態とタイミング表示には未検証の範囲がある。
