# 身体進化｜総合ボディ管理システム

自分専用のボディ管理PWA（iPhone向け・日本語UI）。ビルド不要の素のESモジュール構成で、GitHub Pages からそのまま配信します。

- データは端末内の IndexedDB にのみ保存（サーバー送信なし）。設定画面から JSON/CSV でバックアップ。
- スキーマ変更は `js/db.js` の `MIGRATIONS` に追記（既存データを壊さない）。
- 画面は `js/views/*.js`、ルーティングは `js/app.js` の `ROUTES`。
- 更新時は `sw.js` の `CACHE` と `js/app.js` の `APP_VERSION` を上げる。
