// 390 活流式截图：mock SSE 把跨模型原始输出喂进本地 dist，组件真挂载后截图。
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
}).listen(4219, '127.0.0.1');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/home/hatch/.cache/puppeteer/chrome/linux-159.0.8154.59/chrome-linux64/chrome', args: ['--no-sandbox'] });
const names = process.argv.slice(2);
for (const name of names) {
  const rawPath = join(evidence, `${name}-raw.txt`);
  if (!existsSync(rawPath) || !readFileSync(rawPath, 'utf8').trim()) { console.log(name, 'SKIP empty'); continue; }
  const raw = readFileSync(rawPath, 'utf8');
  const isCreation = name.endsWith('creation');
  const state = {
    genre: 'xianxia', phase: isCreation ? 'character' : 'life', step: 1,
    character: isCreation ? {} : { '姓名': '陆青' },
    stats: { health: 60, wealth: 30, mood: 60, wisdom: 40, bond: 30 },
    messages: isCreation ? [{ role: 'assistant', content: '山门初启。', protocol: 2, wireFraming: 2 }] : [
      { role: 'user', content: '开始' },
      { role: 'assistant', content: '石梁坊市开市，陆青把残缺玉简贴在额头上，玉简只剩影子。楼上乌婆托话，房钱想缓到月底。', protocol: 2, wireFraming: 2 },
    ],
    decisions: [], dash: { items: [], people: [] }, chronicle: {}, chronicleTurns: 0,
    ended: false, tujian: { entries: {}, ladders: {} },
  };
  const data = { activeId: 'one', slots: [{ id: 'one', name: name, savedAt: '2026-12-15T00:00:00Z', state }] };
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e))); page.on('console', m => { if (['error','warning'].includes(m.type())) errors.push(m.type()+':'+m.text().slice(0,200)); });
  await page.addInitScript(`localStorage.setItem('wanshi.saves.v1', ${JSON.stringify(JSON.stringify(data))});localStorage.setItem('wanshi.theme.v1','scroll');
    localStorage.setItem('wanshi.apis.v1', JSON.stringify({activeId:'test',items:[{id:'test',name:'test',url:'https://test.invalid/v1',key:'local-test',model:'test',enabled:true}]}));
    window.__raw = ${JSON.stringify(raw)};
    const original = window.fetch;
    window.fetch = async (url, opts) => {
      if (String(url).startsWith('http') && !String(url).includes('127.0.0.1')) {
        const enc = new TextEncoder();
        return new Response(new ReadableStream({ start(ctrl) {
          const chunks = window.__raw.match(/[\\s\\S]{1,400}/g) || [];
          let i = 0;
          const tick = () => {
            if (i < chunks.length) { ctrl.enqueue(enc.encode('data: ' + JSON.stringify({id:'mock',model:'test',choices:[{index:0,delta:{content:chunks[i++]},finish_reason:null}]}) + '\\n\\n')); setTimeout(tick, 30); }
            else { ctrl.enqueue(enc.encode('data: [DONE]\\n\\n')); ctrl.close(); }
          };
          tick();
        }}), { headers: { 'Content-Type': 'text/event-stream' } });
      }
      return original(url, opts);
    };`);
  await page.goto('http://127.0.0.1:4219/');
  await page.waitForTimeout(900);
  if (await page.locator('.resume').isVisible().catch(() => false)) await page.locator('.resume').tap();
  await page.waitForTimeout(600);
  console.log(name,'pageHead', (await page.evaluate(()=>document.body.innerText.slice(0,300))).replace(/\n+/g,' | '));
  await page.locator('textarea').last().fill(isCreation ? '开始' : '坊市三家灵草摊子价钱不一，先去街上看看。');
  await page.locator('.send-btn').tap();
  await page.waitForTimeout(8000);
  await page.evaluate(() => { document.querySelectorAll('*').forEach(el => { if (el.scrollHeight > el.clientHeight) el.scrollTop = el.scrollHeight; }); });
  await page.waitForTimeout(500);
  const probe = await page.evaluate(() => ({
    inputs: document.querySelectorAll('input').length,
    textareas: document.querySelectorAll('textarea').length,
    buttons: [...document.querySelectorAll('button')].map(b => b.innerText.trim()).filter(Boolean).slice(0, 12),
    overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    tail: document.body.innerText.slice(-800).replace(/\n+/g, ' | '), htmlLen: document.body.innerHTML.length,
  }));
  await page.screenshot({ path: join(shots, `${name}-390.png`) });
  const saved = await page.evaluate(() => { try { const d = JSON.parse(localStorage.getItem('wanshi.saves.v1')); const m = d.slots[0].state.messages; return m.map(x => ({role:x.role, len:(x.content||'').length, protocol:x.protocol, comps:x.compositions, silent:x.silent})); } catch(e){ return String(e); } });
  console.log(name, JSON.stringify(probe), 'saved', JSON.stringify(saved), 'errors', errors.length, errors[0] ?? '');
  await page.close();
}
await browser.close();
server.close();
