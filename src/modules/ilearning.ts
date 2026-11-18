/// <reference lib="dom" />
import path from 'path';
import puppeteer, { Browser, Page } from 'puppeteer-core';
import db from '../db/database';
import { broadcastToActive, isLineConfigured } from './lineService';

/**
 * 中原大學 i-learning（Moodle）持續抓取
 * - 純程式抓取（puppeteer-core + 專用 Chrome 設定檔），不經過 AI、不耗 token
 * - 登入狀態存在 data/ilearning-profile（先執行 `node scripts/ilearning-login.js` 登入一次）
 * - 新內容 / 截止提醒合併成一則 LINE 推播；第一次同步只建立基準，不洗版
 */

const BASE = 'https://ilearning.cycu.edu.tw';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PROFILE = path.join(__dirname, '..', '..', 'data', 'ilearning-profile');
const DEFAULT_COURSE = { id: '15816', name: '創意思解' };
const URGENT_RE = /分組|期中|期末|報告|繳交|截止|考試|公告|補交|延期/;
const IMPORTANT_FORUM_RE = /公告|期中|期末|課程討論區|分組|報告/;

db.exec(`
  CREATE TABLE IF NOT EXISTS ilearning_courses (
    course_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS ilearning_items (
    key TEXT PRIMARY KEY,
    course_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    url TEXT,
    due TEXT,
    status TEXT,
    submitted INTEGER NOT NULL DEFAULT 0,
    replies INTEGER,
    parent TEXT,
    first_seen TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );
  CREATE TABLE IF NOT EXISTS ilearning_notified (
    key TEXT PRIMARY KEY,
    at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );
  CREATE TABLE IF NOT EXISTS ilearning_sync_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    ok INTEGER NOT NULL,
    message TEXT
  );
`);
db.prepare(`INSERT OR IGNORE INTO ilearning_courses (course_id, name) VALUES (?, ?)`).run(DEFAULT_COURSE.id, DEFAULT_COURSE.name);

export interface SyncResult {
  ok: boolean;
  message: string;
  items?: number;
  alerts?: number;
}

let running = false;

/** "2026年 11月 16日(週一) 23:59" → "2026-11-16 23:59" */
function parseDue(text: string): string | null {
  const m = text.match(/(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日[^\d]*(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const p = (n: string) => n.padStart(2, '0');
  return `${m[1]}-${p(m[2])}-${p(m[3])} ${p(m[4])}:${m[5]}`;
}

function dueMs(due: string): number {
  return new Date(due.replace(' ', 'T') + ':00').getTime();
}

async function gotoLoggedIn(page: Page, url: string): Promise<void> {
  await page.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });
  if (page.url().includes('/login/')) {
    const link = await page.$('a[href*="auth/oauth2/login.php"]');
    if (link) {
      await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 60000 }).catch(() => {}), link.click()]);
    }
    await page.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });
    if (page.url().includes('/login/')) throw new Error('LOGIN_EXPIRED');
  }
}

async function mainText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const el = document.querySelector('#region-main, [role=main], main') as HTMLElement | null;
    return (el?.innerText || document.body.innerText) as string;
  });
}

interface ScrapedItem {
  key: string;
  kind: 'assign' | 'quiz' | 'forum' | 'thread';
  title: string;
  url: string;
  due: string | null;
  status: string | null;
  submitted: boolean;
  replies: number | null;
  parent: string | null;
}

