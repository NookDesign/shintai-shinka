# 身体進化｜総合ボディ管理システム

自分専用のボディ管理PWA（iPhone向け・日本語UI）。ビルド不要の素のESモジュール構成で、GitHub Pages からそのまま配信します。

- データは端末内の IndexedDB にのみ保存（サーバー送信なし）。設定画面から JSON/CSV でバックアップ。
- スキーマ変更は `js/db.js` の `MIGRATIONS` に追記（既存データを壊さない）。
- 画面は `js/views/*.js`、ルーティングは `js/app.js` の `ROUTES`。
- 「今日の学び」の教材は `learn/`（形式と足し方は `learn/README.md`）。
- 思い出アルバムは `js/album*.js`・`js/views/album*.js`・`css/album*.css`。写真は端末内の `albums`・`albumPhotos`・`albumFiles` にだけ保存し、同期とJSONバックアップには含めない（画面内の専用バックアップを使う）。手書き書体は `vendor/fonts`（SIL OFL）。
- 恩返しする人は `js/people.js`（保存・日付の計算・お知らせ）、`js/views/people.js`、`js/views/notices.js`。記録は `rebuild` ストアの5つの表に入り、記念日は予定へコピーせず `js/agenda.js` が読んで表示する。公開リポジトリなので実在の人の情報は書かない。
- 更新時は `sw.js` の `CACHE`・`js/app.js` の `APP_VERSION`・`version.json` を同じ番号に上げる（開いている端末は `js/autoUpdate.js` が自動で切り替える）。
- 1日は 5:00〜29:00（0:00〜4:59 は前の日）。日付は `js/util.js` の `today()` / `dayOf()`、時刻の表示は `dayClock()`、入力は `timeSel()` を使う（`new Date()` から暦の日付を直接作らない）。
- 筋トレのメニューは `js/plan.js`（計画の版は `DEFAULT_PLAN.version`。上げると旧計画は `trainingPlanHistory` に残る）、部位別セット数は `volumeTargets()`（直接・間接、肩は前部・中部・後部）、次回の目安は `js/data.js` の `suggestNext()`、研究の根拠は `js/trainingEvidence.js`。
