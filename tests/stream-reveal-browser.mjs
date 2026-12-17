// node tests/stream-reveal-browser.mjs — 390 宽实测流式逐字淡入（mock SSE，无真模型）。
// 需 ~/workspace/pw-capture 的 playwright-core 与 ms-playwright chromium。
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from '/home/hatch/workspace/pw-capture/node_modules/playwright-core/index.mjs';

const dist = new URL('../dist/', import.meta.url).pathname;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer(async (req, res) => {
  const path = req.url === '/' ? 'index.html' : req.url.slice(1).split('?')[0];
  try {
    const body = await readFile(join(dist, path));
    res.writeHead(200, { 'Content-Type': types[extname(path)] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404); res.end(); }
}).listen(4199, '127.0.0.1');

const state = {
  genre: 'wuxia', phase: 'life', step: 1, character: { '姓名': '林叶' },
  stats: { health: 60, wealth: 30, mood: 60, wisdom: 40, bond: 30 },
  messages: [{ role: 'assistant', content: '晨光落在书页上。' }],
  decisions: [], dash: { items: [], people: [] }, chronicle: {}, chronicleTurns: 0,
  ended: false, tujian: { entries: {}, ladders: {} },
};
const data = { activeId: 'one', slots: [{ id: 'one', name: '旧书店', savedAt: '2026-12-13T00:00:00Z', state }] };

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/home/hatch/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome',
  args: ['--no-sandbox'],
});
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  page.on('pageerror', e => console.log('PAGEERROR', String(e)));
  await page.addInitScript(`localStorage.setItem('wanshi.saves.v1', ${JSON.stringify(JSON.stringify(data))});localStorage.setItem('wanshi.theme.v1','scroll')`);
  await page.addInitScript(`
    localStorage.setItem('wanshi.apis.v1', JSON.stringify({activeId:'test',items:[{id:'test',name:'test',url:'https://test.invalid/v1',key:'local-test',model:'test',enabled:true}]}));
    const original = window.fetch;
    window.fetch = async (url, opts) => {
      if (String(url).startsWith('http') && !String(url).includes('127.0.0.1')) {
        return new Response(new ReadableStream({ start(ctrl) {
          window.put = text => ctrl.enqueue(new TextEncoder().encode('data: ' + JSON.stringify({id:'mock',model:'test',choices:[{index:0,delta:{content:text},finish_reason:null}]}) + '\\n\\n'));
          window.done = () => { ctrl.enqueue(new TextEncoder().encode('data: [DONE]\\n\\n')); ctrl.close(); };
        }}), { headers: { 'Content-Type': 'text/event-stream' } });
      }
      return original(url, opts);
    };`);
  await page.goto('http://127.0.0.1:4199/');
  await page.waitForTimeout(600);
  if (await page.locator('.resume').isVisible().catch(() => false)) await page.locator('.resume').tap();
  await page.waitForTimeout(400);
  await page.locator('.composer textarea').fill('推门进去。');
  await page.locator('.send-btn').tap();
  await page.waitForFunction("typeof window.put === 'function'");

  const line = '你推开门，👩🏽‍💻柜台后的人抬起头，e\u0301声未落，❤️灯影先晃了一下。';
  // 分小片喂：每片约 6 字，间隔 160ms，显字（46ms/字）应逐字淡入跟上
  const samples = [];
  for (let i = 0; i < line.length; i += 6) {
    await page.evaluate(s => window.put(s), line.slice(i, i + 6));
    await page.waitForTimeout(160);
    samples.push(await page.evaluate(() => ({
      fade: document.querySelectorAll('.stream-fade').length,
      writing: document.querySelectorAll('.prose.writing').length,
      cursorVar: document.documentElement.style.getPropertyValue('--stream-cursor-opacity'),
      tail: [...document.querySelectorAll('.assistant-group:last-of-type .prose-para')].map(p => p.textContent).join(''),
    })));
  }
  console.log('samples', JSON.stringify(samples, null, 1));
  const glow = await page.evaluate(() => {
    const el = document.querySelector('.stream-fade');
    if (!el) return null;
    const cs = getComputedStyle(el);
    return { bg: cs.backgroundImage, fill: cs.webkitTextFillColor, clip: cs.webkitBackgroundClip };
  });
  console.log('glow', JSON.stringify(glow));
  assert.ok(glow && glow.bg.includes('linear-gradient'), '心之钢流光渐变在字上');
  assert.equal(glow.fill, 'rgba(0, 0, 0, 0)', 'background-clip:text 透明填充');
  await page.screenshot({ path: new URL('../review-shots/09-stream-reveal-390.png', import.meta.url).pathname });

  // 积压追赶：一次灌 600 字，1.2 秒内应显完大半且 span 数有上限
  const big = '长街尽头的灯一盏盏亮起来，行人匆匆，衣角带风。'.repeat(25);
  await page.evaluate(s => window.put('\n' + s), big);
  await page.waitForTimeout(400);
  const mid = await page.evaluate(() => ({
    fade: document.querySelectorAll('.stream-fade').length,
    shown: [...document.querySelectorAll('.prose-para')].map(p => p.textContent).join('').length,
  }));
  console.log('backlog mid', mid);
  assert.ok(mid.fade > 0 && mid.fade <= 48, `tail capped ~44, got ${mid.fade}`);
  await page.waitForTimeout(2600);

  await page.evaluate(() => window.done());
  await page.waitForTimeout(1500);
  const end = await page.evaluate(() => ({
    fade: document.querySelectorAll('.stream-fade').length,
    writing: document.querySelectorAll('.prose.writing').length,
    cursorVar: document.documentElement.style.getPropertyValue('--stream-cursor-opacity'),
    text: document.querySelector('.feed').innerText,
  }));
  console.log('end fade/writing/cursorVar', end.fade, end.writing, JSON.stringify(end.cursorVar));
  assert.equal(end.fade, 0, 'settle 后淡入 span 全部合并');
  assert.equal(end.writing, 0);
  assert.ok(end.text.includes('柜台后的人抬起头'), '正文完整');
  assert.ok(end.text.includes('长街尽头的灯'), '积压段完整');
  await page.screenshot({ path: new URL('../review-shots/10-stream-reveal-done-390.png', import.meta.url).pathname });
  // reduced-motion：直接全显、无淡入 span
  const rm = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  await rm.addInitScript(`localStorage.setItem('wanshi.saves.v1', ${JSON.stringify(JSON.stringify(data))});localStorage.setItem('wanshi.theme.v1','scroll')`);
  await rm.addInitScript(`
    localStorage.setItem('wanshi.apis.v1', JSON.stringify({activeId:'test',items:[{id:'test',name:'test',url:'https://test.invalid/v1',key:'local-test',model:'test',enabled:true}]}));
    const original = window.fetch;
    window.fetch = async (url, opts) => {
      if (String(url).startsWith('http') && !String(url).includes('127.0.0.1')) {
        return new Response(new ReadableStream({ start(ctrl) {
          window.put = text => ctrl.enqueue(new TextEncoder().encode('data: ' + JSON.stringify({id:'mock',model:'test',choices:[{index:0,delta:{content:text},finish_reason:null}]}) + '\\n\\n'));
          window.done = () => { ctrl.enqueue(new TextEncoder().encode('data: [DONE]\\n\\n')); ctrl.close(); };
        }}), { headers: { 'Content-Type': 'text/event-stream' } });
      }
      return original(url, opts);
    };`);
  await rm.goto('http://127.0.0.1:4199/');
  await rm.waitForTimeout(600);
  if (await rm.locator('.resume').isVisible().catch(() => false)) await rm.locator('.resume').tap();
  await rm.waitForTimeout(400);
  await rm.locator('.composer textarea').fill('推门进去。');
  await rm.locator('.send-btn').tap();
  await rm.waitForFunction("typeof window.put === 'function'");
  await rm.evaluate(s => window.put(s), '减弱动效时这一整行应当立刻完整出现，不逐字淡入。');
  await rm.waitForTimeout(120);
  const rmState = await rm.evaluate(() => ({
    fade: document.querySelectorAll('.stream-fade').length,
    text: document.querySelector('.feed').innerText,
  }));
  assert.equal(rmState.fade, 0, 'reduced-motion 无淡入 span');
  assert.ok(rmState.text.includes('立刻完整出现'), 'reduced-motion 直接全显');
  console.log('reduced-motion OK');
  console.log('stream-reveal-browser OK');
} finally {
  await browser.close();
  server.close();
}
