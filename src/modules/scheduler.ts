import cron from 'node-cron';
import db from '../db/database';
import { sendMorningEmail, sendEveningReminder, sendClaudeUsageAlert } from './emailService';
import { fetchClaudeOAuthUsage } from './claudeOAuthUsage';
import { isLineConfigured, broadcastToActive } from './lineService';
import { generateDailyBrief } from './dailyBrief';
import { pushToeicToday } from './toeicPlan';
import { syncIlearning } from './ilearning';
import { SQL_TODAY } from '../utils/date';

// 冷卻追蹤：避免在同一視窗內重複發警示（key: '5h' | '7d'，value: 上次發送時間 ms）
const ALERT_COOLDOWN_MS = 4 * 60 * 60 * 1000; // 4 小時
const lastAlertSent: Record<string, number> = {};

export function startScheduler(): void {
  // 每天早上 07:00 發送挑戰郵件
  cron.schedule('0 7 * * *', async () => {
    console.log('[scheduler] 觸發：早晨挑戰郵件');
    await sendMorningEmail();
  }, { timezone: 'Asia/Taipei' });

  // 每天 LINE_PUSH_HOUR（預設 07:00）推播每日任務到 LINE
  const pushHour = Math.min(Math.max(parseInt(process.env.LINE_PUSH_HOUR || '7', 10) || 7, 0), 23);
  cron.schedule(`0 ${pushHour} * * *`, async () => {
    if (!isLineConfigured()) return;
    try {
      console.log('[scheduler] 觸發：LINE 每日任務推播');
      const text = await generateDailyBrief();
      const count = await broadcastToActive(text);
      console.log(`[scheduler] LINE 每日推播已送出（${count} 位收件人）`);
    } catch (err) {
      console.error('[scheduler] LINE 每日推播失敗:', err);
    }
  }, { timezone: 'Asia/Taipei' });

  // i-learning 持續抓取：每天 08:10 / 12:10 / 18:10 / 21:40（純程式，不耗 AI token）
  cron.schedule('10 8,12,18 * * *', () => { syncIlearning().then(r => console.log('[scheduler] i-learning', r.message)); }, { timezone: 'Asia/Taipei' });
  cron.schedule('40 21 * * *', () => { syncIlearning().then(r => console.log('[scheduler] i-learning', r.message)); }, { timezone: 'Asia/Taipei' });

  // 多益計畫：07:05 推播今日進度＋完成按鈕；21:30 若未回報再提醒
  cron.schedule('5 7 * * *', async () => {
    if (!isLineConfigured()) return;
    try {
      const n = await pushToeicToday(false);
      console.log(`[scheduler] 多益每日推播（${n} 位收件人）`);
    } catch (err) {
      console.error('[scheduler] 多益推播失敗:', err);
    }
  }, { timezone: 'Asia/Taipei' });
  cron.schedule('30 21 * * *', async () => {
    if (!isLineConfigured()) return;
    try {
      await pushToeicToday(true);
    } catch (err) {
      console.error('[scheduler] 多益提醒失敗:', err);
    }
  }, { timezone: 'Asia/Taipei' });

  // 每天晚上 22:00，若未打卡則發連勝危機提醒
  cron.schedule('0 22 * * *', async () => {
    const todayLog = db.prepare(
      `SELECT id FROM challenge_logs WHERE date(completed_at) = ${SQL_TODAY}`
    ).get();
    if (!todayLog) {
      console.log('[scheduler] 觸發：晚間未打卡提醒');
      await sendEveningReminder();
      if (isLineConfigured()) {
        try {
          await broadcastToActive('⚠️ 今天的挑戰還沒打卡，連勝快斷了！回我「完成挑戰」或去 App 補打卡。');
        } catch (err) {
          console.error('[scheduler] LINE 晚間提醒失敗:', err);
        }
      }
    }
  }, { timezone: 'Asia/Taipei' });

  // 每天 21:00 檢查記帳預算，接近或超支就 LINE 提醒（一天一次）
  cron.schedule('0 21 * * *', async () => {
    if (!isLineConfigured()) return;
    try {
      const bRow = db.prepare(`SELECT value FROM app_settings WHERE key = 'monthly_budget'`).get() as any;
      const budget = bRow ? parseFloat(bRow.value) : NaN;
      if (!Number.isFinite(budget) || budget <= 0) return;

      const spent = (db.prepare(
        `SELECT COALESCE(SUM(amount),0) AS s FROM expenses WHERE strftime('%Y-%m',spent_on) = strftime('%Y-%m','now','localtime')`
      ).get() as any).s as number;

      const now = Date.now();
      if (spent > budget && (!lastAlertSent['budget'] || now - lastAlertSent['budget'] > ALERT_COOLDOWN_MS)) {
        await broadcastToActive(`💸 本月超支 $${Math.round(spent - budget)} 了（花了 $${Math.round(spent)}／預算 $${Math.round(budget)}）`);
        lastAlertSent['budget'] = now;
      } else if (spent >= budget * 0.8 && spent <= budget && (!lastAlertSent['budget80'] || now - lastAlertSent['budget80'] > ALERT_COOLDOWN_MS)) {
        await broadcastToActive(`⚠️ 本月已花 $${Math.round(spent)}／預算 $${Math.round(budget)}，剩 $${Math.round(budget - spent)}`);
        lastAlertSent['budget80'] = now;
      }
    } catch (err) {
      console.error('[scheduler] 預算檢查失敗:', err);
    }
  }, { timezone: 'Asia/Taipei' });

  // 每天固定時間（預設 21:00）提醒「明天的行程」，一天彙整成一則
  const dayBeforeHour = Math.min(Math.max(parseInt(process.env.CALENDAR_DAY_BEFORE_HOUR || '21', 10) || 21, 0), 23);
  cron.schedule(`0 ${dayBeforeHour} * * *`, async () => {
    if (!isLineConfigured()) return;
    try {
      const events = db.prepare(
        `SELECT * FROM calendar_events
         WHERE date = date('now','localtime','+1 day') AND reminded_before_at IS NULL
         ORDER BY time`
      ).all() as any[];
      if (events.length === 0) return;

      const lines = events.map((ev) => `・${ev.all_day ? '全天' : (ev.time || '')} ${ev.title}`.trim());
      const text = `📅 明天的行程提醒：\n${lines.join('\n')}`;
      await broadcastToActive(text);

      const markDone = db.prepare(`UPDATE calendar_events SET reminded_before_at = datetime('now','localtime') WHERE id = ?`);
      for (const ev of events) markDone.run(ev.id);
    } catch (err) {
      console.error('[scheduler] 行程前一天提醒失敗:', err);
    }
  }, { timezone: 'Asia/Taipei' });

  // 每分鐘檢查行事曆，行程快到時 LINE 提醒（預設提前 15 分鐘，一則只提醒一次）
  const reminderMinutes = Math.max(parseInt(process.env.CALENDAR_REMINDER_MINUTES || '15', 10) || 15, 1);
  cron.schedule('* * * * *', async () => {
    if (!isLineConfigured()) return;
    try {
      const events = db.prepare(
        `SELECT * FROM calendar_events
         WHERE date = date('now','localtime') AND all_day = 0 AND time IS NOT NULL AND reminded_at IS NULL`
      ).all() as any[];
      if (events.length === 0) return;

      const now = new Date();
      for (const ev of events) {
        const [h, m] = String(ev.time).split(':').map((n: string) => parseInt(n, 10));
        if (Number.isNaN(h) || Number.isNaN(m)) continue;
        const eventTime = new Date(now);
        eventTime.setHours(h, m, 0, 0);
        const diffMin = (eventTime.getTime() - now.getTime()) / 60000;
        if (diffMin <= reminderMinutes && diffMin >= -1) {
          const when = diffMin > 1 ? `約 ${Math.round(diffMin)} 分鐘後` : '現在';
          const text = `⏰ 行程提醒：「${ev.title}」${ev.time} 開始（${when}）${ev.description ? `\n${ev.description}` : ''}`;
          await broadcastToActive(text);
          db.prepare(`UPDATE calendar_events SET reminded_at = datetime('now','localtime') WHERE id = ?`).run(ev.id);
        }
      }
    } catch (err) {
      console.error('[scheduler] 行程提醒檢查失敗:', err);
    }
  }, { timezone: 'Asia/Taipei' });

  // 每 30 分鐘檢查 Claude 用量，超過 95% 發 email（4 小時冷卻）
  cron.schedule('*/30 * * * *', async () => {
    try {
      const usage = await fetchClaudeOAuthUsage();
      const u5 = usage.fiveHour.utilization;
      const u7 = usage.sevenDay.utilization;
      const now = Date.now();

      const need5h = u5 >= 95 && (!lastAlertSent['5h'] || now - lastAlertSent['5h'] > ALERT_COOLDOWN_MS);
      const need7d = u7 >= 95 && (!lastAlertSent['7d'] || now - lastAlertSent['7d'] > ALERT_COOLDOWN_MS);

      if (need5h || need7d) {
        console.log(`[scheduler] Claude 用量警示觸發：5h=${u5}% / 7d=${u7}%`);
        await sendClaudeUsageAlert(u5, u7);
        if (need5h) lastAlertSent['5h'] = now;
        if (need7d) lastAlertSent['7d'] = now;
      }
    } catch {
      // 憑證未設定或 token 過期時靜默忽略
    }
  });

  console.log(`⏰ 排程器已啟動 (07:00 早晨挑戰 / ${String(pushHour).padStart(2, '0')}:00 LINE 每日推播 / ${String(dayBeforeHour).padStart(2, '0')}:00 明日行程提醒 / 21:00 預算檢查 / 22:00 連勝危機警報 / 每 30 分鐘 Claude 用量檢查 / 每分鐘行事曆提醒（提前 ${reminderMinutes} 分鐘）)`);
}
