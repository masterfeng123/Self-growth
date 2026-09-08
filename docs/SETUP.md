# 安裝與設定 — 你要自己做的事

這份文件列出「程式碼以外、需要你本人操作」的事項。分成 **一次性設定** 和 **日常維護**。

## 這套系統怎麼運作（30 秒版）

```
你的電腦（內網，port 3000）
 ├─ Node 伺服器：網頁介面 + API + 排程
 ├─ 本機 Claude CLI（claude -p）：AI 助理、週報、每日建議、新聞翻譯 — 走你的 Claude 訂閱，不走 API 付費
 ├─ SQLite：你的所有資料都在 data/selfgrowth.db（不上傳）
 └─ cloudflared：只把「/api/line/webhook」這一條路徑對外，讓 LINE 能把你的訊息送進來
```

伺服器**不對外開任何 port**。唯一對外的通道是 cloudflared 主動向外建立的連線，而且只暴露 webhook 一個路徑。

---

# 一次性設定

## 1. 讓 AI 能用（Claude CLI 登入）

AI 相關功能都靠本機的 `claude` 指令：

```bash
claude login
```

登入你的 Claude 帳號（Pro 或 Max 皆可）。確認 `claude --version` 有反應、`where claude`（或 `which claude`）找得到執行檔。

> ⚠️ 這個登入 token 大約每 5 小時會過期，過期後 AI 功能會失敗。看到 AI 沒反應就重跑一次 `claude login`。

## 2. 建立 `.env`（放你的密碼，**絕對不要外流**）

```bash
cp .env.example .env
```

然後編輯 `.env` 填入你的值。`.env` 已經在 `.gitignore` 裡，**永遠不會被 git 追蹤，也不要用任何方式傳給別人或貼到網路上**。裡面會有：

| 變數 | 說明 | 必填 |
|------|------|------|
| `PORT` / `DB_PATH` | 預設值即可 | - |
| `LINE_CHANNEL_ACCESS_TOKEN` | 見步驟 3 | LINE 功能要 |
| `LINE_CHANNEL_SECRET` | 見步驟 3 | LINE 功能要 |
| `LINE_PUSH_HOUR` | 每日推播時間 0–23，預設 7 | 選填 |
| `EMAIL_USER` / `EMAIL_PASS` / `EMAIL_TO` | Gmail 通知（App Password） | 選填 |
| `CLAUDE_AGENT_MODEL` / `CLAUDE_REPORT_MODEL` | 想換模型才填 | 選填 |

改完 `.env` 後一定要：

```bash
npx tsc
pm2 restart self-growth --update-env
```

## 3. 申請 LINE bot 並拿到憑證

1. 開 <https://developers.line.biz/console/>，用 LINE 帳號登入。
2. 建一個 **Provider**（名稱一旦建立不可刪改，個人用途填自己的名字或 `self-growth`，**不要填公司名**）。
3. Provider 下 **Create a new channel** → 選 **Messaging API** → 填名稱／描述／類別。
4. 進入這個 channel：
   - **Basic settings** 分頁 → 複製 **Channel secret**（32 碼）→ 貼到 `.env` 的 `LINE_CHANNEL_SECRET`
   - **Messaging API** 分頁 → 捲到最底 **Channel access token** → 按 **Issue** → 複製那一長串（約 170 字元）→ 貼到 `.env` 的 `LINE_CHANNEL_ACCESS_TOKEN`
5. 用手機 LINE 掃 **Messaging API** 分頁的 QR code，把這個官方帳號加為好友。

改完 `.env` 記得做步驟 2 尾巴的 `tsc` + `pm2 restart`。
確認：`curl http://localhost:3000/api/line/status` 應回 `{"configured":true,...}`。

## 4. cloudflared（讓 LINE 能把訊息送進來）

下載 `cloudflared-windows-amd64.exe`（<https://github.com/cloudflare/cloudflared/releases>），放到專案資料夾（已 gitignore）。

用 pm2 常駐：

```bash
pm2 start cloudflared.exe --name cf-tunnel --output cloudflared.log --error cloudflared.log -- tunnel --url http://localhost:3000 --no-autoupdate
pm2 save
```

拿目前的網址：

```bash
grep -Eo 'https://[a-z0-9-]+\.trycloudflare\.com' cloudflared.log | tail -1
```

> ⚠️ 免費版網址**每次 cf-tunnel 重啟（重開機、當機）就會變**，變了要回步驟 5 重填 Webhook URL。想要固定網址就得用自己掛在 Cloudflare 的網域做 named tunnel（`cloudflared tunnel login / create / route dns`）。

## 5. LINE 後台開 4 個開關（← 目前最常卡在這）

### 5a. LINE Developers Console → 你的 channel → **Messaging API** 分頁
- **Webhook URL** 填：`https://<步驟4的網址>/api/line/webhook` → 按 **Update**
- 按 **Verify** → 要顯示 **Success**（不是 Success 就照下方「常見問題」處理）
- **Use webhook** 開關 → **打開**

