import { Router, Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import db from '../db/database';

const router = Router();

// 分類：英文 key ↔ 中文標籤
export const EXPENSE_CATEGORIES: Record<string, string> = {
  food: '食',
  transport: '行',
  fun: '樂',
  shopping: '購物',
  home: '居住',
  health: '醫療',
  other: '其他',
};

/** 把使用者/AI 給的分類正規化成英文 key */
export function normalizeCategory(input?: string): string {
  if (!input) return 'other';
  const s = String(input).trim().toLowerCase();
  if (EXPENSE_CATEGORIES[s]) return s;
  for (const [key, label] of Object.entries(EXPENSE_CATEGORIES)) {
    if (input.includes(label)) return key;
  }
  const alias: Record<string, string> = {
    餐: 'food', 吃: 'food', 飲食: 'food', 交通: 'transport', 車: 'transport',
    娛樂: 'fun', 玩: 'fun', 買: 'shopping', 房租: 'home', 水電: 'home',
    醫: 'health', 藥: 'health',
  };
  for (const [k, v] of Object.entries(alias)) if (input.includes(k)) return v;
  return 'other';
}

// 本週起日（週一）／本月表達式
const WEEK_START = `date('now','localtime','-' || ((strftime('%w','now','localtime')+6)%7) || ' days')`;
const THIS_MONTH = `strftime('%Y-%m','now','localtime')`;

function getBudget(): number | null {
  const row = db.prepare(`SELECT value FROM app_settings WHERE key = 'monthly_budget'`).get() as any;
  const n = row ? parseFloat(row.value) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

// GET /api/expenses?month=YYYY-MM
router.get('/', (req: Request, res: Response) => {
  try {
    const month = /^\d{4}-\d{2}$/.test(String(req.query.month))
      ? String(req.query.month)
      : new Date().toLocaleDateString('sv').slice(0, 7);
    const rows = db.prepare(
      `SELECT * FROM expenses WHERE substr(spent_on,1,7) = ? ORDER BY spent_on DESC, created_at DESC`
    ).all(month);
    res.json({ success: true, data: rows, month });
  } catch {
    res.status(500).json({ success: false, message: '無法取得記帳清單' });
  }
});

// GET /api/expenses/summary
router.get('/summary', (_req: Request, res: Response) => {
  try {
    const week = (db.prepare(
      `SELECT COALESCE(SUM(amount),0) AS s FROM expenses WHERE spent_on >= ${WEEK_START}`
    ).get() as any).s as number;

    const month = (db.prepare(
      `SELECT COALESCE(SUM(amount),0) AS s FROM expenses WHERE strftime('%Y-%m',spent_on) = ${THIS_MONTH}`
    ).get() as any).s as number;

    const lastMonth = (db.prepare(
      `SELECT COALESCE(SUM(amount),0) AS s FROM expenses
       WHERE strftime('%Y-%m',spent_on) = strftime('%Y-%m','now','localtime','-1 month')`
    ).get() as any).s as number;

    const byCategory = db.prepare(
      `SELECT category, SUM(amount) AS total FROM expenses
       WHERE strftime('%Y-%m',spent_on) = ${THIS_MONTH}
       GROUP BY category ORDER BY total DESC`
    ).all() as any[];

    const budget = getBudget();
    res.json({
      success: true,
      data: {
        week, month, lastMonth,
        budget,
        remaining: budget !== null ? budget - month : null,
        overBudget: budget !== null && month > budget,
        byCategory: byCategory.map(r => ({ ...r, label: EXPENSE_CATEGORIES[r.category] ?? r.category })),
      },
    });
  } catch {
    res.status(500).json({ success: false, message: '無法取得記帳摘要' });
  }
});

// POST /api/expenses
router.post('/', (req: Request, res: Response) => {
  try {
    const { item, amount, category, spent_on } = req.body ?? {};
    const amt = Number(amount);
    if (!item || !String(item).trim() || !Number.isFinite(amt) || amt <= 0) {
      return res.status(400).json({ success: false, message: '品項與正確金額為必填' });
    }
    const id = uuidv4();
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(spent_on))
      ? String(spent_on)
      : new Date().toLocaleDateString('sv');
    db.prepare(
      `INSERT INTO expenses (id, item, amount, category, spent_on) VALUES (?, ?, ?, ?, ?)`
    ).run(id, String(item).trim(), amt, normalizeCategory(category), date);
    res.status(201).json({ success: true, data: db.prepare('SELECT * FROM expenses WHERE id = ?').get(id) });
  } catch {
    res.status(500).json({ success: false, message: '記帳失敗' });
  }
});

// DELETE /api/expenses/:id
router.delete('/:id', (req: Request, res: Response) => {
  try {
    const r = db.prepare('DELETE FROM expenses WHERE id = ?').run(req.params.id);
    if (!r.changes) return res.status(404).json({ success: false, message: '找不到該筆' });
    res.json({ success: true });
  } catch {
    res.status(500).json({ success: false, message: '刪除失敗' });
  }
});

// PUT /api/expenses/budget  { amount }
router.put('/budget', (req: Request, res: Response) => {
  try {
    const amt = Number(req.body?.amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      db.prepare(`DELETE FROM app_settings WHERE key = 'monthly_budget'`).run();
      return res.json({ success: true, data: { budget: null } });
    }
    db.prepare(
      `INSERT INTO app_settings (key, value) VALUES ('monthly_budget', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    ).run(String(amt));
    res.json({ success: true, data: { budget: amt } });
  } catch {
    res.status(500).json({ success: false, message: '設定預算失敗' });
  }
});

export default router;
