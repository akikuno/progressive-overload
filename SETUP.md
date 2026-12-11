# セットアップ

GitHub Pages で公開し、自分の Google アカウントだけで使えるようにして、記録を GitHub に同期するまでの手順です。

## 仕組み

```
スマホのブラウザ ──ログイン──▶ Google
      │ 記録
      ▼
Apps Script(本人確認) ──コミット──▶ 記録用リポジトリ(非公開)
      ▲
アプリ本体は GitHub Pages(公開。記録は含まない)
```

GitHub Pages は静的ファイルを配るだけで、閲覧者を制限できません。そのためアプリの画面の部品は誰でも取得できますが、記録は Apps Script が本人と確認したときだけ読み書きできます。メールアドレスと GitHub トークンは Apps Script にだけ置き、このリポジトリには書きません。

## 1. リポジトリ

- アプリ用: `progressive-overload`(公開)。Settings → Pages → Source を **GitHub Actions** にします。`main` への push で公開されます。
- 記録用: `progressive-overload-log`(**非公開**)。README 付きで作ります(空だと書き込めません)。

## 2. GitHub トークン

<https://github.com/settings/personal-access-tokens/new> で fine-grained token を作ります。

- Repository access: **Only select repositories** → `progressive-overload-log` だけ
- Permissions: Repository permissions → **Contents: Read and write**
- 有効期限が来ると「GitHubに書き込めません」と表示されます。作り直して手順 4 の `GITHUB_TOKEN` を差し替えてください。

## 3. Google の OAuth クライアント

<https://console.cloud.google.com/auth/clients> でプロジェクトを作り、クライアントを作成します。

- 同意画面を求められたら、対象は **外部**。テストユーザーに自分のアカウントを追加します。公開申請は不要です。
- アプリケーションの種類: **ウェブ アプリケーション**
- 承認済みのリダイレクト URI: `https://<ユーザー名>.github.io/progressive-overload/`(**末尾の `/` まで一致**させる)

表示されるクライアント ID を控えます。クライアント シークレットは使いません。

## 4. Apps Script

1. <https://script.google.com> で新しいプロジェクトを作り、`Code.gs` の中身を [server/Code.gs](server/Code.gs) に置き換えます。
2. プロジェクトの設定で「appsscript.json マニフェスト ファイルをエディタで表示する」を有効にし、中身を [server/appsscript.json](server/appsscript.json) に置き換えます。
3. プロジェクトの設定 → スクリプト プロパティに追加します。

   | プロパティ | 値 |
   |---|---|
   | `GOOGLE_CLIENT_ID` | 手順 3 のクライアント ID |
   | `ALLOWED_EMAIL` | 利用を許可する Google アカウント |
   | `GITHUB_REPO` | `<ユーザー名>/progressive-overload-log` |
   | `GITHUB_TOKEN` | 手順 2 のトークン |

4. エディタで `checkSetup` を選んで実行し、権限を許可します。ログに `OK` と出れば接続できています。
5. デプロイ → 新しいデプロイ → ウェブアプリ。実行するユーザーは **自分**、アクセスできるユーザーは **全員** にします。「全員」でも、本人と確認できない要求は `Code.gs` が拒否します。

`https://script.google.com/macros/s/…/exec` の URL を控えます。`Code.gs` を変えたときは、デプロイを管理 → 編集 → 新バージョンで更新すると URL が変わりません。

## 5. アプリに設定

[js/config.js](js/config.js) にクライアント ID と URL を書いて `main` に push します。どちらも公開されて問題ない値です。

スマートフォンで公開 URL を開いてログインし、共有メニューから「ホーム画面に追加」すると、アプリとして使えます。

## 困ったとき

- **すべての端末をログアウトさせる**: スクリプト プロパティの `SESSION_SECRET` を削除します。端末に残った記録は消えないので、紛失した端末は端末側の機能で消去してください。
- **`redirect_uri_mismatch`**: 手順 3 の URI が、末尾の `/` まで一致しているか確認します。
- **過去の状態に戻す**: 記録用リポジトリの履歴から `data.json` を取り出し、「データ」→「読み込む」で戻せます。
