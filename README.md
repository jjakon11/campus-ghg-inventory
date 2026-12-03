# 大專校院溫室氣體盤查教學系統

本專案是純前端靜態網站。所有輸入、計算、檢核與 Excel 產生作業都在使用者瀏覽器內完成，不需後端、資料庫、帳號、API Key 或付費服務。

## 本機預覽

請使用 HTTP 伺服器，不要直接雙擊 `index.html`，否則瀏覽器可能禁止讀取相對路徑的 JSON 與 Excel 範本。

```bash
python3 -m http.server 8080
```

開啟 `http://localhost:8080/`。

## GitHub Pages 部署

1. 將本資料夾全部內容放進 GitHub repository。若網站要放在子目錄，不需修改程式，所有資源均使用相對路徑。
2. 在 GitHub repository 開啟 `Settings` → `Pages`。
3. `Build and deployment` 選擇 `Deploy from a branch`。
4. 選擇要部署的 branch 與 `/ (root)`，按下 `Save`。
5. 部署完成後，以 GitHub Pages 提供的 HTTPS 網址開啟。

若使用者重新整理頁面，資料會從 LocalStorage 還原。更換瀏覽器或裝置前，請先下載 JSON 備份。

## 個人學術網站整合

把整個資料夾上傳到個人網站任一子目錄，例如 `/tools/campus-ghg/`，再連結到該目錄的 `index.html`。伺服器需正確提供 `.json`、`.xlsx`、`.ods` 與 `.pdf` 靜態檔案。

## iframe 內嵌

```html
<iframe
  src="https://example.edu.tw/tools/campus-ghg/"
  title="大專校院溫室氣體盤查教學系統"
  loading="lazy"
  style="width:100%;min-height:900px;border:0"
></iframe>
```

若網站設定 Content Security Policy，請允許 `frame-src` 與 `frame-ancestors` 所需來源。LocalStorage 會依 iframe 來源網域分開保存；部分瀏覽器的嚴格隱私模式可能限制第三方 iframe 儲存，此時建議使用獨立頁面或 JSON 備份。

## 目錄

- `index.html`：手機優先的六步驟盤查流程。
- `assets/css/`：版面與響應式樣式。
- `assets/js/`：資料管理、計算、檢核與 Excel 產生程式。
- `assets/data/official-data.json`：由專案內官方 ODS 抽取的代碼、係數、GWP、郵遞區號與 V5 欄位結構。
- `assets/templates/大專校院_V5_匯入範本.xlsx`：官方 V5 ODS 參考檔轉成 XLSX 後的瀏覽器匯出底稿。
- `assets/reference/`：使用者提供的環境部官方原始參考檔。
- `docs/`：欄位對照、計算規則與技術決策。

## 隱私

學生姓名、學號與組別只存在瀏覽器 LocalStorage 與 JSON 備份。V5 Excel 匯出不會把這些教學欄位寫入任何官方工作表。

