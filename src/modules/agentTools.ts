import db from '../db/database';

/**
 * 助理可用的「工具」定義與執行邏輯，由 claudeAgent 使用。
 */


export interface ToolDef {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, any>;
    required: string[];
  };
}

export const TOOLS: ToolDef[] = [
  {
    name: 'add_journal',
    description: '新增一篇成長日記',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '日記標題' },
        content: { type: 'string', description: '日記內容' },
        mood: { type: 'number', description: '心情 1-5，5最好' },
      },
      required: ['title', 'content'],
    },
  },
  {
    name: 'add_habit',
    description: '建立一個新習慣',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '習慣名稱' },
        description: { type: 'string', description: '習慣描述' },
        frequency: { type: 'string', enum: ['daily', 'weekly'], description: '頻率' },
        category: { type: 'string', enum: ['general', 'health', 'learning', 'mindfulness'], description: '分類' },
      },
      required: ['title'],
    },
  },
  {
    name: 'log_habit',
    description: '打卡完成某個習慣（需要提供習慣名稱關鍵字）',
    parameters: {
      type: 'object',
      properties: {
        keyword: { type: 'string', description: '習慣名稱關鍵字' },
        note: { type: 'string', description: '打卡備註（可選）' },
      },
      required: ['keyword'],
    },
  },
  {
    name: 'add_goal',
    description: '新增一個目標',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '目標標題' },
        description: { type: 'string', description: '目標描述' },
        horizon: { type: 'string', enum: ['10yr', '5yr', '1yr', '1mo', '1wk', 'mit'], description: '時間層級' },
        target_date: { type: 'string', description: '截止日期 YYYY-MM-DD（可選）' },
        category: { type: 'string', description: '分類（可選）' },
      },
      required: ['title', 'horizon'],
    },
  },
  {
    name: 'add_extra_achievement',
    description: '記錄一個額外成就並獲得 XP',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '完成了什麼事' },
        category: { type: 'string', enum: ['mind', 'body', 'skills', 'social', 'creativity', 'reflection', 'general'], description: '類別' },
        difficulty: { type: 'string', enum: ['1', '2', '3'], description: '難度：1=簡單20XP, 2=中等40XP, 3=困難70XP' },
        note: { type: 'string', description: '備註（可選）' },
      },
      required: ['title'],
    },
  },
  {
    name: 'add_project',
    description: '建立一個新專案並開始追蹤',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '專案名稱' },
        description: { type: 'string', description: '專案描述' },
        target_date: { type: 'string', description: '預計完成日 YYYY-MM-DD（可選）' },
      },
      required: ['name'],
    },
  },
  {
    name: 'add_project_log',
    description: '為某個專案新增進度日誌',
    parameters: {
      type: 'object',
      properties: {
        keyword: { type: 'string', description: '專案名稱關鍵字' },
        note: { type: 'string', description: '今天做了什麼' },
        progress: { type: 'number', description: '目前進度 0-100（可選）' },
      },
      required: ['keyword', 'note'],
    },
  },
  {
    name: 'add_debug_log',
    description: '新增一筆 debug 記錄（技術筆記）',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '問題標題' },
        content: { type: 'string', description: 'Markdown 格式的詳細記錄' },
        severity: { type: 'string', enum: ['info', 'warn', 'error'], description: '嚴重度' },
        tags: { type: 'string', description: '逗號分隔標籤（可選）' },
      },
      required: ['title', 'content'],
    },
  },
  {
    name: 'add_calendar_event',
    description: '在行事曆新增一個行程/約會/提醒。「下週三下午三點看牙醫」「12/25 聚餐」這種',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '行程名稱，簡短乾淨（例如「看牙醫」「跟客戶開會」）' },
        date: { type: 'string', description: '日期 YYYY-MM-DD（週期性行程給第一次的日期）' },
        time: { type: 'string', description: '時間 HH:MM（可選，沒給就當整天）' },
        end_date: { type: 'string', description: '結束日期 YYYY-MM-DD（多天行程才給）' },
        description: { type: 'string', description: '備註（可選）' },
        repeat_weekly: { type: 'boolean', description: '每週固定的行程給 true（會自動排未來 12 週）' },
      },
      required: ['title', 'date'],
    },
  },
  {
    name: 'list_schedule',
    description: '查詢近期行程、即將到期的目標與專案里程碑。「我這週有什麼事」「最近有什麼行程」',
    parameters: {
      type: 'object',
      properties: { days: { type: 'number', description: '往後幾天，預設 7' } },
      required: [],
    },
  },
  {
    name: 'add_expense',
    description: '記一筆花費（記帳）。使用者說「午餐 120」「星巴克花了 150」這種就用這個',
    parameters: {
      type: 'object',
      properties: {
        item: { type: 'string', description: '買了什麼／花在哪' },
        amount: { type: 'number', description: '金額（新台幣，正數）' },
        category: { type: 'string', enum: ['食', '行', '樂', '購物', '居住', '醫療', '其他'], description: '分類' },
        date: { type: 'string', description: '日期 YYYY-MM-DD（可選，預設今天）' },
      },
      required: ['item', 'amount'],
    },
  },
  {
    name: 'get_spending',
    description: '查花費：本週、本月、上月各花多少、有沒有超預算。使用者問「這週花多少」「這個月花了多少」就用這個',
    parameters: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'add_food_log',
    description: '記錄使用者吃了什麼（減肥用）。「剛吃了雞排飯」「午餐便當」這種',
    parameters: {
      type: 'object',
      properties: {
        description: { type: 'string', description: '吃了什麼' },
        date: { type: 'string', description: '日期 YYYY-MM-DD（可選，預設今天）' },
      },
      required: ['description'],
    },
  },
  {
    name: 'get_dashboard',
    description: '取得目前的成長數據摘要（XP、連勝、習慣、目標數量等）',
    parameters: { type: 'object', properties: {}, required: [] },
  },
];

