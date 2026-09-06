import { Router, Request, Response } from 'express';
import {
  isLineConfigured,
  verifySignature,
  replyMessage,
  pushMessage,
  upsertRecipient,
  getActiveRecipients,
  broadcastToActive,
} from '../modules/lineService';
import { generateDailyBrief } from '../modules/dailyBrief';
import { chat } from '../modules/geminiAgent';

const router = Router();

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
    await pushMessage(userId, '🌱 已連結 Self-growth！之後每天早上會傳今日任務給你。');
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
        '🌱 已連結 Self-growth！每天早上我會傳今天該做的事，你也可以隨時傳訊息回報進度。'
      );
    }
    return;
  }

  if (event.type === 'message' && event.message?.type === 'text' && userId) {
    await upsertRecipient(userId);
    const userText: string = event.message.text ?? '';
    try {
      const result = await chat(userText, []);
      let reply = result.reply || '完成';
      if (result.actions?.length) {
        reply += `\n\n✅ ${result.actions.join('\n✅ ')}`;
      }
      if (event.replyToken) await replyMessage(event.replyToken, reply);
    } catch (err) {
      console.error('[line] AI 處理失敗:', err);
      if (event.replyToken) {
        await replyMessage(event.replyToken, '處理時出了點問題，稍後再試一次。');
      }
    }
  }
}

export default router;
