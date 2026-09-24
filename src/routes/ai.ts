import { Router, Request, Response } from 'express';
import { chat, ChatMessage } from '../modules/claudeAgent';

const router = Router();

// 只有網頁內網呼叫時才沒有 token；App 透過公開的 cloudflare tunnel 呼叫，一定要帶正確 token
router.use((req: Request, res: Response, next) => {
  const expected = process.env.APP_API_TOKEN;
  if (expected && req.headers['x-app-token'] !== expected) {
    return res.status(401).json({ success: false, message: 'unauthorized' });
  }
  next();
});

// POST /api/ai/chat
router.post('/chat', async (req: Request, res: Response) => {
  try {
    const { message, history } = req.body as { message: string; history?: ChatMessage[] };
    if (!message?.trim()) return res.status(400).json({ success: false, message: '訊息不可為空' });
    const result = await chat(message.trim(), history ?? []);
    res.json({ success: true, data: result });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message ?? 'AI 回應失敗' });
  }
});

export default router;
