import db from '../db/database';

export interface UpcomingData {
  events: any[];
  goals: any[];
  milestones: any[];
}

/**
 * 取得未來 N 天內的行事曆事件、目標截止、專案里程碑
 * 供 /api/calendar/upcoming 與 LINE 每日推播共用
 */
export function getUpcoming(days = 7): UpcomingData {
  const d = Math.min(Math.max(parseInt(String(days), 10) || 7, 1), 30);

  const events = db.prepare(
    `SELECT * FROM calendar_events
     WHERE date >= date('now','localtime')
       AND date <= date('now','localtime','+${d} days')
     ORDER BY date, time`
  ).all();

  const goals = db.prepare(
    `SELECT id, title, target_date, horizon FROM goals
     WHERE status != 'completed' AND target_date IS NOT NULL
       AND target_date >= date('now','localtime')
       AND target_date <= date('now','localtime','+${d} days')
     ORDER BY target_date`
  ).all();

  const milestones = db.prepare(
    `SELECT pm.id, pm.title, pm.due_date, p.name as project_name
     FROM project_milestones pm
     JOIN projects p ON p.id = pm.project_id
     WHERE pm.done = 0 AND pm.due_date IS NOT NULL
       AND pm.due_date >= date('now','localtime')
       AND pm.due_date <= date('now','localtime','+${d} days')
     ORDER BY pm.due_date`
  ).all();

  return { events, goals, milestones };
}
