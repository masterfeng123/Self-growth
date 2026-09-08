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

用你的口氣回他（一到三句）。直接輸出那些話，不要引號、不要 JSON。`;
}

/* ── 2. 抽取要記錄的動作：純資料任務，不影響聊天口氣 ── */
function buildExtractPrompt(userMessage: string): string {
  return `判斷使用者這句話有沒有「他已經完成、想記錄或想查詢」的事。有的話用工具表達，沒有就給空陣列。
只輸出 JSON：{"do": [{"tool": "工具名", "args": {...}}]}

工具：
${toolsAsText()}

今天：${new Date().toLocaleDateString('sv')} ${new Date().toLocaleDateString('zh-TW', { weekday: 'long' })}（日期一律換算成 YYYY-MM-DD；「這週五」「下週三」要根據今天是星期幾去推算）
使用者說：${userMessage}

規則：item / description / title 這類文字直接照抄使用者原文，不要改寫、不要轉成簡體。
只輸出 JSON。純聊天、問候、抱怨心情但沒具體完成事項 → {"do": []}`;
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

用你的口氣溫柔地回他一到兩句，讓他知道記好了，有數字就自然帶上。直接輸出那些話。`;
  const out = (await runClaude(prompt, { timeoutMs: 45000, systemPromptReplace: PERSONA })).trim();
  return out || results.join('；');
}

export async function chat(
  userMessage: string,
  history: ChatMessage[] = []
): Promise<{ reply: string; actions: string[] }> {
  // 聊天回覆 + 動作抽取 平行跑
  const [chatOut, extractOut] = await Promise.allSettled([
    runClaude(buildChatPrompt(userMessage, history), { systemPromptReplace: PERSONA }),
    runClaude(buildExtractPrompt(userMessage), { timeoutMs: 45000 }),
  ]);

  const smallTalk =
    chatOut.status === 'fulfilled' ? chatOut.value.trim().replace(/^["「]|["」]$/g, '') : '嗯';

  let toRun: { tool: string; args: any }[] = [];
  if (extractOut.status === 'fulfilled') {
    try {
      toRun = normalizeActions(extractJson(extractOut.value));
    } catch {
      /* 抽不出就當純聊天 */
    }
  }

  if (toRun.length === 0) {
    return { reply: smallTalk || '嗯', actions: [] };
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
    return { reply: `${smallTalk}\n（${results.join('；')}）`, actions: results };
  }
}
