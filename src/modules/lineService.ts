import crypto from 'crypto';
import db from '../db/database';

const API_BASE = 'https://api.line.me/v2/bot';
const MAX_LEN = 4900; // LINE 單則文字上限 5000，留緩衝

function token(): string {
  return process.env.LINE_CHANNEL_ACCESS_TOKEN || '';
}
function secret(): string {
  return process.env.LINE_CHANNEL_SECRET || '';
}

export function isLineConfigured(): boolean {
  return Boolean(token() && secret());
}

/** 驗證 webhook 簽章（需傳入原始 request body 字串/Buffer） */
export function verifySignature(rawBody: string | Buffer, signature: string | undefined): boolean {
  if (!signature || !secret()) return false;
  const expected = crypto.createHmac('SHA256', secret()).update(rawBody).digest('base64');
  try {
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
  } catch {
    return false;
  }
}

function truncate(text: string): string {
  return text.length > MAX_LEN ? text.slice(0, MAX_LEN - 1) + '…' : text;
}

async function callLine(pathname: string, body: object): Promise<boolean> {
  if (!isLineConfigured()) {
    console.log('[line] LINE_CHANNEL_* 未設定，跳過');
    return false;
  }
  try {
    const res = await fetch(`${API_BASE}${pathname}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token()}`,
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const err = await res.text();
      console.error(`[line] ${pathname} 失敗 ${res.status}: ${err}`);
      return false;
    }
    return true;
  } catch (err) {
    console.error(`[line] ${pathname} 例外:`, err);
    return false;
  }
}

export async function pushMessage(userId: string, text: string): Promise<boolean> {
  return callLine('/message/push', {
    to: userId,
    messages: [{ type: 'text', text: truncate(text) }],
  });
}

/** 推播任意 LINE 訊息物件（如 Flex 按鈕卡片） */
export async function pushMessages(userId: string, messages: object[]): Promise<boolean> {
  return callLine('/message/push', { to: userId, messages });
}

/** 回覆使用者訊息；replyToken 過期（處理太久）時自動改用 push */
export async function replyMessage(replyToken: string, text: string, fallbackUserId?: string): Promise<boolean> {
  const ok = await callLine('/message/reply', {
    replyToken,
    messages: [{ type: 'text', text: truncate(text) }],
  });
  if (!ok && fallbackUserId) {
    console.log('[line] reply 失敗，改用 push');
    return pushMessage(fallbackUserId, text);
  }
  return ok;
}

/** 下載使用者傳來的圖片/檔案內容 */
export async function downloadContent(messageId: string): Promise<Buffer | null> {
  if (!isLineConfigured()) return null;
  try {
    const res = await fetch(`https://api-data.line.me/v2/bot/message/${messageId}/content`, {
      headers: { Authorization: `Bearer ${token()}` },
    });
    if (!res.ok) {
      console.error(`[line] 下載內容失敗 ${res.status}`);
      return null;
    }
    return Buffer.from(await res.arrayBuffer());
  } catch (err) {
    console.error('[line] downloadContent 例外:', err);
    return null;
  }
}

export async function getProfile(userId: string): Promise<{ displayName?: string } | null> {
  if (!isLineConfigured()) return null;
  try {
    const res = await fetch(`${API_BASE}/profile/${userId}`, {
      headers: { Authorization: `Bearer ${token()}` },
    });
    if (!res.ok) return null;
    return (await res.json()) as { displayName?: string };
  } catch {
    return null;
  }
}

/** 記住 / 更新一位 LINE 收件人 */
export async function upsertRecipient(userId: string): Promise<void> {
  try {
    const existing = db.prepare('SELECT user_id FROM line_recipients WHERE user_id = ?').get(userId);
    let name: string | null = null;
    if (!existing) {
      const profile = await getProfile(userId);
      name = profile?.displayName ?? null;
    }
    db.prepare(
      `INSERT INTO line_recipients (user_id, display_name, active) VALUES (?, ?, 1)
       ON CONFLICT(user_id) DO UPDATE SET active = 1`
    ).run(userId, name);
  } catch (err) {
    console.error('[line] upsertRecipient 失敗:', err);
  }
}

export function getActiveRecipients(): { user_id: string; display_name: string | null }[] {
  try {
    return db.prepare('SELECT user_id, display_name FROM line_recipients WHERE active = 1').all() as any[];
  } catch {
    return [];
  }
}

/** 推播給所有 active 收件人 */
export async function broadcastToActive(text: string): Promise<number> {
  const recipients = getActiveRecipients();
  for (const r of recipients) {
    await pushMessage(r.user_id, text);
  }
  return recipients.length;
}
