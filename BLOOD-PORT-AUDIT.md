# Blood 移植の差分監査（2026-12-29）

初回の比較対象は `9219b1a` の TypeScript 1.7.0 と `74ad008` の Blood 1.8.0。
macOS arm64、Bun 1.5.0、Blood 0.0.25、`blood build`。同じリポジトリと
CLI オプションで、共有ルールの診断、警告、位置、終了値、修正結果が保存されるかを調べた。
以下の初回監査の件数・行番号は修正前のもの。固定例に含まれなかった入力で、検出漏れと余分な診断を確認した。

## 再比較の結果（Blood 0.0.26、修正後）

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

## 固定入力と動作確認（修正後）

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

## 検証の限界

対象は macOS arm64 上の採取済み入力。絶対パス、外部リンク、ディレクトリ列挙順、
非同期の警告順などは実行環境の影響を受ける。リンクの検証には実在する外部ファイルを
使う回帰テストも用いる。全入力の同値性、外部 API、他 OS での実行、実際の公開は未検証。
YAML の非スカラーキーや日付の解釈、非 ASCII のファイル名照合、簡略化した内部状態と
タイミング表示には差が残り得る。
