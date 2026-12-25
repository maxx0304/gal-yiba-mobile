# 授權與資料

## 軟體

以 [MIT License](../LICENSE) 發布，保留原作者署名（[AUTHORS](../AUTHORS)、[NOTICE](../NOTICE)）。
`vendor/` 內的第三方程式各自依其授權檔。

## 資料（不適用 MIT）

依原專案 `docs/LICENSING.md` 的邊界處理：

| 來源 | 約束 | 本專案的做法 |
| --- | --- | --- |
| [VNDB](https://vndb.org/d17) | 資料庫 [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)、內容 [DbCL 1.0](https://opendatacommons.org/licenses/dbcl/1-0/)；API 限非商業使用，有速率限制 | 用官方每日整包資料製作 `data/`，其餘用官方 API；頁尾顯示 ODbL 署名 |
| [Bangumi](https://bgm.tv/about/copyright) | 開發者平台協議與版權聲明 | 只用官方整包與 `api.bgm.tv`；不讀使用者資料；快照只併入評分、票數、中文名、出場作品與判定用的標籤 |

- `data/` 是題庫快照：熱門前 1024 部作品與其角色，由 `tools/build-snapshot.mjs` 從 VNDB 每日整包與 [Bangumi 官方每週整包](https://github.com/bangumi/Archive)換算而成，是 VNDB 的衍生資料庫，**以 ODbL 1.0 提供，不適用 MIT**。Contains information from [VNDB](https://vndb.org/), which is made available here under the [Open Database License (ODbL)](https://opendatacommons.org/licenses/odbl/1-0/).
- 快照不含使用者資料、作品介紹、角色介紹與任何圖檔（只有圖片網址）。VNDB 要求轉載資料定期同步，所以要定期重新產生。
- 快照沒有的作品，手機在遊玩時直接查詢，結果只留在該分頁的記憶體與手機的瀏覽器儲存區。
- 封面直接引用 VNDB 圖床，不下載、不轉存（唯一例外是分享預覽圖 `assets/preview.png` 裡的一張立繪）；只顯示 VNDB 評級為非情色、非血腥（`sexual < 0.5`、`violence < 0.5`）的圖。
- 作品簡介在公布答案後、玩家點開時才即時查詢，不隨網頁附上。角色立繪套用相同的圖片分級過濾。
- 原專案的背景音樂授權不明，沒有搬過來。
