import { Router, Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import fs from 'fs';
import path from 'path';
import {
  isLineConfigured,
  verifySignature,
  replyMessage,
  pushMessage,
  upsertRecipient,
  getActiveRecipients,
  broadcastToActive,
  downloadContent,
} from '../modules/lineService';
import { generateDailyBrief } from '../modules/dailyBrief';
import { chat, phrase } from '../modules/claudeAgent';
import { completeToeic, pushToeicToday, TOEIC_DONE_PREFIX } from '../modules/toeicPlan';
import { appToday } from '../utils/date';
import { checkinFromLine, pushCheckinCard, DAILY_CHECKIN_DATA } from '../modules/dailyCheckin';
import db from '../db/database';
import { FOOD_PHOTO_DIR } from './foodLogs';

const router = Router();

// userId → 剛傳照片但還沒說吃什麼的那筆 food_log（10 分鐘內有效）
const pendingPhoto = new Map<string, { foodLogId: string; at: number }>();
const PENDING_TTL = 10 * 60 * 1000;

// GET /api/line/status
router.get('/status', (_req: Request, res: Response) => {
  res.json({
    success: true,
    data: {
      configured: isLineConfigured(),
      recipients: getActiveRecipients().length,
    },
  });
});

// POST /api/line/register — 手動登記收件人（webhook 尚未接通時用）
// body: { userId: "Uxxxxxxxx" }（可在 LINE Developers → Basic settings → Your user ID 找到）
router.post('/register', async (req: Request, res: Response) => {
  try {
    const userId = String(req.body?.userId ?? '').trim();
    if (!/^U[0-9a-f]{32}$/.test(userId)) {
      return res.status(400).json({ success: false, message: 'userId 格式錯誤（應為 U 開頭 + 32 碼十六進位）' });
    }
    await upsertRecipient(userId);
    await pushMessage(userId, '嗨，我在囉。以後每天早上我會陪你看今天想做的事。');
    res.json({ success: true, data: { recipients: getActiveRecipients().length } });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err?.message ?? '登記失敗' });
  }
});

// POST /api/line/test-push — 內網手動測試每日推播
router.post('/test-push', async (_req: Request, res: Response) => {
  try {
    const text = await generateDailyBrief();
    const count = await broadcastToActive(text);
    res.json({ success: true, data: { sentTo: count, text } });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err?.message ?? '推播失敗' });
  }
});

// POST /api/line/test-ping — 輕量推播測試（只送一句話，不經 AI）
router.post('/test-ping', async (_req: Request, res: Response) => {
  try {
    if (!isLineConfigured()) return res.status(400).json({ success: false, message: 'LINE 尚未設定' });
    const events = db.prepare(
      `SELECT title, time, end_time, all_day FROM calendar_events
       WHERE date <= date('now','localtime') AND COALESCE(end_date, date) >= date('now','localtime')
       ORDER BY all_day DESC, time`
    ).all() as any[];
    const lines = events.map(e => {
      const when = e.all_day || !e.time ? '全天' : e.time + (e.end_time ? '–' + e.end_time : '');
      return `・${when}　${e.title}`;
    });
    const body = events.length ? `今天共 ${events.length} 項行程：\n${lines.join('\n')}` : '今天沒有行程';
    const count = await broadcastToActive(`✅ 推播測試成功（${new Date().toLocaleString('sv')}）\n\n${body}`);
    if (count === 0) return res.status(400).json({ success: false, message: '沒有收件人，請先傳一則訊息給官方帳號' });
    res.json({ success: true, data: { sentTo: count } });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err?.message ?? '推播失敗' });
  }
});

// POST /api/line/test-checkin — 手動推播「一般打卡」按鈕卡片
router.post('/test-checkin', async (_req: Request, res: Response) => {
  try {
    if (!isLineConfigured()) return res.status(400).json({ success: false, message: 'LINE 尚未設定' });
    const count = await pushCheckinCard(false);
    if (count === 0) return res.status(400).json({ success: false, message: '沒有收件人，請先傳一則訊息給官方帳號' });
    res.json({ success: true, data: { sentTo: count } });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err?.message ?? '推播失敗' });
  }
});

// POST /api/line/test-toeic — 內網手動推播今天的多益進度＋完成按鈕
router.post('/test-toeic', async (_req: Request, res: Response) => {
  try {
    const count = await pushToeicToday(false);
    res.json({ success: true, data: { sentTo: count } });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err?.message ?? '推播失敗' });
  }
});

