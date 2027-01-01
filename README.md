# NavSheet

飛行準備用のA4横帳票とCOM/NAV周波数配置を管理するWebアプリです。初期ソースは2027年1月2日に運用確認済みのMATSULOG Worker v20です。アプリ名の変更やNavMateとの連携は未実装です。

公開アドレス: https://navsheet.yuto24.com/

## 構成

- `worker.mjs`：画面・A4印刷・状態APIの単一Cloudflare Worker
- `public/fonts/noto-sans-jp/`：Noto Sans JP Variable、SIL OFL 1.1。ライセンスは同梱ファイルを参照。
- `wrangler.example.jsonc`：環境ごとに差し替える設定例。実アカウントID・DB ID・運用URLを含みません。
- `migrations/0001_workspace.sql`：新規の空DB用。既存本番DBには適用しません。
- `test/`：合成データのみを使うAPI、経路・マスター、保存、印刷、PC/iPad/スマホの回帰試験。

## ローカル検証

Node.js 24以上を使用します。

```sh
npm ci
npx playwright install chromium
npm test
```

ブラウザ試験は架空のオリジンとメモリ内DBを使用しており、実アカウントや本番DBへの接続は行いません。試験生成物は `test-results/` に出力します。

Workerを別のローカルD1で試す場合は、既存の本番設定を流用せず、設定例をローカルの `wrangler.jsonc` にコピーして適切な開発用DBに置き換えてください。テスト目的の `PUBLIC_TRIAL=true` はローカルだけに限定してください。既定はアクセス拒否です。

## ドメイン移行

環境ごとの設定で `ALLOWED_HOST` を主ホストに指定します。移行中に旧ホストを同じワークスペースで維持する場合に限り、オプション `LEGACY_HOST` と旧ホストのCustom Domainを明示します。別ホストへの書込みを許可する仕組みではなく、書込みはアクセスしたホストと同一オリジンに限定されます。実際のルート設定は公開用設定例には含めません。

## 運用上の注意

初期Workerは共用の状態をD1の1行に保存します。個人別権限や同時編集制御は未実装です。外部公開、既存認証の調整、データ連携・移行は別途設計・承認が必要です。実設定、認証情報、実DBダンプ、元帳票、試用データ、生成済み画像・PDFはリポジトリへ入れません。

初期Worker SHA-256: `4c5235bb64a8f1216ef0422a3e690b18be1c63f159e5a144f85ccdfe2eeb85ff`。運用配布時は設定の承認・ソースハッシュ・資産・Worker versionを照合します。
