# CLAUDE.md - Project Context & Rules

## Project Overview
- **Name**: Self-growth
- **Repository**: https://github.com/masterfeng123/Self-growth.git
- **Primary Objective**: Personal growth management system with a focus on local server deployment and automated workflows.

## Environment & Tech Stack
- **Languages**: TypeScript / JavaScript
- **Runtime**: Node.js v22
- **Frontend**: Vanilla JS + HTML + CSS（無框架）
- **Database**: SQLite（better-sqlite3），資料檔位於 `data/selfgrowth.db`
- **AI**: 本機 Claude Code CLI（`claude -p`，走訂閱額度，不走 API 計費）
- **Process Manager**: PM2
- **Deployment**: Local Server, port 3000

## Development Guidelines
- **Communication**: Always respond in **Traditional Chinese (繁體中文)**.
- **Code Style**: Maintain consistency with the existing codebase. Use clear, descriptive variable names.
- **Robustness**: Implement proper error handling (`try/catch`) for all asynchronous operations.
- **Architecture**: Follow First Principles. Keep logic modular and avoid unnecessary dependencies.

## Key Commands
- **Install Dependencies**: `npm install`
- **Build Project**: `npx tsc`
- **Restart Server**: `pm2 restart self-growth --update-env`
- **View Logs**: `pm2 logs self-growth --lines 30 --nostream`
- **Git Push**: `git add .; git commit -m '...'; git push origin main`

## PM2 啟動指令
```bash
pm2 start dist/index.js --name "self-growth"
```

## Project Structure
```
src/
  index.ts              — Express 主程式（port 3000）
  db/database.ts        — SQLite 初始化（所有資料表）
  utils/date.ts         — 換日工具（DAY_START_HOUR=6，早上 6:00 換日）
  routes/
    daily.ts            — 每日挑戰
    goals.ts            — 目標瀑布（horizon: life/10yr/5yr/1yr/1mo/1wk/mit）
    habits.ts           — 習慣追蹤
    journal.ts          — 成長日記
    stats.ts            — 統計
    extra.ts            — 額外成就
    projects.ts         — 專案監控（含 Debug Log 整合）
    debugLogs.ts        — Debug Log
    calendar.ts         — 行事曆
    expenses.ts         — 記帳（品項/金額/分類/日期、週月合計、每月預算）
    foodLogs.ts         — 飲食記錄（吃什麼 + LINE 照片，data/food_photos/）
    line.ts             — LINE webhook（文字→AI 助理、圖片→飲食照片）+ /test-push /status
    weeklyReport.ts     — AI 週報
    ai.ts               — AI 助理
    usage.ts            — API 使用量（Gemini + Claude OAuth）
    achievements.ts     — 成就系統
  modules/
    gamification.ts     — XP / 等級 / 成就
    claudeCli.ts        — 呼叫本機 claude -p（stdin 餵 prompt，禁用內建工具）
    claudeAgent.ts      — AI 助理：先抽動作(extract)→執行→用人設口吻回一句(phrase)，依序不平行
    agentTools.ts       — 助理工具定義與執行（日記/習慣/目標/成就/專案/DebugLog/
                          行事曆 add_calendar_event,list_schedule/記帳 add_expense,get_spending/
                          飲食 add_food_log/get_dashboard）
    weeklyEval.ts       — AI 週報生成（claude -p，預設 claude-sonnet-5）
    claudeOAuthUsage.ts — Claude Pro/Max 用量（OAuth token，api.anthropic.com）
    scheduler.ts        — Cron 排程（06:00 換日）
    emailService.ts     — Gmail 通知
    lineService.ts      — LINE Messaging API 封裝（驗簽 / push / reply / 收件人表）
    dailyBrief.ts       — 每日 LINE 推播內容（今日挑戰＋行程＋未打卡習慣＋AI 建議 3 件事）
    upcoming.ts         — 近期行程/目標/里程碑查詢（calendar 與 LINE 共用）
public/
  index.html            — 前端 SPA
  css/style.css
  js/app.js
```

## 重要架構決策

### 換日邏輯
- 換日時間：**早上 6:00**（非午夜）
- 統一由 `src/utils/date.ts` 管理：
  - `appToday()` → JS 用
  - `SQL_TODAY` → SQLite 查詢用（`date('now','localtime','-6 hours')`）
- 修改換日時間只需改 `DAY_START_HOUR` 常數

### AI：本機 Claude CLI（取代 Gemini API）
- 全部改用 `claude -p`（`src/modules/claudeCli.ts`），走本機已登入的訂閱額度，**不產生 API 費用**
- 前置：機器上 `claude login`；pm2 process 要能在 PATH 找到 `claude`
- 呼叫方式：`spawn('claude', ['-p','--model',...,'--disallowed-tools',...,'--max-turns','1'])`，prompt 走 stdin
- 禁用所有內建工具（Bash/Read/Write…），只讓它回文字/JSON
- 模型：助理預設 `claude-haiku-4-5`、週報 `claude-sonnet-5`，可用 `CLAUDE_AGENT_MODEL` / `CLAUDE_REPORT_MODEL` 覆寫
- 用量會計入 Claude OAuth 的 5h/7d 視窗（見下方），不再寫 `api_usage_logs`
- 使用處：`claudeAgent`（AI 助理 / LINE 回報）、`weeklyEval`（週報）、`dailyBrief`（每日建議）、`routes/news`（新聞翻譯與摘要）
- 延遲：haiku 約 5-20 秒、sonnet 約 20-60 秒；LINE 回覆用 reply token（1 分鐘內有效），逾時才 fallback

