import { Router, Request, Response } from 'express';
import { syncIlearning, addCourse, listItems, lastSync } from '../modules/ilearning';

const router = Router();

// GET /api/ilearning — 作業/測驗清單與最近同步狀態
router.get('/', (_req: Request, res: Response) => {
  try {
    res.json({ success: true, data: { items: listItems(), lastSync: lastSync() } });
  } catch {
    res.status(500).json({ success: false, message: '無法取得 i-learning 資料' });
  }
});

// POST /api/ilearning/sync — 立即同步（背景執行，約 1～3 分鐘）
router.post('/sync', async (_req: Request, res: Response) => {
  try {
    const r = await syncIlearning();
    res.status(r.ok ? 200 : 500).json({ success: r.ok, message: r.message, data: r });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err?.message ?? '同步失敗' });
  }
});

// POST /api/ilearning/courses { courseId, name } — 新增要追蹤的課程
router.post('/courses', (req: Request, res: Response) => {
  try {
    const { courseId, name } = req.body ?? {};
    if (!/^\d+$/.test(String(courseId || '')) || !name) return res.status(400).json({ success: false, message: 'courseId（數字）與 name 為必填' });
    addCourse(String(courseId), String(name));
    res.json({ success: true });
  } catch {
    res.status(500).json({ success: false, message: '新增失敗' });
  }
});

export default router;