export async function executeTool(name: string, args: any): Promise<string> {
  const { v4: uuidv4 } = await import('uuid');

  switch (name) {
    case 'add_journal': {
      const id = uuidv4();
      db.prepare(`INSERT INTO journal_entries (id, title, content, mood) VALUES (?, ?, ?, ?)`)
        .run(id, args.title, args.content, args.mood ?? 3);
      return `日記「${args.title}」已新增`;
    }
    case 'add_habit': {
      const id = uuidv4();
      db.prepare(`INSERT INTO habits (id, title, description, frequency, category) VALUES (?, ?, ?, ?, ?)`)
        .run(id, args.title, args.description ?? null, args.frequency ?? 'daily', args.category ?? 'general');
      return `習慣「${args.title}」已建立`;
    }
    case 'log_habit': {
      const habit = db.prepare(`SELECT * FROM habits WHERE title LIKE ? AND is_active = 1`)
        .get(`%${args.keyword}%`) as any;
      if (!habit) return `找不到包含「${args.keyword}」的習慣`;
      const id = uuidv4();
      db.prepare(`INSERT INTO habit_logs (id, habit_id, note) VALUES (?, ?, ?)`)
        .run(id, habit.id, args.note ?? null);
      db.prepare(`UPDATE habits SET streak = streak + 1, updated_at = datetime('now') WHERE id = ?`)
        .run(habit.id);
      return `習慣「${habit.title}」已打卡完成`;
    }
    case 'add_goal': {
      const id = uuidv4();
      const mitDate = args.horizon === 'mit' ? new Date().toLocaleDateString('sv') : null;
      db.prepare(`INSERT INTO goals (id, title, description, horizon, category, target_date, mit_date) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(id, args.title, args.description ?? null, args.horizon, args.category ?? 'general', args.target_date ?? null, mitDate);
      return `目標「${args.title}」（${args.horizon}）已新增`;
    }
    case 'add_extra_achievement': {
      const xpMap: Record<number, number> = { 1: 20, 2: 40, 3: 70 };
      const diff = parseInt(args.difficulty ?? '2', 10);
      const xp = xpMap[diff] ?? 40;
      const id = uuidv4();
      db.prepare(`INSERT INTO extra_logs (id, title, category, difficulty, xp_earned, note) VALUES (?, ?, ?, ?, ?, ?)`)
        .run(id, args.title, args.category ?? 'general', diff, xp, args.note ?? null);
      db.prepare(`UPDATE user_profile SET total_xp = total_xp + ? WHERE id = 1`).run(xp);
      return `額外成就「${args.title}」已記錄，獲得 ${xp} XP`;
    }
    case 'add_project': {
      const id = uuidv4();
      db.prepare(`INSERT INTO projects (id, name, description, target_date) VALUES (?, ?, ?, ?)`)
        .run(id, args.name, args.description ?? null, args.target_date ?? null);
      return `專案「${args.name}」已建立`;
    }
    case 'add_project_log': {
      const project = db.prepare(`SELECT * FROM projects WHERE name LIKE ?`).get(`%${args.keyword}%`) as any;
      if (!project) return `找不到包含「${args.keyword}」的專案`;
      const id = uuidv4();
      const snap = args.progress !== undefined ? args.progress : project.progress;
      db.prepare(`INSERT INTO project_logs (id, project_id, note, progress_snapshot) VALUES (?, ?, ?, ?)`)
        .run(id, project.id, args.note, snap);
      if (args.progress !== undefined) {
        db.prepare(`UPDATE projects SET progress = ?, updated_at = datetime('now','localtime') WHERE id = ?`)
          .run(args.progress, project.id);
      }
      return `專案「${project.name}」進度日誌已新增${args.progress !== undefined ? `，進度更新至 ${args.progress}%` : ''}`;
    }
    case 'add_debug_log': {
      const id = uuidv4();
      db.prepare(`INSERT INTO debug_logs (id, title, content, severity, tags) VALUES (?, ?, ?, ?, ?)`)
        .run(id, args.title, args.content, args.severity ?? 'info', args.tags ?? '');
      return `Debug Log「${args.title}」已記錄`;
    }
    case 'add_calendar_event': {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(args.date ?? '')) return `日期看不懂：${args.date}`;
      const time = /^\d{1,2}:\d{2}$/.test(args.time ?? '') ? args.time : null;
      const title = String(args.title ?? '行程').trim();
      const endDate = /^\d{4}-\d{2}-\d{2}$/.test(args.end_date ?? '') ? args.end_date : null;
      const stmt = db.prepare(
        `INSERT INTO calendar_events (id, title, description, date, time, end_date, all_day, category)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'general')`
      );
      const weekly = args.repeat_weekly === true || args.repeat_weekly === 'true';
      const weeks = weekly ? 12 : 1;
      for (let i = 0; i < weeks; i++) {
        const d = new Date(`${args.date}T00:00:00`);
        d.setDate(d.getDate() + i * 7);
        stmt.run(uuidv4(), title, args.description ?? null, d.toLocaleDateString('sv'), time, endDate, time ? 0 : 1);
      }
      return weekly
        ? `行事曆已加：每週${time ? ' ' + time : ''} ${title}（從 ${args.date} 起排 12 週）`
        : `行事曆已加：${args.date}${time ? ' ' + time : ''} ${title}`;
    }
    case 'list_schedule': {
      const { getUpcoming } = await import('./upcoming');
      const u = getUpcoming(Number(args.days) > 0 ? Number(args.days) : 7);
      return JSON.stringify({
        events: u.events.map((e: any) => ({ date: e.date, time: e.time, title: e.title })),
        goals: u.goals.map((g: any) => ({ due: g.target_date, title: g.title })),
        milestones: u.milestones.map((m: any) => ({ due: m.due_date, title: m.title, project: m.project_name })),
      });
    }
    case 'add_expense': {
      const { normalizeCategory } = await import('../routes/expenses');
      const amt = Number(args.amount);
      if (!Number.isFinite(amt) || amt <= 0) return `金額看不懂：${args.amount}`;
      const date = /^\d{4}-\d{2}-\d{2}$/.test(args.date ?? '') ? args.date : new Date().toLocaleDateString('sv');
      db.prepare(`INSERT INTO expenses (id, item, amount, category, spent_on) VALUES (?, ?, ?, ?, ?)`)
        .run(uuidv4(), String(args.item ?? '未命名').trim(), amt, normalizeCategory(args.category), date);
      return `記帳：${args.item} $${amt}`;
    }
    case 'add_food_log': {
      const desc = String(args.description ?? '').trim();
      if (!desc) return `沒說吃什麼`;
      if (/^\d{4}-\d{2}-\d{2}$/.test(args.date ?? '')) {
        db.prepare(`INSERT INTO food_logs (id, description, eaten_at) VALUES (?, ?, ?)`)
          .run(uuidv4(), desc, `${args.date} 12:00:00`);
      } else {
        db.prepare(`INSERT INTO food_logs (id, description) VALUES (?, ?)`).run(uuidv4(), desc);
      }
      return `吃的記好了：${desc}`;
    }
    case 'get_spending': {
      const wk = (db.prepare(
        `SELECT COALESCE(SUM(amount),0) s FROM expenses WHERE spent_on >= date('now','localtime','-' || ((strftime('%w','now','localtime')+6)%7) || ' days')`
      ).get() as any).s;
      const mo = (db.prepare(
        `SELECT COALESCE(SUM(amount),0) s FROM expenses WHERE strftime('%Y-%m',spent_on) = strftime('%Y-%m','now','localtime')`
      ).get() as any).s;
      const lm = (db.prepare(
        `SELECT COALESCE(SUM(amount),0) s FROM expenses WHERE strftime('%Y-%m',spent_on) = strftime('%Y-%m','now','localtime','-1 month')`
      ).get() as any).s;
      const bRow = db.prepare(`SELECT value FROM app_settings WHERE key='monthly_budget'`).get() as any;
      const budget = bRow ? parseFloat(bRow.value) : null;
      return JSON.stringify({ week: Math.round(wk), month: Math.round(mo), lastMonth: Math.round(lm), budget, overBudget: budget != null && mo > budget });
    }
    case 'get_dashboard': {
      const profile = db.prepare(`SELECT * FROM user_profile WHERE id = 1`).get() as any;
      const habitCount = (db.prepare(`SELECT COUNT(*) as c FROM habits WHERE is_active = 1`).get() as any).c;
      const goalCount = (db.prepare(`SELECT COUNT(*) as c FROM goals WHERE status = 'active'`).get() as any).c;
      const projectCount = (db.prepare(`SELECT COUNT(*) as c FROM projects WHERE status = 'active'`).get() as any).c;
      const today = new Date().toLocaleDateString('sv');
      const todayLogs = (db.prepare(`SELECT COUNT(*) as c FROM challenge_logs WHERE completed_at LIKE ?`).get(`${today}%`) as any).c;
      return JSON.stringify({
        totalXp: profile?.total_xp ?? 0,
        streak: profile?.current_streak ?? 0,
        activeHabits: habitCount,
        activeGoals: goalCount,
        activeProjects: projectCount,
        todayChallengeCompleted: todayLogs > 0,
      });
    }
    default:
      return `未知工具：${name}`;
  }
}

/** 給 prompt 用的精簡工具說明 */
export function toolsAsText(): string {
  return TOOLS.map(t => {
    const props = Object.entries(t.parameters.properties)
      .map(([k, v]: [string, any]) => {
        const req = t.parameters.required.includes(k) ? '' : '?';
        const en = v.enum ? `(${v.enum.join('|')})` : '';
        return `${k}${req}:${v.type}${en} ${v.description ?? ''}`.trim();
      })
      .join('；');
    return `- ${t.name}：${t.description}\n  參數：${props || '無'}`;
  }).join('\n');
}
