import db from '../db/database';
import { getTodayChallenge, getUserProfile } from '../routes/daily';
import { getUpcoming } from './upcoming';
import { runClaude } from './claudeCli';
import { SQL_TODAY } from '../utils/date';

/** 今天尚未打卡的啟用中習慣 */
function pendingHabits(): { title: string }[] {
  try {
    return db.prepare(
      `SELECT h.title FROM habits h
       WHERE h.is_active = 1
         AND NOT EXISTS (
           SELECT 1 FROM habit_logs hl
           WHERE hl.habit_id = h.id AND date(hl.completed_at) = ${SQL_TODAY}
         )
       ORDER BY h.title`
    ).all() as any[];
  } catch {
    return [];
  }
}

function activeProjects(): { name: string; progress: number }[] {
  try {
    return db.prepare(
      `SELECT name, progress FROM projects WHERE status = 'active' ORDER BY updated_at DESC LIMIT 5`
    ).all() as any[];
  } catch {
    return [];
  }
}

function fmtDate(iso: string): string {
  const [, m, d] = iso.split('-');
  return `${parseInt(m, 10)}/${parseInt(d, 10)}`;
}

interface BriefContext {
  challenge: any;
  streak: number;
  upcoming: ReturnType<typeof getUpcoming>;
  habits: { title: string }[];
  projects: { name: string; progress: number }[];
}

function collect(): BriefContext {
  const challenge = getTodayChallenge();
  const profile = getUserProfile() as any;
  return {
    challenge,
    streak: (profile?.current_streak as number) ?? 0,
    upcoming: getUpcoming(2),
    habits: pendingHabits(),
    projects: activeProjects(),
  };
}

/** 靜態區塊（不含 AI），AI 失敗時的 fallback */
function staticSection(ctx: BriefContext): string {
  const today = new Date();
  const wd = ['日', '一', '二', '三', '四', '五', '六'][today.getDay()];
  const lines: string[] = [];

  lines.push(
    `🌱 早安！今天是 ${today.getMonth() + 1}/${today.getDate()}（週${wd}）` +
      (ctx.streak > 0 ? ` · 連勝 🔥${ctx.streak}` : '')
  );

  lines.push('', '📌 今日挑戰', `「${ctx.challenge.title}」— ${ctx.challenge.description}`);

  const { events, goals, milestones } = ctx.upcoming;
  if (events.length || goals.length || milestones.length) {
    lines.push('', '📅 近期行程');
    for (const e of events) {
      lines.push(`• ${fmtDate(e.date)}${e.time ? ` ${e.time}` : ''} ${e.title}`);
    }
    for (const g of goals) {
      lines.push(`• ${fmtDate(g.target_date)} 目標截止：${g.title}`);
    }
    for (const m of milestones) {
      lines.push(`• ${fmtDate(m.due_date)} 里程碑（${m.project_name}）：${m.title}`);
    }
  }

  if (ctx.habits.length) {
    lines.push('', '⭕ 今天還沒打卡的習慣');
    for (const h of ctx.habits) lines.push(`• ${h.title}`);
  }

  const spend = spendingLine();
  if (spend) lines.push('', spend);

  return lines.join('\n');
}

/** 昨天花費 + 本月累計（有記帳才回） */
function spendingLine(): string | null {
  try {
    const y = (db.prepare(
      `SELECT COALESCE(SUM(amount),0) AS s FROM expenses WHERE spent_on = date('now','localtime','-1 day')`
    ).get() as any).s as number;
    const m = (db.prepare(
      `SELECT COALESCE(SUM(amount),0) AS s FROM expenses WHERE strftime('%Y-%m',spent_on) = strftime('%Y-%m','now','localtime')`
    ).get() as any).s as number;
    if (m === 0) return null;
    return `💰 昨天花了 $${Math.round(y)}｜本月累計 $${Math.round(m)}`;
  } catch {
    return null;
  }
}

async function aiSuggestions(ctx: BriefContext): Promise<string | null> {
  const { events, goals, milestones } = ctx.upcoming;
  const prompt = `你是這個人溫柔穩定的另一半，早上幫他看看今天。根據以下狀態，用繁體中文寫「今天可以做的 3 件事」。
每件一行，以「1. 」「2. 」「3. 」開頭，具體可行、帶上建議的時間或場景（早上/通勤/睡前），語氣像在關心他而不是下指令。不要標題、不要多餘說明。

今日挑戰：「${ctx.challenge.title}」— ${ctx.challenge.description}
連勝天數：${ctx.streak}
近 2 天行事曆：${events.map((e: any) => `${e.date} ${e.title}`).join('；') || '無'}
即將到期目標：${goals.map((g: any) => `${g.target_date} ${g.title}`).join('；') || '無'}
即將到期里程碑：${milestones.map((m: any) => `${m.due_date} ${m.title}`).join('；') || '無'}
今天未打卡習慣：${ctx.habits.map(h => h.title).join('、') || '無'}
進行中專案：${ctx.projects.map(p => `${p.name}(${p.progress}%)`).join('、') || '無'}`;

  try {
    const text = (await runClaude(prompt, { timeoutMs: 90000 })).trim();
    return text || null;
  } catch (err) {
    console.error('[dailyBrief] AI 生成失敗:', err);
    return null;
  }
}

/** 產生要推播到 LINE 的每日訊息 */
export async function generateDailyBrief(): Promise<string> {
  const ctx = collect();
  let msg = staticSection(ctx);

  const ai = await aiSuggestions(ctx);
  if (ai) {
    msg += `\n\n💭 今天可以做的 3 件事\n${ai}`;
  }

  msg += '\n\n今天有做什麼、吃了什麼、花了什麼，記得跟我說一聲 🙂';
  return msg;
}
