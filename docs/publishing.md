# Publishing

## 前提条件 (共通)

- `bash scripts/check-blood.sh all` と `blood test` がローカルで通っていること
- `scripts/package-npm.sh` でステージしたパッケージを `scripts/check-package-contents.ts` が検証できること
- npm に同じ version が未存在であること（CI が重複チェックするが事前確認推奨）
- GitHub への push 権限があること

## パッケージ構成

- ルートの `ci-perf-lint` が npm パッケージ本体。公開するパッケージはこれだけ。
- 旧 `@yoshi-taka/ci-perf-lint` と短い名前の wrapper は新規公開しない。過去の公開版は削除しない。
- scoped版の利用者は依存を `ci-perf-lint` に置き換える。実行コマンド名・CLIオプションは変わらない。
- 1.8 以降の npm パッケージは Blood のネイティブ実行バイナリを同梱する:
  - `darwin-arm64`
  - `linux-arm64`
  - `linux-x64`
  - `win32-arm64`
  - `win32-x64`
- `npx ci-perf-lint` / `bunx ci-perf-lint` は `npm/bin/ci-perf-lint.js` (ESM launcher) が現在のプラットフォームのバイナリを選んで実行する。1.6〜1.7 と同じく Node shebang の bin なので、npx / bunx とも追加フラグなしで動く。
- 1.7 以前の npm 版は TypeScript 版 CLI (`dist/cli.js`) だった。1.8 以降は同じコマンド名・オプションのまま、対応プラットフォームのネイティブバイナリを同梱する。
- README はルートの `README.md` のみ。ステージ時にコピーされる。コピー・同期は不要。公開済みREADMEは次のpublishまで変わらない。
- npm と GitHub の両方で読めるよう、画像・ドキュメントへのリンクは絶対 URL にする。
- 長いコード例は手動改行し、npm の狭い本文幅でも横スクロールを抑える（64 桁以内。`scripts/check-package-contents.ts` が検証する）。
- version の正本は `src/cli.blood`。`node scripts/release-version.mjs set <version>` を使うと CLI、SARIF の tool version、SARIF test の version をまとめて更新できる。

### 初回 1.6 安定版公開後の scoped版 deprecated 指定

これは一度だけの、公開とは別のregistry操作。実行前にユーザーの承認を得る。
CIでは自動実行しない。npmのpublish認証（OIDC）をdeprecated操作にも使えるとは仮定しない。

1. `ci-perf-lint@1.6.0` がregistryから取得でき、`latest` が1.6.0以降になったことを確認する。
2. 一時環境で `bunx ci-perf-lint@1.6.0 --version` が成功することを確認する。配布manifestのbin・依存にscoped版が不要なことも確認する。
3. scopedパッケージの変更権限を持つnpmアカウントで認証し、次を実行する（必要なら対話OTPをユーザーに依頼）:

   ```sh
   npm deprecate '@yoshi-taka/ci-perf-lint@*' 'Deprecated: use ci-perf-lint instead. The CLI command is unchanged.'
   ```

4. `npm view @yoshi-taka/ci-perf-lint@1.5.5 deprecated` で案内文が反映されたことを確認する。

`unpublish` は行わない。旧版・旧lockfileのインストール経路は残す。1.6のprerelease段階ではdeprecatedにしない。

## Git 操作は非対話で実行する

- リリース作業では Vim 等のエディタを起動しない。commit / tag のメッセージは必ず `-m` で指定する。
- Git コマンドには `GIT_EDITOR=false` を付ける。想定外にエディタが必要になった場合は対話待ちせず失敗させる。
- タグは `git tag -a v<version> -m "Release v<version>"` で作成する。メッセージなしの `git tag v<version>` は使わない。
- `tag.gpgSign=true` の環境では、単純な `git tag v<version>` も署名付きタグ扱いになり、`-m` がないとエディタが起動する。
- Git 設定は変更せず、既存の署名設定を維持する。認証・署名で失敗した場合は原因を確認してから再実行する。

---

## リリースノート

PR は必須にしない。リリース前にエージェントが前回公開タグからリリース対象 commit までを整理し、利用者向けのドラフトを作る。
公開するリリースノートは英語で書く。推敲用のドラフトは日本語でもよい。

1. 比較元・比較先を明記し、commit 履歴と実際の差分を確認する。未リリースの変更を混ぜない。
2. 利用者への影響で「新機能 / 改善 / 修正 / 注意点」に分類する。該当しない見出しは省略する。
3. 各項目は「何ができるようになったか / 何が直ったか」を短く説明する。内部リファクタ・テスト追加・依存更新は原則省略し、利用者に影響する場合だけ載せる。
4. 破壊的変更・設定変更・移行手順があれば「注意点」に明記する。末尾にタグ間の比較リンクを添える。commit 一覧そのものを本文にしない。
5. ユーザーがドラフトを確認する。公開の許可を得てから、CI が作成した GitHub Release の本文を確認済みノートで置き換え、反映を確認する。

現行 workflow は本文を自動生成するため、この置き換えは別途必要。ノート作成だけでは commit / tag / push / publish の許可にはならない。

---

## Method 1: tag push (安定版 / prerelease 共通)

完全自動。version bump から tag push までをローカルで行い、CI がネイティブバイナリを build して publish + release する。

### 手順

#### 1. version を決める