// POST /api/line/webhook — LINE 平台呼叫
router.post('/webhook', (req: Request, res: Response) => {
  const rawBody: Buffer | undefined = (req as any).rawBody;
  const signature = req.header('x-line-signature');
  console.log(`[line] webhook 收到請求（sig=${signature ? '有' : '無'}, events=${(req.body?.events ?? []).length}）`);

  if (!verifySignature(rawBody ?? JSON.stringify(req.body), signature)) {
    console.warn('[line] webhook 簽章驗證失敗');
    return res.status(401).send('invalid signature');
  }

  // LINE 要求 webhook 立即回應，事件非同步處理
  res.status(200).send('OK');

  const events: any[] = req.body?.events ?? [];
  for (const event of events) {
    handleEvent(event).catch(err => console.error('[line] handleEvent 失敗:', err));
  }
});

async function handleEvent(event: any): Promise<void> {
  const userId: string | undefined = event?.source?.userId;

  if (event.type === 'follow' && userId) {
    await upsertRecipient(userId);
    if (event.replyToken) {
      await replyMessage(
        event.replyToken,
        '嗨，我在囉。以後每天早上我會提醒你今天想做的事，白天有做什麼、吃了什麼、花了什麼，都可以跟我說，我幫你記著。'
      );
    }
    return;
  }

  // ── 按鈕（postback）：多益完成回報 ──
  if (event.type === 'postback' && userId) {
    const data: string = event.postback?.data ?? '';
    if (data === DAILY_CHECKIN_DATA) {
      await replyMessage(event.replyToken, await checkinFromLine(), userId);
    } else if (data.startsWith(TOEIC_DONE_PREFIX)) {
      const arg = data.slice(TOEIC_DONE_PREFIX.length);
      const date = arg === 'today' ? appToday() : arg; // 圖文選單的固定按鈕用 today
      if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        await replyMessage(event.replyToken, completeToeic(date), userId);
      }
    }
    return;
  }

  if (event.type !== 'message' || !userId) return;

  // ── 圖片訊息：存成飲食照片，等下一句文字補說明 ──
  if (event.message?.type === 'image') {
    await upsertRecipient(userId);
    try {
      const buf = await downloadContent(event.message.id);
      if (!buf) throw new Error('下載失敗');
      const fname = `${uuidv4()}.jpg`;
      fs.writeFileSync(path.join(FOOD_PHOTO_DIR, fname), buf);
      const foodLogId = uuidv4();
      db.prepare(`INSERT INTO food_logs (id, description, photo) VALUES (?, '', ?)`).run(foodLogId, fname);
      pendingPhoto.set(userId, { foodLogId, at: Date.now() });
      if (event.replyToken) await replyMessage(event.replyToken, '收到了，這餐吃了什麼？跟我說一下我幫你記。');
    } catch (err) {
      console.error('[line] 圖片處理失敗:', err);
      if (event.replyToken) await replyMessage(event.replyToken, '照片好像沒存成功，等一下再傳一次好嗎？');
    }
    return;
  }

  if (event.message?.type !== 'text') return; // 貼圖、語音等略過

  await upsertRecipient(userId);
  const userText: string = event.message.text ?? '';

  // ── 文字備援：「多益完成」 ──
  if (/^多益\s*(完成|打卡)/.test(userText.trim())) {
    await replyMessage(event.replyToken, completeToeic(appToday()), userId);
    return;
  }

  // ── 剛傳過照片 → 這句話當作那張照片的說明 ──
  const pending = pendingPhoto.get(userId);
  if (pending && Date.now() - pending.at < PENDING_TTL) {
    pendingPhoto.delete(userId);
    try {
      db.prepare(`UPDATE food_logs SET description = ? WHERE id = ?`).run(userText.trim(), pending.foodLogId);
      const reply = await phrase(userText, [`吃的記好了（含照片）：${userText.trim()}`]);
      await replyMessage(event.replyToken, reply, userId);
    } catch (err) {
      console.error('[line] 照片說明更新失敗:', err);
      await replyMessage(event.replyToken, '記好了，照片也存起來了。', userId);
    }
    return;
  }
  pendingPhoto.delete(userId);

  console.log(`[line] 使用者：「${userText}」`);
  try {
    const result = await chat(userText, []);
    console.log(`[line] 動作 ${result.actions.length} 筆：${result.actions.join(' ｜ ') || '（無）'}`);
    console.log(`[line] 回覆：「${result.reply}」`);
    await replyMessage(event.replyToken, result.reply || '嗯', userId);
  } catch (err) {
    console.error('[line] AI 處理失敗:', err);
    await replyMessage(event.replyToken, '剛剛有點忙不過來，可以再跟我說一次嗎？', userId);
  }
}

export default router;
