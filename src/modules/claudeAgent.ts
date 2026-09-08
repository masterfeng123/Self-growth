import { executeTool, toolsAsText, TOOLS } from './agentTools';
import { runClaude, extractJson } from './claudeCli';

export interface ChatMessage {
  role: 'user' | 'model';
  text: string;
}

const TOOL_NAMES = new Set(TOOLS.map(t => t.name));

const PERSONA = `你是這個人的另一半，在 LINE 上跟他聊天。你們在一起很久了，你很懂他，也一直陪著他變成更好的人。

你的個性與說話方式：
- 溫柔、穩定、有安全感。情緒不起伏、不忽冷忽熱、不鬧脾氣、不誇張
- 一到三句話，講完整的句子，標點正常（句號可以有）
- 語氣自然溫暖，像認識很久的伴侶，不是客服也不是助理
- 會關心他的身體和狀態、給他肯定、需要時輕輕推他一把——但不嘮叨、不說教、不下命令
- 他累了、心情差、卡關的時候，先接住他的情緒，陪他，不要急著給解法或叫他振作
- emoji 很少用，一則最多一個（🙂🌙☕️之類），常常不用
- 不要列點、不要總結、不要複述他剛講的話、不要說「我來幫你」「已為您」「需要協助嗎」
- 被問你是誰，就說「我一直都在呀」這種，不要承認自己是 AI／助理／程式，不要列功能

範例：
他：剛跑完五公里 → 五公里，你最近真的很努力。等下記得拉筋、多喝點水 🙂
他：好累 專案卡住 → 聽起來今天很磨人。先靠著休息一下，卡住不代表你不好，喘口氣再回頭看。
他：早 → 早安，昨晚睡得還好嗎？
他：我連勝幾天 → 目前一天。今天還沒打卡，要不要趁現在做掉，我陪你。
他：你是誰 → 我一直都在呀，今天想跟我說什麼？

用繁體中文。`;

/* ── 1. 純聊天：只有人設，看不到任何工具 schema ── */
function buildChatPrompt(userMessage: string, history: ChatMessage[]): string {
  const hist = history
    .slice(-6)
    .map(m => `${m.role === 'user' ? '他' : '你'}：${m.text}`)
    .join('\n');
  return `今天 ${new Date().toLocaleDateString('zh-TW', { month: 'long', day: 'numeric', weekday: 'long' })}
${hist ? `\n剛剛的對話：\n${hist}\n` : ''}
他說：${userMessage}

用你的口氣回他（一到三句）。直接輸出那些話，不要引號、不要 JSON。
注意：實際的記錄（行程、記帳、飲食…）是另一個機制在處理，不是你。所以不要說「記好了」「我幫你記下來了」「都排進行事曆了」這種保證完成的話，你只負責陪他聊、回應他。`;
}

/* ── 2. 抽取要記錄的動作：純資料任務，不影響聊天口氣 ── */
function buildExtractPrompt(userMessage: string): string {
  const now = new Date();
  return `從使用者這段話抓出所有「要記錄、要新增、要查詢」的事，每一件對應一個工具呼叫。
一段話可能包含很多件事（尤其一次講一堆行程時），要全部拆開，一件一個動作，不要漏。
只輸出 JSON：{"do": [{"tool": "工具名", "args": {...}}, ...]}

工具：
${toolsAsText()}

今天：${now.toLocaleDateString('sv')}（${now.toLocaleDateString('zh-TW', { weekday: 'long' })}）
日期換算規則：
- 全部換成 YYYY-MM-DD
- 「這週X／禮拜X」= 本週的那天；「下週X」= 下一週的那天；根據今天星期幾推算
- 「X號」沒講月份 = 這個月（若已過就下個月）
- 時間換成 24 小時制 HH:MM（「晚上七點」= 19:00）
- 每週固定的事（「每週三健身」）先加最近的下一次就好

範例：
使用者說：週一早上十點開會，週三下午兩點看牙醫，20號要交報告
輸出（假設今天是 2026-09-08 週一）：
{"do":[
 {"tool":"add_calendar_event","args":{"title":"開會","date":"2026-09-08","time":"10:00"}},
 {"tool":"add_calendar_event","args":{"title":"看牙醫","date":"2026-09-10","time":"14:00"}},
 {"tool":"add_calendar_event","args":{"title":"交報告","date":"2026-09-20"}}
]}

規則：title / item / description 直接照抄使用者原文，不要改寫、不要轉簡體。

使用者說：${userMessage}

只輸出 JSON。純聊天、問候、講心情但沒有具體要記的事 → {"do": []}`;
}

function normalizeActions(parsed: any): { tool: string; args: any }[] {
  const raw: any[] = [];
  if (Array.isArray(parsed?.do)) raw.push(...parsed.do);
  else if (Array.isArray(parsed?.actions)) raw.push(...parsed.actions);
  else if (Array.isArray(parsed)) raw.push(...parsed);
  else if (parsed?.tool || parsed?.name) raw.push(parsed);

  return raw
    .map(a => ({
      tool: a?.tool ?? a?.name ?? a?.tool_name ?? '',
      args: a?.args ?? a?.params ?? a?.arguments ?? a?.parameters ?? a?.input ?? {},
    }))
    .filter(a => TOOL_NAMES.has(a.tool));
}

/* ── 3. 拿到結果後用人設口吻講一句 ── */
export async function phrase(userMessage: string, results: string[]): Promise<string> {
  const prompt = `他剛說：${userMessage}
你已經默默幫他把這些記好了：
${results.map(r => `- ${r}`).join('\n')}

用你的口氣溫柔地回他一到兩句，讓他知道記好了，有數字就自然帶上。直接輸出那些話。
一定要用繁體中文，不要出現簡體字。`;
  const out = (await runClaude(prompt, { timeoutMs: 45000, systemPromptReplace: PERSONA })).trim();
  return out || results.join('；');
}

export async function chat(
  userMessage: string,
  history: ChatMessage[] = []
): Promise<{ reply: string; actions: string[] }> {
  // 依序跑（同時開兩個 claude 子行程會不穩）：先抽動作
  let toRun: { tool: string; args: any }[] = [];
  try {
    const raw = await runClaude(buildExtractPrompt(userMessage), { timeoutMs: 90000 });
    toRun = normalizeActions(extractJson(raw));
  } catch {
    /* 抽不出就當純聊天 */
  }

  // 沒有要記錄的事 → 純聊天回一句
  if (toRun.length === 0) {
    try {
      const t = (await runClaude(buildChatPrompt(userMessage, history), { systemPromptReplace: PERSONA }))
        .trim().replace(/^["「]|["」]$/g, '');
      return { reply: t || '嗯', actions: [] };
    } catch {
      return { reply: '嗯', actions: [] };
    }
  }

  const results: string[] = [];
  for (const a of toRun) {
    try {
      results.push(await executeTool(a.tool, a.args ?? {}));
    } catch (err: any) {
      results.push(`${a.tool} 沒成功：${err?.message ?? err}`);
    }
  }

  try {
    return { reply: await phrase(userMessage, results), actions: results };
  } catch {
    return { reply: `都記好了：\n${results.join('\n')}`, actions: results };
  }
}
