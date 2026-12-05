# Publishing

## 前提条件 (共通)

- `bun.lock` が最新でコミット済みであること（CI は `bun install --frozen-lockfile` で検証し、pre-push の `scripts/check-lockfile-sync.sh` も同じ検証を行う）
- lint / test / audit がローカルで通っていること（tag push 時は CI が Verify しない）
- npm に同じ version が未存在であること（CI が重複チェックするが事前確認推奨）
- GitHub への push 権限があること

## 1.6 からのパッケージ構成

- ルートの `ci-perf-lint` が CLI 本体。公開するパッケージはこれだけ。
- 旧 `@yoshi-taka/ci-perf-lint` と短い名前の wrapper は新規公開しない。過去の公開版は削除しない。
- scoped版の利用者は依存を `ci-perf-lint` に置き換える。実行コマンド名・CLIオプションは変わらない。
- READMEはルートの `README.md` のみ。コピー・同期は不要。公開済みREADMEは次のpublishまで変わらない。
- npmとGitHubの両方で読めるよう、画像・ドキュメントへのリンクは絶対URLにする。
- 長いコード例は手動改行し、npmの狭い本文幅でも横スクロールを抑える。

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

完全自動。version bump から tag push までをローカルで行い、CI が publish + release する。

### 手順

#### 1. version を決める

| 種別 | version 例 | tag 例 |
|------|-----------|--------|
| stable | `1.1.0` | `v1.1.0` |
| prerelease | `1.1.0-alpha.0` | `v1.1.0-alpha.0` |

#### 2. version を書き換える

ルート `package.json` の `"version"` を更新する。依存を変更した場合は `bun.lock` も更新する。

#### 3. commit

```sh
git add package.json
GIT_EDITOR=false git commit -m "chore: bump version to <version>"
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

| # | Step | 内容 | 備考 |
|---|------|------|------|
| 1 | Checkout | tag commit を checkout | |
| 2 | Setup Node | Node 24 + npm registry | |
| 3 | Setup Bun | Bun 1.4.4 | |
| 4 | Install | `bun install --frozen-lockfile` | lockfile 未コミットだと失敗 |
| 5 | Build | `bun run build` | `dist/cli.js` を生成 |
| 6 | Validate package | パッケージ名が `ci-perf-lint`、tag と root version が一致することを確認 | scoped版は公開しない |
| 7 | Resolve meta | version / dist-tag を決定 | stable → `latest`, prerelease → `alpha` |
| 8 | Check version | `ci-perf-lint` を `npm view` で確認 | 公開済みならスキップ |
| 9 | Publish | ルートで `npm publish --access public` | 未公開の場合のみ |
| 10 | GitHub Release | `softprops/action-gh-release` で Release 作成 | prerelease tag の場合は skip |
| 11 | Docs branch | publish job 成功後、同じ tag commit へ `docs-main` を進める | stable tag のみ。Cloudflare Workers Builds がビルド・配信 |

### 注意

- tag push 時は **Verify step が実行されない**（lint / test / audit / smoke test はスキップ）。必ず事前にローカルで確認すること。
- CI が作成する GitHub Release の初期本文は自動生成（commit 履歴ベース）。公開許可後、上記の確認済みリリースノートで置き換える。
- 同梱物は `dist/`, `README.md`, `LICENSE`（`package.json` の `files` フィールドによる）。
- 依存を変更したら必ず `bun install` で `bun.lock` を更新し、`package.json` と同じ commit に含めること。片方だけ push すると CI / publish の frozen install が失敗する（pre-push の `lockfile-sync` で検出）。
- `docs-main` は force-push しない。古い tag の再実行は巻き戻しではなく失敗させる。
- docs job の成功はブランチ更新まで。Cloudflare Workers Builds の配信成功と対象 commit を別途確認する。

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
| Verify (lint+test+build+smoke) | なし | **あり** |
| version bump | 手動（事前に commit） | `bump_version=true` で自動実行 |
| GitHub Release 作成 | あり（stable のみ） | なし |
| 本番 docs 更新 | stable tag のみ | なし |

### version bump の挙動

`bump_version=true` 時の自動 bump:

| dist_tag | コマンド | 例 |
|----------|---------|-----|
| `alpha` | `npm version prerelease --preid=alpha --no-git-tag-version` | `1.0.0` → `1.0.1-alpha.0` |
| `latest` | `npm version patch --no-git-tag-version` | `1.0.0` → `1.0.1` |

**minor / major bump には対応していない。** `1.0.0` → `1.1.0` のような bump が必要な場合は必ず tag push を使うこと。

---

## 補足

- **`git push --tags` 禁止**: すべてのローカル tag が送信され、古い version の publish workflow が複数同時に発火する。必ず `git push origin v<特定のversion>` で 1 つずつ push する。
- **CI 上の Bun version**: `1.4.4` 固定。ローカルと異なる場合は `publish.yml` の `bun-version` を更新すること。
- **publish → docs deploy**: stable tag の publish job 成功後、`docs` job がその commit を `docs-main` に非 force push。Cloudflare Workers Builds が静的サイトをビルド・配信する。`main` push・prerelease・手動publishでは更新しない。初期設定・Pages移行は [Docs Site Publishing](docs-site-publishing.md) を参照。
- **publish 失敗時**: tag workflow は同じ version のまま再実行できる。公開済みならpublishをスキップする。registry の通信・認証エラーは「未公開」とみなさず停止する。dispatch で再実行する場合は意図せず再 bump しないよう入力を確認する。
