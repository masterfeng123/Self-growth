import { GoogleGenerativeAI } from '@google/generative-ai';
import { v4 as uuidv4 } from 'uuid';
import db from '../db/database';
import { getTodayChallenge, getUserProfile } from '../routes/daily';
import { getUpcoming } from './upcoming';
import { SQL_TODAY } from '../utils/date';

const MODEL = 'gemini-3.1-flash-lite';

function firstGeminiKey(): string | null {
  return (
    [
      process.env.GEMINI_API_KEY,
      process.env.GEMINI_KEY_1,
      process.env.GEMINI_KEY_2,
      process.env.GEMINI_KEY_3,
      process.env.GEMINI_KEY_4,
    ].find(Boolean) as string | undefined
  ) ?? null;
}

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

  return lines.join('\n');
}

async function aiSuggestions(ctx: BriefContext): Promise<string | null> {
  const key = firstGeminiKey();
  if (!key) return null;

  const { events, goals, milestones } = ctx.upcoming;
  const prompt = `你是個人成長教練。根據以下今日狀態，用繁體中文條列「今天建議完成的 3 件事」。
每件一行，以「1. 」「2. 」「3. 」開頭，要具體可執行、包含建議的時間或場景（如早上/通勤/睡前），不要客套話、不要標題、不要多餘說明。

今日挑戰：「${ctx.challenge.title}」— ${ctx.challenge.description}
連勝天數：${ctx.streak}
近 2 天行事曆：${events.map((e: any) => `${e.date} ${e.title}`).join('；') || '無'}
即將到期目標：${goals.map((g: any) => `${g.target_date} ${g.title}`).join('；') || '無'}
即將到期里程碑：${milestones.map((m: any) => `${m.due_date} ${m.title}`).join('；') || '無'}
今天未打卡習慣：${ctx.habits.map(h => h.title).join('、') || '無'}
進行中專案：${ctx.projects.map(p => `${p.name}(${p.progress}%)`).join('、') || '無'}`;

  try {
    const genAI = new GoogleGenerativeAI(key);
    const model = genAI.getGenerativeModel({
      model: MODEL,
      generationConfig: { temperature: 0.7, maxOutputTokens: 1024 },
    });
    const result = await model.generateContent(prompt);
    try {
      const usage = result.response.usageMetadata;
      if (usage) {
        db.prepare(
          `INSERT INTO api_usage_logs (id, service, tokens_in, tokens_out) VALUES (?, 'gemini', ?, ?)`
        ).run(uuidv4(), usage.promptTokenCount ?? 0, usage.candidatesTokenCount ?? 0);
      }
    } catch {}
    const text = result.response.text().trim();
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
    msg += `\n\n🤖 AI 建議今天做這 3 件事\n${ai}`;
  }

  msg += '\n\n回我一句話就能記錄進度，例如「打卡冥想」「完成今天的挑戰」「新增日記 今天很順利」';
  return msg;
}
