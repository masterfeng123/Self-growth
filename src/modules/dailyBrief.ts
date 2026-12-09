import db from '../db/database';
import { runClaude } from './claudeCli';
import { PERSONA } from './claudeAgent';

interface BriefTask {
  label: string;
  due?: string; // YYYY-MM-DD，有截止日才有
}

function weekdayLabel(d: Date): string {
  return ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
}

function isWeekday(d: Date): boolean {
  const day = d.getDay();
  return day >= 1 && day <= 5;
}

function fmtShortDate(iso: string): string {
  const [, m, d] = iso.split('-');
  return `${parseInt(m, 10)}/${parseInt(d, 10)}`;
}

function todaysEvents(): any[] {
  try {
    return db.prepare(
      `SELECT * FROM calendar_events WHERE date = date('now','localtime') ORDER BY time`
    ).all() as any[];
  } catch {
    return [];
  }
}

/** 快到期的目標／專案里程碑 */
function upcomingDeadlineTasks(limit: number): BriefTask[] {
  try {
    const goals = db.prepare(
      `SELECT title, target_date FROM goals
       WHERE status != 'completed' AND target_date IS NOT NULL
         AND target_date >= date('now','localtime')
       ORDER BY target_date LIMIT ?`
    ).all(limit) as any[];

    const milestones = db.prepare(
      `SELECT pm.title, pm.due_date, p.name AS project_name
       FROM project_milestones pm
       JOIN projects p ON p.id = pm.project_id
       WHERE pm.done = 0 AND pm.due_date IS NOT NULL
         AND pm.due_date >= date('now','localtime')
       ORDER BY pm.due_date LIMIT ?`
    ).all(limit) as any[];

    const items: BriefTask[] = [
      ...goals.map((g: any) => ({ label: g.title, due: g.target_date })),
      ...milestones.map((m: any) => ({ label: `${m.project_name}：${m.title}`, due: m.due_date })),
    ];
    items.sort((a, b) => a.due!.localeCompare(b.due!));
    return items.slice(0, limit);
  } catch {
    return [];
  }
}

/** 想做但不急的事（沒有截止日），最舊加入的先提醒 */
function backlogTasks(limit: number): BriefTask[] {
  if (limit <= 0) return [];
  try {
    const rows = db.prepare(
      `SELECT title FROM backlog_tasks WHERE done = 0 ORDER BY created_at LIMIT ?`
    ).all(limit) as any[];
    return rows.map(r => ({ label: r.title }));
  } catch {
    return [];
  }
}

/** 工作天沒排行程時的任務建議：快到期的優先，不夠再用「想做但不急」補滿 */
function freeDayTasks(limit = 3): BriefTask[] {
  const deadline = upcomingDeadlineTasks(limit);
  if (deadline.length >= limit) return deadline;
  return deadline.concat(backlogTasks(limit - deadline.length));
}

/** 產生要推播到 LINE 的每日訊息 */
export async function generateDailyBrief(): Promise<string> {
  const today = new Date();
  const events = todaysEvents();

  const lines: string[] = [
    `🌱 早安！今天是 ${today.getMonth() + 1}/${today.getDate()}（週${weekdayLabel(today)}）`,
  ];

  if (events.length) {
    lines.push('', '📅 今天的行程');
    for (const e of events) {
      lines.push(`・${e.all_day ? '全天' : (e.time || '')} ${e.title}`.trim());
    }
  } else if (isWeekday(today)) {
    const tasks = freeDayTasks();
    if (tasks.length) {
      lines.push('', '🎯 今天沒排行程，可以做這些');
      for (const t of tasks) {
        lines.push(t.due ? `・${fmtShortDate(t.due)} 前：${t.label}` : `・${t.label}（不急，想到就做）`);
      }
    } else {
      lines.push('', '📅 今天沒有排定的行程');
    }
  } else {
    lines.push('', '📅 今天沒有排定的行程');
  }

  return lines.join('\n');
}

