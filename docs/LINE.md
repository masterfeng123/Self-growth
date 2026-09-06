# LINE 串接設定指南

Self-growth 透過 **LINE Messaging API** 做兩件事：

1. 每天早上（`LINE_PUSH_HOUR`，預設 07:00）自動推播「今天該做的事」到你的 LINE。
2. 你在 LINE 傳訊息回報進度（例如「打卡冥想」「完成今天的挑戰」「新增日記 今天很順利」），
   由現有的 Gemini AI 助理解讀並寫入資料庫。

> LINE Notify 已於 2025 年停用，本專案改用 Messaging API。

---

## A1. 建立 LINE 官方帳號與 Messaging API channel

1. 開 <https://developers.line.biz/console/>，用 LINE 帳號登入。
2. 建立一個 **Provider**（名稱隨意，例如 `self-growth`）。
3. 在該 Provider 下 **Create a new channel** → 選 **Messaging API**。
4. 填 channel 名稱、描述、類別、地區，建立。
5. 進入 channel 後：
   - **Basic settings** 分頁 → 複製 **Channel secret** → 填入 `.env` 的 `LINE_CHANNEL_SECRET`
   - **Messaging API** 分頁 → 最下方 **Channel access token (long-lived)** → **Issue** →
     複製 → 填入 `.env` 的 `LINE_CHANNEL_ACCESS_TOKEN`
6. **Messaging API** 分頁其他設定：
   - **Auto-reply messages**：**停用**（否則會蓋掉我們的回覆）
   - **Greeting messages**：可留可關
   - **Webhook URL**：先留空，等 A3
7. 用手機 LINE 掃 **Messaging API** 分頁的 QR code，把這個官方帳號加為好友。

填完 `.env` 後：

```bash
npx tsc
pm2 restart self-growth --update-env
curl http://localhost:3000/api/line/status      # 應回 {"configured":true, ...}
```

---

## A2. 安裝 Cloudflare Tunnel（讓 LINE 能呼叫 webhook）

伺服器在內網，不開任何 port；`cloudflared` 主動向外連線，只把 webhook 這條路徑暴露出去。

下載：<https://github.com/cloudflare/cloudflared/releases> → `cloudflared-windows-amd64.exe`，放固定路徑。

### 方式一：快速測試（網址每次會變）

```bash
cloudflared tunnel --url http://localhost:3000
```

輸出會有一行 `https://xxxx-xxxx.trycloudflare.com`，記下來。

### 方式二：固定網址（建議，需要一個掛在 Cloudflare 的網域）

```bash
cloudflared tunnel login
cloudflared tunnel create self-growth
# 編輯 ~/.cloudflared/config.yml：
#   tunnel: <上一步的 tunnel id>
#   credentials-file: C:\Users\<you>\.cloudflared\<id>.json
#   ingress:
#     - hostname: growth.你的網域.com
#       service: http://localhost:3000
#     - service: http_status:404
cloudflared tunnel route dns self-growth growth.你的網域.com
cloudflared tunnel run self-growth
```

可再用 PM2 常駐：`pm2 start "cloudflared tunnel run self-growth" --name cf-tunnel`

---

## A3. 綁定 Webhook

1. 伺服器 + cloudflared 都啟動後，把
   `https://<你的 tunnel 網址>/api/line/webhook`
   填進 LINE console 的 **Messaging API → Webhook URL**。
2. 按 **Verify** → 應顯示 Success（200）。
3. 打開 **Use webhook** 開關。

---

## 驗證

| 步驟 | 指令 / 動作 | 預期 |
|------|-------------|------|
| 設定就緒 | `curl http://localhost:3000/api/line/status` | `configured:true` |
| 加好友 | 手機加官方帳號好友 | 收到歡迎訊息；`recipients` 變 1 |
| 推播測試 | `curl -X POST http://localhost:3000/api/line/test-push` | LINE 收到每日 brief |
| 回報測試 | LINE 傳「新增日記 標題測試 內容今天很好」 | 收到「日記已新增」，App 日記頁出現該篇 |
| 排程 | 等到 `LINE_PUSH_HOUR:00`（Asia/Taipei） | 自動收到每日 brief |

除錯：`pm2 logs self-growth --lines 50 --nostream`，找 `[line]` / `[scheduler]` / `[dailyBrief]`。

---

## 常見問題

- **Verify 失敗 401**：`LINE_CHANNEL_SECRET` 沒填對，或伺服器沒重啟（`--update-env`）。
- **收得到訊息但沒回覆**：Auto-reply 沒關；或 `LINE_CHANNEL_ACCESS_TOKEN` 過期／錯誤（看 log）。
- **推播沒反應**：還沒有人加好友（`recipients:0`），先加好友再 `test-push`。
- **免費額度**：Messaging API 免費方案每月 200 則推播訊息；`reply`（回覆使用者）不計入。
  每日推播 1 則 × 30 天 = 30 則，額度充足。
