# 給 Claude 的工作守則

- 全程用繁體中文，介面文字也是。
- **沒有明確同意不能推送。** 先在本機提交、回報，再問要不要推上線；每一批都要重新問。
- 不要動原作者的倉庫；保留 LICENSE、NOTICE 與署名。
- 改了 `js/` 或 `style.css` 要跑 `node tools/stamp.mjs`，再跑 `npm test`。改到玩法或連線再跑 `npm run e2e`（約 2 分鐘）。
- 上線是 `main` 和 `gh-pages` 一起推，然後到正式網站確認版本號已換新。
- 題庫 `data/` 由 `node tools/build-snapshot.mjs` 產生，不要手改。不收作品介紹與圖檔。
- 不顯示性相關標籤與未達圖片分級標準的圖；不用代理或換 IP 躲避流量限制。
- 沒測過的要說沒測過。

踩過的坑和原因見 [docs/NOTES.md](docs/NOTES.md)。
