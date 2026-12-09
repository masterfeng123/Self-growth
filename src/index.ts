import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import path from 'path';

import goalsRouter from './routes/goals';
import habitsRouter from './routes/habits';
import journalRouter from './routes/journal';
import statsRouter from './routes/stats';
import dailyRouter from './routes/daily';
import extraRouter from './routes/extra';
import achievementsRouter from './routes/achievements';
import projectsRouter from './routes/projects';
import debugLogsRouter from './routes/debugLogs';
import aiRouter from './routes/ai';
import usageRouter from './routes/usage';
import calendarRouter from './routes/calendar';
import ilearningRouter from './routes/ilearning';
import newsRouter from './routes/news';
import lineRouter from './routes/line';
import expensesRouter from './routes/expenses';
import foodLogsRouter from './routes/foodLogs';
import briefRouter from './routes/brief';
import backlogRouter from './routes/backlog';
import { startScheduler } from './modules/scheduler';

const app = express();
const PORT = process.env.PORT || 3000;

// 實驗室路由器把 port 3000 轉發出去後，全校網路（含學校 VPN）都連得到。
// 只有本機與實驗室內網能用整個網站；外面來的只能打 App 需要、且有 token 保護的路徑。
const LAN_PREFIX = process.env.LAN_PREFIX || '192.168.69.';
const EXTERNAL_ALLOWED = ['/api/brief/', '/api/ai/', '/api/health'];

function isTrustedAddress(raw: string | undefined): boolean {
  const ip = (raw ?? '').replace(/^::ffff:/, '');
  return ip === '127.0.0.1' || ip === '::1' || ip.startsWith(LAN_PREFIX);
}

app.use((req, res, next) => {
  if (isTrustedAddress(req.socket.remoteAddress)) return next();
  if (EXTERNAL_ALLOWED.some(p => req.path === p || req.path.startsWith(p))) return next();
  console.warn(`[guard] 擋下外部請求 ${req.socket.remoteAddress} ${req.method} ${req.path}`);
  res.status(403).send('forbidden');
});

app.use(cors());
app.use(express.json({
  verify: (req, _res, buf) => {
    // 保留原始 body 供 LINE webhook 簽章驗證
    (req as any).rawBody = buf;
  },
}));
app.use(express.static(path.join(__dirname, '..', 'public')));

app.use('/api/goals', goalsRouter);
app.use('/api/habits', habitsRouter);
app.use('/api/journal', journalRouter);
app.use('/api/stats', statsRouter);
app.use('/api/daily', dailyRouter);
app.use('/api/extra', extraRouter);
app.use('/api/achievements', achievementsRouter);
app.use('/api/projects', projectsRouter);
app.use('/api/debug-logs', debugLogsRouter);
app.use('/api/ai', aiRouter);
app.use('/api/usage', usageRouter);
app.use('/api/calendar', calendarRouter);
app.use('/api/ilearning', ilearningRouter);
app.use('/api/news', newsRouter);
app.use('/api/line', lineRouter);
app.use('/api/expenses', expensesRouter);
app.use('/api/food-logs', foodLogsRouter);
app.use('/api/brief', briefRouter);
app.use('/api/backlog', backlogRouter);

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.get('/{*path}', (_req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`🌱 Self-growth 伺服器已啟動: http://localhost:${PORT}`);
  startScheduler();
});