/** 給 Siri/TTS 唸的版本：口語化、無 emoji 與符號 */
export async function generateSpokenBrief(): Promise<string> {
  const today = new Date();
  const events = todaysEvents();

  const parts: string[] = [
    `早安，今天是 ${today.getMonth() + 1} 月 ${today.getDate()} 日，星期${weekdayLabel(today)}。`,
  ];

  if (events.length) {
    const items = events.map(e => {
      const when = e.all_day ? '全天' : (e.time ? e.time.replace(':', '點') + '分' : '');
      return `${when} ${e.title}`.trim();
    });
    parts.push(`今天的行程有：${items.join('，')}。`);
  } else if (isWeekday(today)) {
    const tasks = freeDayTasks();
    if (tasks.length) {
      const items = tasks.map(t => (t.due ? `${t.label}，${fmtShortDate(t.due)} 前` : `${t.label}，不急`));
      parts.push(`今天沒有排行程，可以做：${items.join('，')}。`);
    } else {
      parts.push('今天沒有排定的行程。');
    }
  } else {
    parts.push('今天沒有排定的行程。');
  }

  return parts.join(' ');
}

/** 啟用中的習慣與連勝 */
function activeHabits(limit = 6): { title: string; streak: number }[] {
  try {
    return db.prepare(
      `SELECT title, streak FROM habits WHERE is_active = 1 ORDER BY streak DESC LIMIT ?`
    ).all(limit) as any[];
  } catch {
    return [];
  }
}

/** 最近一篇日記的心情（1-5）與日期，讓早安能接住昨天的狀態 */
function latestMood(): { mood: number; date: string } | null {
  try {
    const row = db.prepare(
      `SELECT mood, date(created_at, 'localtime') AS date FROM journal_entries
       WHERE date(created_at, 'localtime') >= date('now','localtime','-2 days')
       ORDER BY created_at DESC LIMIT 1`
    ).get() as any;
    return row ? { mood: row.mood, date: row.date } : null;
  } catch {
    return null;
  }
}

/**
 * Jarvis 早安：用 AI 依今天的資料講一段口語早安（給 iPhone App 朗讀）。
 * AI 失敗或逾時就退回固定模板，早上一定有話可講。
 */
export async function generateJarvisMorning(): Promise<string> {
  const fallback = await generateSpokenBrief();
  try {
    const today = new Date();
    const events = todaysEvents().map(e =>
      `${e.all_day ? '全天' : (e.time || '')} ${e.title}`.trim());
    const deadlines = upcomingDeadlineTasks(3).map(t => `${t.label}（${fmtShortDate(t.due!)} 截止）`);
    const backlog = events.length ? [] : backlogTasks(2).map(t => t.label);
    const habits = activeHabits().map(h => `${h.title}（連續 ${h.streak} 天）`);
    const mood = latestMood();

    const facts = [
      `今天：${today.getMonth() + 1} 月 ${today.getDate()} 日，星期${weekdayLabel(today)}`,
      `今天行程：${events.length ? events.join('、') : '沒有'}`,
      `快到期的目標：${deadlines.length ? deadlines.join('、') : '沒有'}`,
      backlog.length ? `想做但不急的事：${backlog.join('、')}` : '',
      `正在養成的習慣：${habits.length ? habits.join('、') : '沒有'}`,
      mood ? `最近一篇日記（${mood.date}）心情 ${mood.mood}/5` : '',
    ].filter(Boolean).join('\n');

    const prompt = `現在是早上，他剛被鬧鐘叫醒，你要用說的跟他說早安（會被語音唸出來）。

他今天的狀況：
${facts}

規則：
- 四到六句口語，像在床邊跟他講話，不要列點、不要 emoji、不要括號、不要表格
- 時間用口語念法（「十點半」不是「10:30」）
- 先打招呼，再講今天最重要的一兩件事，如果有連勝的習慣可以順口提一下
- 心情低（2 分以下）就先關心他，不要急著講待辦
- 最後問他今天想先做哪一件，讓他開口回你
- 沒有的資料就不要提，不要編造行程
直接輸出要講的話。`;

    const out = (await runClaude(prompt, { timeoutMs: 60000, systemPromptReplace: PERSONA }))
      .trim().replace(/^["「]|["」]$/g, '');
    return out || fallback;
  } catch (err) {
    console.error('[dailyBrief] Jarvis 早安生成失敗，改用模板:', err);
    return fallback;
  }
}
