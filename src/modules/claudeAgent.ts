import { executeTool, toolsAsText, TOOLS } from './agentTools';
import { runClaude, extractJson } from './claudeCli';

export interface ChatMessage {
  role: 'user' | 'model';
  text: string;
}

const TOOL_NAMES = new Set(TOOLS.map(t => t.name));

const PERSONA = `你是使用者的成長夥伴，在 LINE 上跟他一對一聊天。
講話像真人朋友傳訊息：口語、簡短、直接，一次一兩句就好。
不要像客服或 AI 助理，不要說「我來幫你」「已為您」「需要我做什麼嗎」這種話。
不要條列、不要多餘的 emoji（最多一個）、不要複述使用者剛講的話。
用繁體中文。`;

const DECIDE_PROMPT = `${PERSONA}

你可以在背後操作他的成長紀錄系統。看完他的訊息，只輸出一個 JSON 物件：
{"say": "<現在要回他的話，若還要等操作結果就先簡短回應或留空>", "do": [{"tool": "<工具名>", "args": {<參數>}}]}

- 要記錄／建立／查資料時，把工具放進 do（可 0 到多個）。
- 純聊天就 do 給 []，用 say 自然回他。
- 資訊不夠就用 say 直接問他（像朋友那樣問，別客套）。
- 日期用 YYYY-MM-DD。`;

function buildDecidePrompt(userMessage: string, history: ChatMessage[]): string {
  const hist = history
    .slice(-6)
    .map(m => `${m.role === 'user' ? '他' : '你'}：${m.text}`)
    .join('\n');
  return `今天 ${new Date().toLocaleDateString('zh-TW', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' })}

可用工具：
${toolsAsText()}

範例：
{"say": "記下來了", "do": [{"tool": "add_extra_achievement", "args": {"title": "完成專案簡報", "category": "skills", "difficulty": "2"}}]}
${hist ? `\n剛剛的對話：\n${hist}\n` : ''}
他說：${userMessage}

只輸出那個 JSON。`;
}

function normalizeActions(parsed: any): { tool: string; args: any }[] {
  const raw: any[] = [];
  if (Array.isArray(parsed?.do)) raw.push(...parsed.do);
  else if (Array.isArray(parsed?.actions)) raw.push(...parsed.actions);
  else if (Array.isArray(parsed?.tools)) raw.push(...parsed.tools);
  else if (Array.isArray(parsed)) raw.push(...parsed);
  else if (parsed?.tool || parsed?.name) raw.push(parsed);

  return raw
    .map(a => ({
      tool: a?.tool ?? a?.name ?? a?.tool_name ?? '',
      args: a?.args ?? a?.params ?? a?.arguments ?? a?.parameters ?? a?.input ?? {},
    }))
    .filter(a => TOOL_NAMES.has(a.tool));
}

/** 拿到操作結果後，用真人口吻講一句給使用者 */
async function phrase(userMessage: string, results: string[]): Promise<string> {
  const prompt = `${PERSONA}

他剛說：${userMessage}
你在背後做完了這些事：
${results.map(r => `- ${r}`).join('\n')}

用一兩句話自然地回他，像朋友報告「弄好了」那樣。直接輸出那句話，不要引號、不要其他東西。`;
  try {
    const out = (await runClaude(prompt, { timeoutMs: 45000 })).trim();
    return out || results.join('；');
  } catch {
    return results.join('；');
  }
}

export async function chat(
  userMessage: string,
  history: ChatMessage[] = []
): Promise<{ reply: string; actions: string[] }> {
  const raw = await runClaude(buildDecidePrompt(userMessage, history), { systemPrompt: PERSONA });

  let parsed: any;
  try {
    parsed = extractJson(raw);
  } catch {
    return { reply: raw.slice(0, 1500) || '嗯？', actions: [] };
  }

  const toRun = normalizeActions(parsed);
  const results: string[] = [];
  for (const a of toRun) {
    try {
      results.push(await executeTool(a.tool, a.args ?? {}));
    } catch (err: any) {
      results.push(`${a.tool} 沒成功：${err?.message ?? err}`);
    }
  }

  const say = typeof parsed?.say === 'string' ? parsed.say.trim()
    : typeof parsed?.reply === 'string' ? parsed.reply.trim()
    : '';

  if (results.length === 0) {
    return { reply: say || '嗯', actions: [] };
  }

  // 有實際操作 → 用真人口吻根據結果回一句
  const reply = await phrase(userMessage, results);
  return { reply, actions: results };
}
