import { spawn } from 'child_process';
import os from 'os';
import fs from 'fs';
import path from 'path';

/**
 * 呼叫本機已登入的 Claude Code CLI（claude -p），用訂閱額度而非 API 計費。
 * 需求：機器上已 `claude login`，且 PATH 找得到 `claude`。
 */

const CLI = process.env.CLAUDE_CLI_PATH || 'claude';
const MODEL = process.env.CLAUDE_AGENT_MODEL || 'claude-haiku-4-5';
const TIMEOUT_MS = parseInt(process.env.CLAUDE_CLI_TIMEOUT_MS || '60000', 10);

// 在一個空目錄跑 claude -p，避免載入專案 CLAUDE.md / settings 汙染 system prompt
const WORK_DIR = path.join(os.tmpdir(), 'selfgrowth-claude');
try { fs.mkdirSync(WORK_DIR, { recursive: true }); } catch {}

const NO_TOOLS = [
  'Bash', 'PowerShell', 'Edit', 'Write', 'Read', 'Glob', 'Grep',
  'WebFetch', 'WebSearch', 'Task', 'NotebookEdit',
];

export interface ClaudeCliOptions {
  systemPrompt?: string;        // append 到預設 system prompt
  systemPromptReplace?: string; // 完全取代預設 system prompt
  model?: string;
  timeoutMs?: number;
}

export function isClaudeCliEnabled(): boolean {
  return process.env.AI_PROVIDER !== 'gemini';
}

/** 傳入 prompt（走 stdin），回傳純文字輸出 */
export function runClaude(prompt: string, opts: ClaudeCliOptions = {}): Promise<string> {
  // system prompt 走檔案，避免多行內容當 CLI 參數被 shell 破壞
  let spFile: string | null = null;
  const sp = opts.systemPromptReplace ?? opts.systemPrompt;
  if (sp) {
    spFile = path.join(WORK_DIR, `sp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.txt`);
    fs.writeFileSync(spFile, sp, 'utf8');
  }

  const args = [
    '-p',
    '--model', opts.model || MODEL,
    '--disallowed-tools', ...NO_TOOLS,
    '--max-turns', '1',
  ];
  if (spFile) {
    args.push(opts.systemPromptReplace ? '--system-prompt-file' : '--append-system-prompt-file', spFile);
  }

  return new Promise((resolve, reject) => {
    const child = spawn(CLI, args, {
      cwd: WORK_DIR,
      env: { ...process.env, CLAUDE_CODE_USE_POWERSHELL_TOOL: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: process.platform === 'win32',
      windowsHide: true,
    });

    let out = '';
    let err = '';
    const done = () => { if (spFile) { try { fs.unlinkSync(spFile); } catch {} } };
    const timer = setTimeout(() => {
      child.kill();
      done();
      reject(new Error(`claude CLI 逾時（${opts.timeoutMs || TIMEOUT_MS}ms）`));
    }, opts.timeoutMs || TIMEOUT_MS);

    child.stdout.on('data', d => { out += d.toString(); });
    child.stderr.on('data', d => { err += d.toString(); });
    child.on('error', e => { clearTimeout(timer); done(); reject(e); });
    child.on('close', code => {
      clearTimeout(timer);
      done();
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
