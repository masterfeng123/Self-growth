import db from '../db/database';

function weekdayLabel(d: Date): string {
  return ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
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

/** 產生要推播到 LINE 的每日訊息：只列今天行事曆上的行程 */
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
  } else {
    parts.push('今天沒有排定的行程。');
  }

  return parts.join(' ');
}