async function scrapeCourse(page: Page, courseId: string): Promise<ScrapedItem[]> {
  const out: ScrapedItem[] = [];
  await gotoLoggedIn(page, `${BASE}/course/view.php?id=${courseId}`);
  const acts = await page.evaluate(() =>
    Array.from(document.querySelectorAll('li.activity')).map(li => {
      const a = li.querySelector('a.aalink, .activityname a') as HTMLAnchorElement | null;
      return {
        type: ((li.className.match(/modtype_(\w+)/) || [])[1] || '') as string,
        name: (a?.innerText || '').replace(/\s+/g, ' ').replace(/ (作業|討論區|測驗卷)$/, '').trim(),
        href: a?.href || '',
        id: (a?.href.match(/id=(\d+)/) || [])[1] || '',
      };
    })
  );

  for (const a of acts) {
    if (!a.id || !['assign', 'quiz', 'forum'].includes(a.type)) continue;
    const key = `${courseId}:${a.type}:${a.id}`;
    try {
      await gotoLoggedIn(page, a.href);
      const t = await mainText(page);
      if (a.type === 'forum') {
        out.push({ key, kind: 'forum', title: a.name, url: a.href, due: null, status: null, submitted: false, replies: null, parent: null });
        const threads = await page.evaluate(() => {
          const seen = new Set<string>();
          const rows: { d: string; title: string; author: string; replies: number | null; href: string }[] = [];
          document.querySelectorAll('a[href*="discuss.php?d="]').forEach(node => {
            const a = node as HTMLAnchorElement;
            const d = (a.href.match(/[?&]d=(\d+)/) || [])[1];
            const title = a.innerText.replace(/\s+/g, ' ').trim();
            if (!d || seen.has(d) || !title) return;
            seen.add(d);
            const tr = a.closest('tr');
            const author = (tr?.querySelector('a[href*="user/view.php"]') as HTMLElement | null)?.innerText.replace(/\s+/g, ' ').trim() || '';
            let replies: number | null = null;
            tr?.querySelectorAll('td').forEach(td => {
              const s = (td as HTMLElement).innerText.trim();
              if (replies === null && /^\d+$/.test(s)) replies = parseInt(s, 10);
            });
            rows.push({ d, title, author, replies, href: a.href });
          });
          return rows;
        });
        for (const th of threads) {
          out.push({
            key: `${courseId}:thread:${th.d}`, kind: 'thread',
            title: th.title, url: th.href, due: null, status: th.author, submitted: false,
            replies: th.replies, parent: key,
          });
        }
      } else {
        const g = (re: RegExp) => ((t.match(re) || [])[1] || '').trim();
        const due = parseDue(g(/(?:到期|關閉|結束)[：:]\s*([^\n]+)/));
        const status = g(/繳交狀態\t([^\n]+)/) || g(/狀態\t([^\n]+)/) || null;
        const left = g(/剩餘時間\t([^\n]+)/);
        const submitted = /已繳交|已經完成|已完成|已提交/.test(status || '') || /已繳交|已經完成/.test(t.slice(0, 300));
        out.push({
          key, kind: a.type as 'assign' | 'quiz', title: a.name, url: a.href, due,
          status: [status, left].filter(Boolean).join('｜') || null, submitted, replies: null, parent: null,
        });
      }
    } catch (err: any) {
      if (err?.message === 'LOGIN_EXPIRED') throw err;
      console.error(`[ilearning] ${a.type} ${a.id} 抓取失敗:`, err?.message);
    }
  }
  return out;
}

function alreadyNotified(key: string): boolean {
  return Boolean(db.prepare(`SELECT 1 FROM ilearning_notified WHERE key = ?`).get(key));
}
function markNotified(key: string): void {
  db.prepare(`INSERT OR IGNORE INTO ilearning_notified (key) VALUES (?)`).run(key);
}

function fmtDue(due: string): string {
  return due.slice(5, 16).replace('-', '/');
}

/** 作業截止寫進行事曆（未繳交且尚未截止的才建立；已繳交就移除） */
function syncCalendar(item: ScrapedItem, courseName: string): void {
  if (item.kind !== 'assign' || !item.due) return;
  const id = 'il-' + item.key.replace(/[^\w-]/g, '_');
  const [date, time] = item.due.split(' ');
  if (item.submitted) {
    db.prepare(`DELETE FROM calendar_events WHERE id = ?`).run(id);
    return;
  }
  db.prepare(
    `INSERT OR REPLACE INTO calendar_events (id,title,description,date,time,all_day,category,color)
     VALUES (?,?,?,?,?,0,'study','#d9822b')`
  ).run(id, `📚 ${courseName}截止：${item.title.slice(0, 40)}`, `i-learning 作業截止 ${item.due}\n${item.url}`, date, time);
}

async function pushAlerts(lines: string[]): Promise<void> {
  if (!lines.length || !isLineConfigured()) return;
  const text = `📚 i-learning 提醒\n\n${lines.join('\n\n')}`;
  await broadcastToActive(text);
}