### 5b. LINE Official Account Manager（<https://manager.line.biz/>）→ 設定 → **回應設定**
- **回應模式** → 選 **Bot**（選「聊天」的話 LINE 根本不會呼叫 webhook）
- **Webhook** → **啟用**
- **自動回應訊息** → **停用**（不然它會用罐頭訊息「感謝您的訊息」蓋掉 bot 的回覆）

## 6.（選配）讓 pm2 開機自動啟動

```bash
pm2 save
pm2 startup   # 依畫面指示操作；Windows 可用 pm2-installer 或工作排程器
```

---

# 日常維護

| 狀況 | 你要做的 |
|------|----------|
| AI 突然都不回應 / 週報生成失敗 | `claude login` 重新登入（token 約 5 小時過期） |
| LINE 傳訊息沒反應 | 查 `pm2 logs self-growth --lines 40 --nostream` 有沒有 `[line] webhook 收到請求`。沒有 → cf-tunnel 網址變了，回步驟 4 拿新網址、回步驟 5a 重填 + Verify |
| 改了程式碼（git pull 之後） | `npm install`（有需要）→ `npx tsc` → `pm2 restart self-growth --update-env` |
| 想改每日推播時間 / 換 AI 模型 | 改 `.env` → `pm2 restart self-growth --update-env` |

---

# 你的資料放在哪、什麼會離開這台電腦

## 留在本機、不上傳、git 追不到

- `data/selfgrowth.db` — 你所有的日記、目標、習慣、記帳、飲食記錄
- `data/food_photos/` — 你傳到 LINE 的食物照片
- `.env` — 你的 LINE 憑證、Email 密碼
- `.claude/`、`~/.claude/.credentials.json` — Claude 登入 token
- `cloudflared.exe` / `*.log`

（以上全都寫在 `.gitignore`，`git` 不會碰。GitHub 上的 repo 只有程式碼，沒有你的任何資料。）

## 會離開這台電腦的（無法避免，這是功能本身）

| 送去哪 | 送什麼 | 時機 |
|--------|--------|------|
| Anthropic（api.anthropic.com） | 你傳給助理的訊息、日記/目標/習慣/記帳等**摘要內容**（週報、每日建議會帶當週資料）、新聞標題 | 每次用到 AI 時 |
| LINE（api.line.me） | bot 要傳給你的訊息文字；你傳的照片會**由我們主動下載回本機**後刪除雲端暫存 | 收發訊息時 |
| Cloudflare | 只是加密隧道的中繼，內容是 HTTPS 加密的 webhook 流量 | LINE 呼叫 webhook 時 |
| Google（Gmail SMTP） | 通知信內容（若有設定 Email） | 發通知時 |

## 建議

- repo 保持 **private**（GitHub 上設定 → Danger Zone 可確認）
- 定期備份 `data/` 資料夾（複製到隨身碟或雲端硬碟）
- 換電腦時：複製整個專案資料夾 + `data/` + `.env`，重跑 `npm install` 即可

---

# 完整驗證清單

```bash
# 1. AI
claude --version
npx tsc && pm2 restart self-growth --update-env

# 2. 伺服器 + LINE 設定
curl http://localhost:3000/api/health          # {"status":"ok"...}
curl http://localhost:3000/api/line/status     # {"configured":true,"recipients":N}

# 3. cloudflared 通到本機
curl "$(grep -Eo 'https://[a-z0-9-]+\.trycloudflare\.com' cloudflared.log | tail -1)/api/health"

# 4. 推播（手機 LINE 應收到）
curl -X POST http://localhost:3000/api/line/test-push
```

- LINE Console 按 **Verify** → **Success**
- 手機在 LINE 傳「你好」→ 20 秒內收到溫柔口氣的回覆（一次記很多事可能 30 秒～1.5 分）
- 傳食物照片 → 回「這餐吃了什麼」→ 再打字 → 網頁「飲食」分頁看得到那張照片

---

# 常見問題

- **Verify 顯示 401 / 簽章錯誤**：`LINE_CHANNEL_SECRET` 沒填對，或 `.env` 改了但沒 `pm2 restart --update-env`。
- **Verify 成功但傳訊息還是沒反應**：99% 是「回應模式」還停在「聊天」，或「Use webhook」沒打開。回步驟 5。
- **收到「感謝您的訊息」**：自動回應訊息還開著，回步驟 5b 停用。
- **推播 `sentTo:0`**：還沒有人加好友，先加好友。
- **AI 回覆很慢或失敗**：Claude 額度用完了（Pro 方案 5 小時視窗較小），等額度回復或 `claude login`。
- **LINE 免費額度**：Messaging API 免費方案每月 200 則**主動推播**；`reply`（回覆你的訊息）不計入。每日推播一天 1 則，夠用。
