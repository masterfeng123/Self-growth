# Self-growth

> 個人成長管理系統 — 把目標、習慣、日記、專案、記帳、飲食都收在一處，
> 並用 LINE 當日常介面：每天推播今日任務，用聊天記錄進度，傳照片記飲食。

A self-hosted personal growth tracker with a LINE chat interface.
Node.js + TypeScript + SQLite，前端無框架，AI 走本機 Claude CLI（訂閱額度，非 API 計費）。

---

## 功能

| 模組 | 說明 |
|------|------|
| 每日挑戰 | 60 題輪播，打卡得 XP，連勝計算，換日時間 06:00 可調 |
| 目標瀑布 | life → 10yr → 5yr → 1yr → 1mo → 1wk → MIT 七層 |
| 習慣追蹤 | 連勝、打卡歷史、分類 |
| 成長日記 | 心情 1–5、標籤 |
| 專案監控 | 里程碑、進度日誌，整合技術 Debug Log |
| 行事曆 | 月曆 + 時間線，支援多天行程 |
| 記帳 | 品項／金額／分類，本週（週一起）與本月合計，每月預算超支提醒 |
| 飲食記錄 | 只記吃什麼；LINE 傳照片自動存檔並綁定下一句說明 |
| AI 週報 | 每週日自動生成，data-grounded prompt，要求每個觀察都綁具體數字 |
| AI 助理 | 自然語言操作以上所有模組（新增、打卡、查詢） |
| 遊戲化 | XP / 等級 / 成就徽章 / 連勝 |
| LINE 整合 | 每日推播今日任務；文字→助理；圖片→飲食照片 |

---

## 技術亮點

**AI 助理不走付費 API**
改呼叫本機已登入的 `claude -p`（Claude Code CLI），用訂閱額度。
`src/modules/claudeCli.ts` 以 `child_process` spawn，system prompt 走 `--system-prompt-file`
（多行內容當 CLI 參數會被 shell 破壞），並在獨立暫存目錄執行避免載入專案設定。

**兩段式 agent**（`src/modules/claudeAgent.ts`）
1. *extract*：純資料任務，把使用者訊息拆成一或多個工具呼叫（JSON）
2. 執行工具（`src/modules/agentTools.ts`，14 個工具，寫入 SQLite）
3. *phrase*：用固定人設把結果講成一句話
聊天那條看不到工具 schema，避免被問「你會什麼」時噴出功能清單。

**LINE webhook 不對外開 port**
內網伺服器不監聽公網；`cloudflared` 主動向外建立隧道，只暴露 `/api/line/webhook` 一條路徑。
webhook 以 HMAC-SHA256 驗簽（`express.json({ verify })` 保留 raw body）。

**照片 → 飲食記錄的關聯**
LINE 圖片訊息先下載存檔、建一筆待補說明的記錄，並以 in-memory map 記住「這位使用者剛傳了照片」；
下一句文字（10 分鐘內）自動補成該筆說明。

**前端刻意不用框架**
Vanilla JS + 單一 SPA，針對無 GPU 的本機環境優化：禁用 `backdrop-filter` 與無限 CSS animation，
CDN 腳本 `defer`，重渲染區塊按需觸發。

**穩健性**
- SQLite `safeAlter()` 安全加欄位、所有建表 `IF NOT EXISTS`
- 換日邏輯集中在 `src/utils/date.ts`（`appToday()` / `SQL_TODAY`），改一個常數就好
- 所有外部呼叫（LINE、claude、SMTP）包 try/catch，未設定時靜默略過、伺服器照常啟動

---

## 架構

```
src/
  index.ts              Express 入口（port 3000）
  db/database.ts         SQLite schema + 遷移
  utils/date.ts          換日工具（06:00 換日）
  routes/                每個功能一支 router（daily / goals / habits / journal /
                         projects / calendar / expenses / foodLogs / line / ai / ...）
  modules/
    claudeCli.ts         呼叫本機 claude -p
    claudeAgent.ts       兩段式 AI 助理
    agentTools.ts        助理工具定義與執行
    dailyBrief.ts        每日推播內容組裝
    weeklyEval.ts        AI 週報生成
    lineService.ts       LINE Messaging API 封裝（驗簽 / push / reply / 下載內容）
    scheduler.ts         node-cron 排程
    gamification.ts      XP / 等級 / 成就
public/                  無框架 SPA（index.html / js/app.js / css/style.css）
docs/SETUP.md            部署與設定（Claude 登入 / .env / LINE bot / cloudflared）
```

**Stack**：TypeScript · Node 22 · Express 5 · better-sqlite3 · node-cron · nodemailer ·
Claude Code CLI · LINE Messaging API · Cloudflare Tunnel · PM2

---

## 執行

```bash
npm install
cp .env.example .env        # 填入需要的值（見 docs/SETUP.md）
npx tsc
node dist/index.js          # 或 pm2 start dist/index.js --name self-growth
```

開 <http://localhost:3000>。LINE / AI / Email 為選配，未設定不影響核心功能。
完整設定（含 LINE bot 申請、cloudflared、資料安全說明）見 [`docs/SETUP.md`](docs/SETUP.md)。

---

## 資料

所有個人資料存在 `data/selfgrowth.db`（SQLite）與 `data/food_photos/`，
均在 `.gitignore` 內，不進版控。repo 只有程式碼與資料表結構。
