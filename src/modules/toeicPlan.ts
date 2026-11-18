import { v4 as uuidv4 } from 'uuid';
import db from '../db/database';
import { appToday } from '../utils/date';
import { getActiveRecipients, pushMessages } from './lineService';

const HABIT_TITLE = '多益學習';
export const TOEIC_DONE_PREFIX = 'toeic_done:';

interface ToeicDay {
  date: string;
  dayNo: number;
  newPart: string;
  review: string;
}

/** 取得某天的多益計畫（來自行事曆「多益 D…」事件） */
export function getToeicDay(date: string): ToeicDay | null {
  try {
    const row = db.prepare(
      `SELECT title, description FROM calendar_events WHERE date = ? AND title LIKE '多益 D%' LIMIT 1`
    ).get(date) as any;
    if (!row) return null;
    const dayNo = parseInt((row.title.match(/^多益 D(\d+)/) || [])[1], 10);
    const newPart = (String(row.description || '').match(/新進度：(.*)/) || [])[1] ?? '—';
    const review = (String(row.description || '').match(/複習：(.*)/) || [])[1] ?? '—';
    return { date, dayNo, newPart, review };
  } catch {
    return null;
  }
}

function ensureHabitId(): string {
  const row = db.prepare(`SELECT id FROM habits WHERE title = ? AND is_active = 1`).get(HABIT_TITLE) as any;
  if (row) return row.id;
  const id = uuidv4();
  db.prepare(`INSERT INTO habits (id, title, description, frequency, category) VALUES (?, ?, ?, 'daily', 'study')`)
    .run(id, HABIT_TITLE, '多益 130 天計畫每日完成回報（LINE 按鈕）');
  return id;
}

function isDone(habitId: string, date: string): boolean {
  return Boolean(db.prepare(`SELECT 1 FROM habit_logs WHERE habit_id = ? AND date(completed_at) = ?`).get(habitId, date));
}

function calcStreak(habitId: string): number {
  const dates = new Set(
    (db.prepare(`SELECT DISTINCT date(completed_at) AS d FROM habit_logs WHERE habit_id = ?`).all(habitId) as any[]).map(r => r.d)
  );
  let cursor = new Date(appToday() + 'T00:00:00');
  const fmt = (d: Date) => d.toLocaleDateString('sv');
  if (!dates.has(fmt(cursor))) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  while (dates.has(fmt(cursor))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

/** 標記某天完成（同一天重複按會回報已完成），回傳要回給使用者的文字 */
export function completeToeic(date: string): string {
  try {
    const day = getToeicDay(date);
    const habitId = ensureHabitId();
    const label = day ? `Day ${day.dayNo}` : date;
    if (isDone(habitId, date)) {
      return `${label} 已經記過完成囉 👍 連續 ${calcStreak(habitId)} 天。`;
    }
    db.prepare(`INSERT INTO habit_logs (id, habit_id, completed_at, note) VALUES (?, ?, ?, ?)`)
      .run(uuidv4(), habitId, `${date} 12:00:00`, day ? `多益 D${day.dayNo}` : null);
    const streak = calcStreak(habitId);
    db.prepare(`UPDATE habits SET streak = ?, updated_at = datetime('now') WHERE id = ?`).run(streak, habitId);
    return `✅ ${label} 完成！連續 ${streak} 天，辛苦了。`;
  } catch (err) {
    console.error('[toeic] 完成記錄失敗:', err);
    return '記錄時出了點問題，等一下再按一次好嗎？';
  }
}

export function isToeicDone(date: string): boolean {
  try {
    return isDone(ensureHabitId(), date);
  } catch {
    return false;
  }
}

function buildMessage(day: ToeicDay, reminder: boolean): object {
  const head = reminder ? `⏰ 多益 Day ${day.dayNo} 還沒回報` : `📘 多益 Day ${day.dayNo} / 130`;
  return {
    type: 'flex',
    altText: `${head}：新 ${day.newPart}｜複習 ${day.review}`,
    contents: {
      type: 'bubble',
      body: {
        type: 'box',
        layout: 'vertical',
        spacing: 'md',
        contents: [
          { type: 'text', text: head, weight: 'bold', size: 'lg', wrap: true },
          { type: 'text', text: `新進度：${day.newPart}`, wrap: true },
          { type: 'text', text: `複習：${day.review}`, wrap: true },
        ],
      },
      footer: {
        type: 'box',
        layout: 'vertical',
        contents: [{
          type: 'button',
          style: 'primary',
          action: { type: 'postback', label: '✅ 我完成了', data: `${TOEIC_DONE_PREFIX}${day.date}` },
        }],
      },
    },
  };
}

/** 推播今天的多益進度＋完成按鈕；reminder=true 時只在今天還沒完成才發 */
export async function pushToeicToday(reminder = false): Promise<number> {
  const date = appToday();
  const day = getToeicDay(date);
  if (!day) return 0;
  if (reminder && isToeicDone(date)) return 0;
  const msg = buildMessage(day, reminder);
  const recipients = getActiveRecipients();
  for (const r of recipients) await pushMessages(r.user_id, [msg]);
  return recipients.length;
}

/** 把已完成的多益事件標題加上 ✅（行事曆、近期行程顯示用） */
export function markToeicDone<T extends { title: string; date: string }>(events: T[]): T[] {
  try {
    if (!events.some(e => e.title.startsWith('多益 D'))) return events;
    const habit = db.prepare(`SELECT id FROM habits WHERE title = ? AND is_active = 1`).get(HABIT_TITLE) as any;
    if (!habit) return events;
    const done = new Set(
      (db.prepare(`SELECT DISTINCT date(completed_at) AS d FROM habit_logs WHERE habit_id = ?`).all(habit.id) as any[]).map(r => r.d)
    );
    return events.map(e =>
      e.title.startsWith('多益 D') && done.has(e.date) && !e.title.startsWith('✅')
        ? { ...e, title: `✅ ${e.title}` }
        : e
    );
  } catch {
    return events;
  }
}
