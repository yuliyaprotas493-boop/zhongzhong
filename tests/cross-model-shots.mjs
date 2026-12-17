// 390 截图：把跨模型真测原始输出塞进存档消息，本地 dist 渲染截图（创角+人生各档）。
import http from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { chromium } from '/home/hatch/workspace/pw-capture/node_modules/playwright-core/index.mjs';

const dist = new URL('../dist/', import.meta.url).pathname;
const evidence = join(process.cwd(), '..', 'cross-model-open-20261215');
const shots = join(evidence, 'shots-390');
await mkdir(shots, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer(async (req, res) => {
  const path = req.url === '/' ? 'index.html' : req.url.slice(1).split('?')[0];
  try { const body = await readFile(join(dist, path)); res.writeHead(200, { 'Content-Type': types[extname(path)] || 'application/octet-stream' }); res.end(body); }
  catch { res.writeHead(404); res.end(); }
}).listen(4217, '127.0.0.1');

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/home/hatch/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome', args: ['--no-sandbox'] });
const names = process.argv.slice(2).length ? process.argv.slice(2)
  : ['weak-flash-creation', 'weak-flash-life', 'mid-glm-creation', 'mid-glm-life', 'strong-m4-creation', 'strong-m4-life'];
for (const name of names) {
  const rawPath = join(evidence, `${name}-raw.txt`);
  if (!existsSync(rawPath) || !readFileSync(rawPath, 'utf8').trim()) { console.log(name, 'SKIP empty raw'); continue; }
  const raw = readFileSync(rawPath, 'utf8');
  const isCreation = name.endsWith('creation');
  const state = {
    genre: 'xianxia', phase: 'life', step: 1,
    character: isCreation ? {} : { '姓名': '陆青' },
    stats: { health: 60, wealth: 30, mood: 60, wisdom: 40, bond: 30 },
    messages: [{ role: 'user', content: isCreation ? '开始' : '先去街上看看。' }, { role: 'assistant', content: raw, protocol: 2, wireFraming: 2, wireNormalization: 1, compositions: [{ validated: true }] }],
    decisions: [], dash: { items: [], people: [] }, chronicle: {}, chronicleTurns: 0,
    ended: false, tujian: { entries: {}, ladders: {} },
  };
  const data = { activeId: 'one', slots: [{ id: 'one', name: name, savedAt: '2026-12-15T00:00:00Z', state }] };
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.addInitScript(`localStorage.setItem('wanshi.saves.v1', ${JSON.stringify(JSON.stringify(data))});localStorage.setItem('wanshi.theme.v1','scroll')`);
  await page.goto('http://127.0.0.1:4217/');
  await page.waitForTimeout(900);
  if (await page.locator('.resume').isVisible().catch(() => false)) await page.locator('.resume').tap();
  await page.waitForTimeout(1200);
  await page.evaluate(() => { const f=document.querySelector('.feed'); if(f) f.scrollTop=f.scrollHeight; document.querySelectorAll('*').forEach(el=>{if(el.scrollHeight>el.clientHeight)el.scrollTop=el.scrollHeight}); });
  await page.waitForTimeout(600);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const bodyText = await page.evaluate(() => document.body.innerText.slice(0, 400));
  await page.screenshot({ path: join(shots, `${name}-390.png`) });
  const probe = await page.evaluate(() => ({ inputs: document.querySelectorAll('input,textarea,select').length, fields: document.querySelectorAll('.g-field').length, comp: document.querySelectorAll('.g-composition').length, html: document.querySelector('.g-composition')?.outerHTML.slice(0,300), hasLabel: document.body.innerText.includes('称呼'), scrollables: [...document.querySelectorAll('*')].filter(el=>el.scrollHeight>el.clientHeight+50).map(el=>el.className+' '+el.scrollHeight+'/'+el.clientHeight).slice(0,5) }));
  console.log(name, 'probe', JSON.stringify(probe), 'overflowX', overflow, 'errors', errors.length, 'textHead', bodyText.replace(/\n+/g, ' | ').slice(0, 200));
  await page.close();
}
await browser.close();
server.close();