export async function syncIlearning(): Promise<SyncResult> {
  if (running) return { ok: false, message: '同步進行中，請稍後' };
  running = true;
  let browser: Browser | null = null;
  try {
    const courses = db.prepare(`SELECT course_id, name FROM ilearning_courses WHERE active = 1`).all() as any[];
    const isFirstRun = (db.prepare(`SELECT COUNT(*) AS c FROM ilearning_items`).get() as any).c === 0;
    browser = await puppeteer.launch({
      executablePath: CHROME, headless: true, userDataDir: PROFILE, args: ['--no-first-run', '--no-default-browser-check'],
    });
    const page = await browser.newPage();
    const lines: string[] = [];
    let total = 0;

    for (const c of courses) {
      const items = await scrapeCourse(page, c.course_id);
      total += items.length;
      const forumTitle = new Map(items.filter(i => i.kind === 'forum').map(i => [i.key, i.title]));

      for (const it of items) {
        const old = db.prepare(`SELECT * FROM ilearning_items WHERE key = ?`).get(it.key) as any;
        const urgent = URGENT_RE.test(it.title);
        const tag = urgent ? '🚨 ' : '';

        if (!isFirstRun) {
          if (!old && (it.kind === 'assign' || it.kind === 'quiz')) {
            lines.push(`${tag}🆕 新${it.kind === 'assign' ? '作業' : '測驗'}：${it.title}${it.due ? `\n截止 ${fmtDue(it.due)}` : ''}\n${it.url}`);
          } else if (old && it.due && old.due !== it.due && (it.kind === 'assign' || it.kind === 'quiz')) {
            lines.push(`${tag}🕒 截止時間變更：${it.title}\n${old.due ? fmtDue(old.due) : '無'} → ${fmtDue(it.due)}\n${it.url}`);
          }
          if (it.kind === 'thread') {
            const parentName = forumTitle.get(it.parent || '') || '';
            const important = IMPORTANT_FORUM_RE.test(parentName) || URGENT_RE.test(it.title);
            if (important && !old) {
              lines.push(`${tag}💬 ${parentName.slice(0, 20)} 新貼文：${it.title.slice(0, 50)}${it.status ? `（${it.status}）` : ''}\n${it.url}`);
            } else if (important && old && (it.replies ?? 0) > (old.replies ?? 0)) {
              lines.push(`${tag}💬 新回應（${old.replies ?? 0}→${it.replies}）：${it.title.slice(0, 50)}\n${it.url}`);
            }
          }
        }

        db.prepare(
          `INSERT INTO ilearning_items (key,course_id,kind,title,url,due,status,submitted,replies,parent)
           VALUES (?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(key) DO UPDATE SET title=excluded.title,url=excluded.url,due=excluded.due,status=excluded.status,
             submitted=excluded.submitted,replies=excluded.replies,updated_at=datetime('now','localtime')`
        ).run(it.key, c.course_id, it.kind, it.title, it.url, it.due, it.status, it.submitted ? 1 : 0, it.replies, it.parent);
        syncCalendar(it, c.name);

        // 作業截止提醒（未繳交）：逾期通知一次、24 小時內提醒一次
        if (it.kind === 'assign' && it.due && !it.submitted) {
          const hours = (dueMs(it.due) - Date.now()) / 3600000;
          if (hours < 0 && !alreadyNotified(`${it.key}:overdue:${it.due}`)) {
            markNotified(`${it.key}:overdue:${it.due}`);
            lines.push(`⚠️ 已逾期尚未繳交：${it.title}\n截止 ${fmtDue(it.due)}（${it.status || ''}）\n${it.url}`);
          } else if (hours >= 0 && hours <= 24 && !alreadyNotified(`${it.key}:due24:${it.due}`)) {
            markNotified(`${it.key}:due24:${it.due}`);
            lines.push(`⏰ 24 小時內截止：${it.title}\n截止 ${fmtDue(it.due)}\n${it.url}`);
          }
        }
      }
    }

    await pushAlerts(lines);
    const message = `同步完成：${total} 項內容，${lines.length} 則提醒${isFirstRun ? '（首次同步，已建立基準）' : ''}`;
    db.prepare(`INSERT INTO ilearning_sync_log (ok, message) VALUES (1, ?)`).run(message);
    return { ok: true, message, items: total, alerts: lines.length };
  } catch (err: any) {
    const expired = err?.message === 'LOGIN_EXPIRED';
    const message = expired ? '登入已失效，請執行 node scripts/ilearning-login.js 重新登入' : `同步失敗：${err?.message ?? err}`;
    console.error('[ilearning]', message);
    db.prepare(`INSERT INTO ilearning_sync_log (ok, message) VALUES (0, ?)`).run(message);
    // 登入失效一天只通知一次，避免洗版
    const day = new Date().toLocaleDateString('sv');
    if (expired && !alreadyNotified(`login-expired:${day}`)) {
      markNotified(`login-expired:${day}`);
      await pushAlerts([`🔒 ${message}`]).catch(() => {});
    }
    return { ok: false, message };
  } finally {
    running = false;
    if (browser) await browser.close().catch(() => {});
  }
}

export function addCourse(courseId: string, name: string): void {
  db.prepare(`INSERT INTO ilearning_courses (course_id, name, active) VALUES (?, ?, 1)
              ON CONFLICT(course_id) DO UPDATE SET name = excluded.name, active = 1`).run(courseId, name);
}

export function listItems(): any[] {
  return db.prepare(
    `SELECT kind, title, url, due, status, submitted, replies FROM ilearning_items
     WHERE kind IN ('assign','quiz') ORDER BY (due IS NULL), due`
  ).all();
}

export function lastSync(): any {
  return db.prepare(`SELECT at, ok, message FROM ilearning_sync_log ORDER BY id DESC LIMIT 1`).get() || null;
}
