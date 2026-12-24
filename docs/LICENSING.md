# 授權與資料

## 軟體

以 [MIT License](../LICENSE) 發布，保留原作者署名（[AUTHORS](../AUTHORS)、[NOTICE](../NOTICE)）。
`vendor/` 內的第三方程式各自依其授權檔。

## 資料（不適用 MIT）

依原專案 `docs/LICENSING.md` 的邊界處理：

| 來源 | 約束 | 本專案的做法 |
| --- | --- | --- |
| [VNDB](https://vndb.org/d17) | 資料庫 [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)、內容 [DbCL 1.0](https://opendatacommons.org/licenses/dbcl/1-0/)；API 限非商業使用，有速率限制 | 只用官方 API；頁尾顯示 ODbL 署名 |
| [Bangumi](https://bgm.tv/about/copyright) | 開發者平台協議與版權聲明 | 只用官方 `api.bgm.tv`；不讀使用者資料 |

- 倉庫裡**沒有任何題庫資料**。每支手機在遊玩時直接查詢，結果只留在該分頁的記憶體與房主手機的瀏覽器儲存區。
- 封面直接引用 VNDB 圖床，不下載、不轉存；只顯示 VNDB 評級為非情色、非血腥（`sexual < 0.5`、`violence < 0.5`）的圖。
- 作品簡介只在公布答案時顯示，預設收合。角色立繪套用相同的圖片分級過濾。
- 每支手機會在瀏覽器儲存區暫存熱門 500 部的標題與封面網址一週。
- 原專案的背景音樂授權不明，沒有搬過來。
