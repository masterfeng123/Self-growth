import { Router, Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import db from '../db/database';

const router = Router();

// GET /api/backlog — 未完成的「想做但不急」清單
router.get('/', (_req: Request, res: Response) => {
  try {
    const rows = db.prepare(
      `SELECT * FROM backlog_tasks WHERE done = 0 ORDER BY created_at`
    ).all();
    res.json({ success: true, data: rows });
  } catch {
    res.status(500).json({ success: false, message: '無法取得清單' });
  }
});

// POST /api/backlog
router.post('/', (req: Request, res: Response) => {
  try {
    const { title, description } = req.body ?? {};
    if (!title || !String(title).trim()) {
      return res.status(400).json({ success: false, message: '標題為必填' });
    }
    const id = uuidv4();
    db.prepare(`INSERT INTO backlog_tasks (id, title, description) VALUES (?, ?, ?)`)
      .run(id, String(title).trim(), description || null);
    res.status(201).json({ success: true, data: db.prepare('SELECT * FROM backlog_tasks WHERE id = ?').get(id) });
  } catch {
    res.status(500).json({ success: false, message: '新增失敗' });
  }
});

// PUT /api/backlog/:id/done
router.put('/:id/done', (req: Request, res: Response) => {
  try {
    const r = db.prepare(`UPDATE backlog_tasks SET done = 1 WHERE id = ?`).run(req.params.id);
    if (!r.changes) return res.status(404).json({ success: false, message: '找不到該筆' });
    res.json({ success: true });
  } catch {
    res.status(500).json({ success: false, message: '更新失敗' });
  }
});

// DELETE /api/backlog/:id
router.delete('/:id', (req: Request, res: Response) => {
  try {
    const r = db.prepare('DELETE FROM backlog_tasks WHERE id = ?').run(req.params.id);
    if (!r.changes) return res.status(404).json({ success: false, message: '找不到該筆' });
    res.json({ success: true });
  } catch {
    res.status(500).json({ success: false, message: '刪除失敗' });
  }
});

export default router;
