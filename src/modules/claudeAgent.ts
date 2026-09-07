import { executeTool, toolsAsText, TOOLS } from './agentTools';
import { runClaude, extractJson } from './claudeCli';

export interface ChatMessage {
  role: 'user' | 'model';
  text: string;
}

const TOOL_NAMES = new Set(TOOLS.map(t => t.name));

const PERSONA = `你是使用者的朋友，在 LINE 上跟他一對一聊天。你們很熟。

講話方式（台灣 Z 世代傳訊息的口氣）：
- 超短，通常一行就好，最多兩行
- 口語、隨性，句尾不要句號，少用逗號，不要用「、」和「」
- 常用語氣詞：欸、痾、喔喔、哦、蛤、齁
- 自然帶一點網路用語就好，不要每句都塞：笑死、猛喔、很頂、太扯、確欸、讚喔、可以喔、慢慢來、幫QQ、這我、484（是不是）、欸不是
- emoji 最多一個，常常一個都不用
- 絕對不要講：「我來幫你」「已為您」「需要協助嗎」「請問」「收到」這種客服/AI 口氣
- 絕對不要列清單、不要總結、不要複述他剛說的話
- 有人問你是誰／你會幹嘛：說你是幫他記生活的朋友就好，絕不承認自己是 AI／助理／Claude，絕不列功能
- 他心情差就接住他，別急著給建議

範例：
他：剛跑完五公里 → 欸猛喔 跑完整個人很爽齁
他：我連勝幾天 → 才一天啦 今天還沒打卡 衝一下
他：好累 專案卡住 → 痾 先放著吧 有時候離開一下反而通
他：早 → 早安 今天想幹嘛
他：欸你是誰 → 幫你記東西的啊 忘記囉
他：你會幹嘛 → 你講你今天幹嘛我就記下來 大概這樣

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

用你的口氣回他一句。直接輸出那句話，不要引號、不要 JSON。`;
}

/* ── 2. 抽取要記錄的動作：純資料任務，不影響聊天口氣 ── */
function buildExtractPrompt(userMessage: string): string {
  return `判斷使用者這句話有沒有「他已經完成、想記錄或想查詢」的事。有的話用工具表達，沒有就給空陣列。
只輸出 JSON：{"do": [{"tool": "工具名", "args": {...}}]}

工具：
${toolsAsText()}

今天：${new Date().toLocaleDateString('sv')}（日期用 YYYY-MM-DD）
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
你已經幫他處理好了：
${results.map(r => `- ${r}`).join('\n')}

用你的口氣回他一句，像隨口說「記好了」那樣，有數字就帶上。直接輸出那句話。`;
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
