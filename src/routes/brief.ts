import { Router, Request, Response } from 'express';
import { generateSpokenBrief } from '../modules/dailyBrief';

const router = Router();

// GET /api/brief/today?token=xxx — 給 iPhone App 抓取，回傳可直接朗讀的純文字
router.get('/today', async (req: Request, res: Response) => {
  const expected = process.env.APP_API_TOKEN;
  if (!expected || req.query.token !== expected) {
    return res.status(401).send('unauthorized');
  }
  try {
    const text = await generateSpokenBrief();
    res.type('text/plain; charset=utf-8').send(text);
  } catch {
    res.status(500).send('無法產生今日行程');
  }
});

export default router;
