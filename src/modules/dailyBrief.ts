import db from '../db/database';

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