| 種別 | version 例 | tag 例 |
|------|-----------|--------|
| stable | `1.8.0` | `v1.8.0` |
| prerelease | `1.8.0-alpha.0` | `v1.8.0-alpha.0` |

#### 2. version を書き換える

```sh
node scripts/release-version.mjs set <version>
```

`src/cli.blood`、`src/reporters_sarif.blood`、`src/reporters_sarif_tests.blood` の version が更新される。

#### 3. commit

```sh
GIT_EDITOR=false git commit -m "chore: bump version to <version>" -- \
  src/cli.blood src/reporters_sarif.blood src/reporters_sarif_tests.blood
```

#### 4. main に push

tag が指す commit が main に存在する必要がある（GitHub Release が main を対象とするため）。

```sh
git push origin main
```

#### 5. tag を打つ

```sh
GIT_EDITOR=false git tag -a v<version> -m "Release v<version>"
```

#### 6. tag を push する

**`git push --tags` は絶対に使わないこと。** 過去の tag が全部押し込まれて publish workflow が暴発する。

```sh
git push origin v<version>
```

### CI の実行内容

`v*` tag が push されると `.github/workflows/publish.yml` が発火する:

1. `prepare`: `src/cli.blood` の version と tag の一致を検証し、dist-tag を決定
2. `build-unix` / `build-darwin` / `build-windows` / `build-windows-arm`: native Linux runner で `linux-x64` / `linux-arm64`、Linux 上の Zig で `darwin-arm64`、native Windows で `win32-x64`、Linux + Clang/xwin で `win32-arm64` をビルド。Linux/Windows は `--version` と self-audit、cross ビルドは Mach-O/PE アーキテクチャを確認
3. `publish`: artifact をステージし、`scripts/package-npm.sh` → `scripts/check-package-contents.ts` で tarball 内容・manifest・README を検証
4. `ci-perf-lint@<version>` が未公開なら `npm publish --access public --tag <dist-tag>` を実行（stable は `latest`、prerelease は `alpha`）
5. stable の tag のみ GitHub Release を作成

### 注意

- tag push 時は **Verify job が実行されない**。必ず事前にローカルの `bash scripts/check-blood.sh all` と `blood test` を確認すること。
- CI が作成する GitHub Release の初期本文は自動生成（commit 履歴ベース）。公開許可後、上記の確認済みリリースノートで置き換える。
- 同梱物は `bin/ci-perf-lint.js`、5 プラットフォームの native binary、`README.md`、`LICENSE`（`package.json` の `files` による）。
- 公開済み version はスキップされる。registry の通信・認証エラーは「未公開」とみなさず停止する。
- publish 成功後の stable tag のみ、同じ workflow の `docs` job が `docs-main` をその commit まで進める。`docs-main` は force-push しない。古い tag の再実行は巻き戻しではなく失敗させる。
- docs job の成功はブランチ更新まで。Cloudflare Workers Builds の配信成功と対象 commit を別途確認する。緊急時は `.github/workflows/docs-main.yml` を手動実行できる。

---

## Method 2: workflow_dispatch (手動)

GitHub Actions の UI から実行する。tag 不要、main 以外の branch からも実行可能。

### 手順

1. GitHub リポジトリ → Actions → Publish workflow → Run workflow
2. パラメータ入力:

| field | 値 | 説明 |
|-------|-----|------|
| `dist_tag` | `alpha` / `latest` | publish 時の npm dist-tag |
| `bump_version` | `true` / `false` | `true` にすると CI が version を自動で進めて publish |

### CI の実行内容

tag push との差分:

| 項目 | tag push | workflow_dispatch |
|------|----------|-------------------|
| version 重複チェック | あり（ci-perf-lint） | あり（bump 後のci-perf-lint） |
| Verify (`blood check` / `lint` / `test`) | なし | **あり** |
| version bump | 手動（事前に commit） | `bump_version=true` で自動実行 |
| GitHub Release 作成 | あり（stable のみ） | なし |
| 本番 docs 更新 | stable tag のみ（publish 成功後） | なし |

### version bump の挙動

`bump_version=true` 時の自動 bump は `scripts/release-version.mjs next`:

| dist_tag | 例 |
|----------|-----|
| `alpha` | `1.7.0` → `1.7.1-alpha.0`（prerelease は連番） |
| `latest` | `1.7.0` → `1.7.1`（prerelease なら同じ core version） |

**minor / major bump には対応していない。** `1.7.0` → `1.8.0` のような bump が必要な場合は必ず tag push を使うこと。
`bump_version=true` の version はそのビルド内だけに使われ、commit はされない。

---

## 補足

- **CI 上の実行環境**: Node 24 / Bun 1.5 / Blood 0.0.25。
- **npm publish 認証**: `.github/workflows/publish.yml` は `environment: npm` と OIDC (`id-token: write`) を使う。
- **publish 失敗時**: tag workflow は同じ version のまま再実行できる。公開済みなら publish をスキップする。registry の通信・認証エラーは「未公開」とみなさず停止する。dispatch で再実行する場合は意図せず再 bump しないよう入力を確認する。
- **publish → docs deploy**: stable tag の publish 成功後、同じ `.github/workflows/publish.yml` の `docs` job がその commit を `docs-main` に非 force push する。緊急時のみ `.github/workflows/docs-main.yml` を workflow_dispatch で手動実行できる。初期設定・Pages 移行は [Docs Site Publishing](docs-site-publishing.md) を参照。
