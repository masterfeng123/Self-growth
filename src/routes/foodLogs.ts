import { Router, Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import fs from 'fs';
import path from 'path';
import db from '../db/database';

const router = Router();

export const FOOD_PHOTO_DIR = path.join(process.env.DB_PATH ? path.dirname(process.env.DB_PATH) : './data', 'food_photos');
try { fs.mkdirSync(FOOD_PHOTO_DIR, { recursive: true }); } catch {}

// GET /api/food-logs?date=YYYY-MM-DD
router.get('/', (req: Request, res: Response) => {
  try {
    const date = String(req.query.date ?? '');
    const rows = /^\d{4}-\d{2}-\d{2}$/.test(date)
      ? db.prepare(`SELECT * FROM food_logs WHERE date(eaten_at) = ? ORDER BY eaten_at DESC`).all(date)
      : db.prepare(
          `SELECT * FROM food_logs WHERE eaten_at >= datetime('now','localtime','-14 days') ORDER BY eaten_at DESC`
        ).all();
    res.json({ success: true, data: rows });
  } catch {
    res.status(500).json({ success: false, message: '無法取得飲食記錄' });
  }
});

// POST /api/food-logs  { description, photo?, eaten_at? }
router.post('/', (req: Request, res: Response) => {
  try {
    const { description, photo, eaten_at } = req.body ?? {};
    if ((!description || !String(description).trim()) && !photo) {
      return res.status(400).json({ success: false, message: '請填吃了什麼' });
    }
    const id = uuidv4();
    if (eaten_at && /^\d{4}-\d{2}-\d{2}$/.test(String(eaten_at))) {
      db.prepare(`INSERT INTO food_logs (id, description, photo, eaten_at) VALUES (?, ?, ?, ?)`)
        .run(id, String(description ?? '').trim(), photo ?? null, `${eaten_at} 12:00:00`);
    } else {
      db.prepare(`INSERT INTO food_logs (id, description, photo) VALUES (?, ?, ?)`)
        .run(id, String(description ?? '').trim(), photo ?? null);
    }
    res.status(201).json({ success: true, data: db.prepare('SELECT * FROM food_logs WHERE id = ?').get(id) });
  } catch {
    res.status(500).json({ success: false, message: '記錄失敗' });
  }
});

// PUT /api/food-logs/:id  { description }
router.put('/:id', (req: Request, res: Response) => {
  try {
    const r = db.prepare(`UPDATE food_logs SET description = ? WHERE id = ?`)
      .run(String(req.body?.description ?? '').trim(), req.params.id);
    if (!r.changes) return res.status(404).json({ success: false, message: '找不到該筆' });
    res.json({ success: true, data: db.prepare('SELECT * FROM food_logs WHERE id = ?').get(req.params.id) });
  } catch {
    res.status(500).json({ success: false, message: '更新失敗' });
  }
});

// DELETE /api/food-logs/:id
router.delete('/:id', (req: Request, res: Response) => {
  try {
    const row = db.prepare('SELECT * FROM food_logs WHERE id = ?').get(req.params.id) as any;
    if (!row) return res.status(404).json({ success: false, message: '找不到該筆' });
    if (row.photo) {
      try { fs.unlinkSync(path.join(FOOD_PHOTO_DIR, row.photo)); } catch {}
    }
    db.prepare('DELETE FROM food_logs WHERE id = ?').run(req.params.id);
    res.json({ success: true });
  } catch {
    res.status(500).json({ success: false, message: '刪除失敗' });
  }
});

// GET /api/food-logs/photo/:id
router.get('/photo/:id', (req: Request, res: Response) => {
  try {
    const row = db.prepare('SELECT photo FROM food_logs WHERE id = ?').get(req.params.id) as any;
    if (!row?.photo) return res.status(404).send('no photo');
    const file = path.join(FOOD_PHOTO_DIR, row.photo);
    if (!fs.existsSync(file)) return res.status(404).send('file missing');
    res.sendFile(path.resolve(file));
  } catch {
    res.status(500).send('error');
  }
});

export default router;