### Claude OAuth 用量
- 端點：`https://api.anthropic.com/api/oauth/usage`（非 claude.ai）
- Auth：`Authorization: Bearer <accessToken>`（需加 `anthropic-version: 2023-06-01`）
- Token 來源：`~/.claude/.credentials.json` → `claudeAiOauth.accessToken`
- Token 每 ~5 小時過期，過期後需 `claude login` 更新
- 60 秒 in-memory cache 避免頻繁呼叫
- **已知限制**：OAuth refresh（`client_id`）尚未實作，需靠 Claude Code 更新 credentials

### LINE 整合
- 用 **LINE Messaging API**（官方帳號 + Messaging channel），LINE Notify 已停用
- **推播**：伺服器 outbound 呼叫 `api.line.me`，內網即可，不需公網 IP
- **收訊息**：只能靠 webhook（`POST /api/line/webhook`），需 Cloudflare Tunnel 之類把該路徑對外
  - 驗簽：`x-line-signature` = HMAC-SHA256(raw body, CHANNEL_SECRET) base64
  - `src/index.ts` 的 `express.json({ verify })` 保留 `req.rawBody` 供驗簽
- 收件人存 `line_recipients` 表（首次傳訊息 / follow 時自動 upsert），單人也用表
- 收到文字訊息 → `claudeAgent.chat()` → `replyMessage`（處理太久 replyToken 過期時自動改 push）
- 收到圖片 → 存 `data/food_photos/` + 建待補說明的 food_log；下一句文字（10 分內）自動補進去
- 每日推播排程在 `scheduler.ts`，時間由 `LINE_PUSH_HOUR` 控制（預設 07:00 Asia/Taipei）
- 使用者要自己做的設定步驟見 `docs/SETUP.md`

### 資料庫遷移
- 使用 `safeAlter()` 安全新增欄位（已存在時靜默跳過）
- 所有 `CREATE TABLE` 使用 `IF NOT EXISTS`

### 前端效能
- **禁用** `backdrop-filter`（CPU 無 GPU 時極耗效能）
- **禁用** 無限 CSS animation（同樣原因）
- CDN 腳本（marked.js, highlight.js）用 `defer` 移至 body 底部
- Debug Log 預覽預設**關閉**，手動切換才渲染（避免打字卡頓）

## .env 必填項目
```
PORT=3000
DB_PATH=./data/selfgrowth.db
# AI 改用本機 claude -p，無需 API key（先 claude login）
# CLAUDE_AGENT_MODEL=claude-haiku-4-5     # 選填
# CLAUDE_REPORT_MODEL=claude-sonnet-5     # 選填
EMAIL_USER=...     # Gmail，選填
EMAIL_PASS=...
EMAIL_TO=...
LINE_CHANNEL_ACCESS_TOKEN=...   # LINE Messaging API，選填
LINE_CHANNEL_SECRET=...
LINE_PUSH_HOUR=7                # 每日推播時間（0-23），預設 7
```

## .gitignore 重要排除項
```
node_modules/
dist/
data/          ← 使用者資料（SQLite）不上傳
.env           ← API 金鑰不上傳
.claude/       ← Claude Code 設定（含 OAuth token）不上傳
```

## 已實作功能清單
| 功能 | 路由 | 說明 |
|------|------|------|
| 每日挑戰 | `/api/daily` | 60 個挑戰輪播，打卡得 XP |
| 目標瀑布 | `/api/goals` | life→10yr→5yr→1yr→1mo→1wk→MIT 層級 |
| 習慣追蹤 | `/api/habits` | 連勝、打卡記錄 |
| 成長日記 | `/api/journal` | 心情 1-5 分 |
| 額外成就 | `/api/extra` | 難度 1/2/3 對應 +20/40/70 XP |
| 專案監控 | `/api/projects` | 里程碑、進度日誌 + Debug Log 整合 |
| Debug Log | `/api/debug-logs` | Markdown、嚴重度、連結專案 |
| 行事曆 | `/api/calendar` | 月曆 + 時間線，支援多天行程 |
| AI 週報 | `/api/weekly-report` | 每週日 20:00 自動生成 |
| AI 助理 | `/api/ai/chat` | claude -p 回傳 JSON，人設=溫柔穩定的伴侶語氣 |
| Claude 用量 | `/api/usage/claude/oauth` | 5h/7d 用量視窗 |
| 今日面板 | `/api/calendar/upcoming` | 近 7 天行程 + 目標截止提醒 |
| LINE 助理 | `/api/line/*` | 每日推播今日任務；文字→claudeAgent；圖片→飲食照片 |
| 記帳 | `/api/expenses` | 品項/金額/7 分類/日期，本週(週一起)/本月合計，每月預算超支提醒(21:00) |
| 飲食記錄 | `/api/food-logs` | 只記吃什麼；LINE 傳照片→存 data/food_photos/→下一句文字補說明 |

## GitHub
- Branch：`main`
- 推送前確認 `.env`、`data/`、`.claude/` 不在 staged 檔案內
