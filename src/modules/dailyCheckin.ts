import db from '../db/database';
import { SQL_TODAY } from '../utils/date';
import { getTodayChallenge } from '../routes/daily';
import { getActiveRecipients, pushMessages } from './lineService';

export const DAILY_CHECKIN_DATA = 'daily_checkin';

export function isCheckedInToday(): boolean {
  try {
    return Boolean(db.prepare(`SELECT 1 FROM challenge_logs WHERE date(completed_at) = ${SQL_TODAY}`).get());
  } catch {
    return false;
  }
}

/** 執行一般打卡（沿用 /api/daily/checkin 的 XP、連勝、成就邏輯），回傳要回給使用者的文字 */
export async function checkinFromLine(): Promise<string> {
  try {
    const res = await fetch(`http://localhost:${process.env.PORT || 3000}/api/daily/checkin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mood: 3 }),
    });
    const json: any = await res.json();
    if (res.status === 409) return '今天已經打過卡囉 👍';
    if (!json.success) return json.message || '打卡失敗，等一下再試一次好嗎？';
    const d = json.data;
    let text = `✅ 打卡完成！+${d.xpEarned} XP，連續 ${d.newStreak} 天`;
    if (d.leveledUp) text += `\n🎉 升級了！Lv.${d.levelInfo.level}`;
    if (d.newAchievements?.length) text += `\n🏅 新成就：${d.newAchievements.map((a: any) => a.name).join('、')}`;
    return text;
  } catch (err) {
    console.error('[checkin] LINE 打卡失敗:', err);
    return '打卡時出了點問題，等一下再按一次好嗎？';
  }
}

function buildCard(reminder: boolean, done: boolean): object {
  const ch = getTodayChallenge();
  const head = reminder ? '⏰ 今天還沒打卡' : '📌 今日打卡';
  const footer = done
    ? [{ type: 'text', text: '今天已經打過卡了 ✅', align: 'center', color: '#888888' }]
    : [{ type: 'button', style: 'primary', color: '#2e9e6b', action: { type: 'postback', label: '✅ 打卡', data: DAILY_CHECKIN_DATA } }];
  return {
    type: 'flex',
    altText: `${head}：${ch.title}`,
    contents: {
      type: 'bubble',
      body: {
        type: 'box', layout: 'vertical', spacing: 'md',
        contents: [
          { type: 'text', text: head, weight: 'bold', size: 'lg' },
          { type: 'text', text: `今日挑戰：${ch.title}`, wrap: true },
          { type: 'text', text: ch.description, wrap: true, size: 'sm', color: '#666666' },
        ],
      },
      footer: { type: 'box', layout: 'vertical', contents: footer },
    },
  };
}

/** 推播打卡卡片；reminder=true 時今天已打卡就不發。回傳收件人數 */
export async function pushCheckinCard(reminder = false): Promise<number> {
  const done = isCheckedInToday();
  if (reminder && done) return 0;
  const card = buildCard(reminder, done);
  const recipients = getActiveRecipients();
  for (const r of recipients) await pushMessages(r.user_id, [card]);
  return recipients.length;
}
