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
  const spec = {schema:'wanshi-composition',version:1,root:{type:'Card',children:[
    {type:'Text',props:{text:'宗门财政'}},
    {type:'Grid',props:{columns:2,gap:2},children:[
      {type:'Text',props:{text:'护山大阵'}},{type:'Text',props:{text:'弟子月例'}},
      {type:'Text',props:{text:'灵石三千，照旧发放。'}}]}]}};
  const wire = '吴有道托着木盘，等待抉择。\n```wanshi-ui\n' + JSON.stringify(spec) + '\n```\n';
  // 分片慢喂：中途应见同构占位或已闭合节点逐个浮现
  let midShot = false;
  for (let i = 0; i < wire.length; i += 24) {
    await page.evaluate(s => window.put(s), wire.slice(i, i + 24));
    await page.waitForTimeout(120);
    if (!midShot && i > wire.length * 0.45) {
      await page.waitForTimeout(500);
      const mid = await page.evaluate(() => ({
        skeleton: document.querySelectorAll('.stream-skeleton').length,
        skeletonCls: document.querySelector('.stream-skeleton')?.className || '',
        composition: document.querySelectorAll('.story-composition').length,
        text: document.querySelector('.feed').innerText.slice(-200),
      }));
      console.log('mid', JSON.stringify(mid));
      await page.screenshot({ path: new URL('../review-shots/11-stream-compiler-mid-390.png', import.meta.url).pathname });
      midShot = true;
    }
  }
  await page.evaluate(() => window.done());
  await page.waitForTimeout(1600);
  const end = await page.evaluate(() => ({
    skeleton: document.querySelectorAll('.stream-skeleton').length,
    composition: document.querySelectorAll('.story-composition').length,
    text: document.querySelector('.feed').innerText,
  }));
  console.log('end', end.skeleton, end.composition, JSON.stringify(end.text.slice(-300)));
  assert.equal(end.skeleton, 0, '落定后占位消失');
  assert.ok(end.composition >= 1, '真组件已渲染');
  assert.ok(end.text.includes('宗门财政'), '卡片标题在');
  await page.screenshot({ path: new URL('../review-shots/12-stream-compiler-done-390.png', import.meta.url).pathname });
  console.log('stream-compiler-browser OK');
} finally {
  await browser.close();
  server.close();
}
