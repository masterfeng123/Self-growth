// 一次性登入：開一個專用 Chrome 視窗，登入 i-learning（M365）後直接關掉視窗即可。
// 登入狀態會存在 data/ilearning-profile（已被 .gitignore 排除），之後排程的爬蟲會沿用。
const puppeteer = require('puppeteer-core');
const path = require('path');

const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PROFILE = path.join(__dirname, '..', 'data', 'ilearning-profile');

(async () => {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: false,
    userDataDir: PROFILE,
    defaultViewport: null,
    args: ['--no-first-run', '--no-default-browser-check'],
  });
  const [page] = await browser.pages();
  await page.goto('https://ilearning.cycu.edu.tw/my/', { waitUntil: 'domcontentloaded' });
  console.log('請在開啟的視窗登入 i-learning（按 M365 登入）。看到課程頁面後，直接關掉視窗即可。');
  await new Promise(resolve => browser.on('disconnected', resolve));
  console.log('完成，登入狀態已保存。');
})().catch(err => { console.error(err); process.exit(1); });
