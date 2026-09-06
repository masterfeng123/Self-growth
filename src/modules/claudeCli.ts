import { spawn } from 'child_process';

/**
 * 呼叫本機已登入的 Claude Code CLI（claude -p），用訂閱額度而非 API 計費。
 * 需求：機器上已 `claude login`，且 PATH 找得到 `claude`。
 */

const CLI = process.env.CLAUDE_CLI_PATH || 'claude';
const MODEL = process.env.CLAUDE_AGENT_MODEL || 'claude-haiku-4-5';
const TIMEOUT_MS = parseInt(process.env.CLAUDE_CLI_TIMEOUT_MS || '60000', 10);

const NO_TOOLS = [
  'Bash', 'Edit', 'Write', 'Read', 'Glob', 'Grep',
  'WebFetch', 'WebSearch', 'Task', 'NotebookEdit',
];

export interface ClaudeCliOptions {
  systemPrompt?: string;
  model?: string;
  timeoutMs?: number;
}

export function isClaudeCliEnabled(): boolean {
  return process.env.AI_PROVIDER !== 'gemini';
}

/** 傳入 prompt（走 stdin），回傳純文字輸出 */
export function runClaude(prompt: string, opts: ClaudeCliOptions = {}): Promise<string> {
  const args = [
    '-p',
    '--model', opts.model || MODEL,
    '--disallowed-tools', ...NO_TOOLS,
    '--max-turns', '1',
  ];
  if (opts.systemPrompt) args.push('--append-system-prompt', opts.systemPrompt);

  return new Promise((resolve, reject) => {
    const child = spawn(CLI, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: process.platform === 'win32',
    });

    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`claude CLI 逾時（${opts.timeoutMs || TIMEOUT_MS}ms）`));
    }, opts.timeoutMs || TIMEOUT_MS);

    child.stdout.on('data', d => { out += d.toString(); });
    child.stderr.on('data', d => { err += d.toString(); });
    child.on('error', e => { clearTimeout(timer); reject(e); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve(out.trim());
      else reject(new Error(`claude CLI 退出碼 ${code}：${err.slice(0, 500)}`));
    });

    child.stdin.write(prompt);
    child.stdin.end();
  });
}

/** 從模型輸出中抽出第一個 JSON 物件 */
export function extractJson<T = any>(text: string): T {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start === -1 || end === -1) throw new Error(`找不到 JSON：${text.slice(0, 200)}`);
  return JSON.parse(body.slice(start, end + 1));
}
