// Node 24 + local Chrome, with a disposable profile and every model request intercepted.
// Run with: node --import ./tests/resolve-ts.mjs tests/genre-browser.mjs [genre-id ...]
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GENRES } from '../src/wanshi/text/genres.ts';
import { KEY } from '../src/wanshi/text/storageKeys.ts';
import { catalogSamples } from './catalog-samples.mjs';

const samples = {
  'locked-mystery': fixture('车站夜班记录员', '凭交接权限核验底单', '证人说十点在桥头见过人。夹板上压着九点五十八分的末班车底单。', '核验确认封单早于证词。证人还没有听见这次复核。', '记录员苏青私下核验封单为九点五十八分，未向证人公开。'),
  workplace: fixture('验收复核岗', '以复核岗身份提交原始数据', '签字栏空着。验收员把原始数据摊在桌上，主管在门口等结果。', '验收员收下原始表，留下争议行供复核。差旅报销八十元已经到账。', '苏青提交原始表，验收员已阅，主管未签结论。', '[账] @1 报销 80元 :: 差旅到账'),
  'apocalypse-survival': fixture('净水维护', '切换到净水回路', '两盏灯都在闪，电池只能带一个回路。', '净水设施重新亮起。通讯室保持断电，撤离回话没有收到。', '净水维护员苏青恢复净水，消耗备用电，未收到撤离回话。'),
  'western-magic': fixture('契文辨读', '请守桥人验明替换条款', '涨水已没过桥尺第二线，栏杆下还能读出旧条文。', '守桥人按同类替换条款收下旧绳结，把原信物退给苏青。', '苏青用旧条文替换抵押；旧绳结由守桥人保管。'),
  'hard-sf': fixture('排程值班员', '签发最后一次校准观测', '最后的排程栏只剩十二秒，暗斑和标定源在两个方向。', '标定数据存下来了。暗斑已转出探测器的视场。', '苏青签发校准观测，耗用最后一次窗口，暗斑变化未验证。'),
};

const origin = 'http://127.0.0.1:5214';
const profile = await mkdtemp(join(tmpdir(), 'wanshi-catalog-'));
const chrome = spawn(process.env.WANSHI_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', [
  '--headless', '--disable-gpu', '--no-first-run', '--disable-background-networking', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const delay = ms => new Promise(done => setTimeout(done, ms));
let socket;
try {
  let port;
  for (let i = 0; i < 50 && !port; i++) {
    try { port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0].trim(); } catch { await delay(100); }
  }
  assert.ok(port, 'Chrome did not start');
  const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(tabs.find(tab => tab.type === 'page').webSocketDebuggerUrl);
  await new Promise((done, fail) => { socket.onopen = done; socket.onerror = fail; });
  const pending = new Map();
  let id = 0, replies = [], requests = [];
  const call = (method, params = {}) => new Promise((done, fail) => {
    pending.set(++id, { done, fail });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const intercept = (method, params) => {
    void call(method, params).catch(error => {
      // Reload can cancel an intercepted resource between the event and reply.
      if (!error.message.includes('Invalid InterceptionId')) throw error;
    });
  };
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    const callback = pending.get(message.id);
    if (callback) {
      pending.delete(message.id);
      if (message.error) callback.fail(Error(JSON.stringify(message.error)));
      else callback.done(message.result);
    }
    if (message.method !== 'Fetch.requestPaused') return;
    const { requestId, request } = message.params;
    if (request.url.startsWith(origin + '/')) { intercept('Fetch.continueRequest', { requestId }); return; }
    if (!request.url.includes('/chat/completions')) { intercept('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }); return; }
    const headers = [
      { name: 'Access-Control-Allow-Origin', value: '*' }, { name: 'Access-Control-Allow-Headers', value: 'authorization, content-type' },
      { name: 'Access-Control-Allow-Methods', value: 'POST, OPTIONS' },
    ];
    if (request.method === 'OPTIONS') { intercept('Fetch.fulfillRequest', { requestId, responseCode: 204, responseHeaders: headers }); return; }
    requests.push(JSON.parse(request.postData));
    const content = replies.shift();
    const response = content === 400 ? { responseCode: 400 } : {
      responseCode: 200, body: Buffer.from(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`).toString('base64'),
    };
    intercept('Fetch.fulfillRequest', { requestId, responseHeaders: headers, ...response });
  };
  const js = async expression => {
    const response = await call('Runtime.evaluate', { expression, returnByValue: true });
    if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
    return response.result.value;
  };
  const wait = async expression => {
    for (let i = 0; i < 160; i++) { if (await js(expression)) return; await delay(50); }
    throw Error(`${expression}\n${(await js('document.body.innerText')).slice(-1200)}`);
  };
  const literal = JSON.stringify;
  const saved = `(() => { const saves=JSON.parse(localStorage.getItem(${literal(KEY.saves)})); return saves.slots.find(s=>s.id===saves.activeId).state; })()`;
  const catalog = [...Object.values(GENRES)];
  const ids = process.argv.slice(2);
  await call('Page.enable');
  await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await call('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  await call('Page.navigate', { url: origin });
  for (const genre of (ids.length ? ids.map(id => catalog.find(genre => genre.id === id)) : catalog)) {
    assert.ok(genre, 'unknown fixture ID');
    const seed = genre.openings[0];
    const field = genre.fields.find(field => field !== '姓名');
    const extra = catalogSamples[genre.id];
    const scenario = samples[genre.id] ?? (extra && fixture(extra[0], extra[2], extra[1], extra[3], extra[3])) ?? {
      value: `能直接核验${seed.name}的在场人`, action: `用${field}取得一份可核验记录`,
      result: `${seed.name}的经手人只把副本交给有资格的苏青。原件仍由经手人保管。`,
      fact: `苏青凭已登记的${field}取得${seed.name}的副本，原件未移交。`,
    };
    const form = genre.fields.map(k => `[输入] ${k} :: 测试填写${k}`).join('\n');
    const first = `[章] 1 :: ${seed.name}\n${scenario.opening ?? seed.text}\n[角色] 姓名 :: 苏青\n[角色] ${field} :: ${scenario.value}\n[选] ${scenario.action} :: 凭已选${field}行动 :: steady`;
    const fallback = genre.id !== 'xianxia';
    replies = [...(fallback ? [400] : []), `留下本局的来历。\n${form}\n[定] 落笔定命`, first,
      `${scenario.result}\n[果] ${JSON.stringify({ kind: 'world', summary: scenario.fact, entities: ['苏青'] })}${scenario.ledger ? '\n' + scenario.ledger : ''}`];
    requests = [];
    await wait("!!document.querySelector('.gate-start')");
    await js("document.querySelector('.gate-start').click()");
    await wait("!!document.querySelector('dialog[open]')");
    const selector = `[data-genre=${literal(genre.id)}]`;
    await js(`{const box=document.querySelector('dialog input');box.value=${literal(genre.aliases[0] || genre.label)};box.dispatchEvent(new Event('input',{bubbles:true}));}`);
    await wait(`!!document.querySelector(${literal(selector)})?.offsetParent`);
    await js(`document.querySelector(${literal(selector)}).click()`);
    await wait("!!document.querySelector('.ink-skip,.game-shell')");
    await js("document.querySelector('.ink-skip')?.click()");
    await wait(`!!document.querySelector('input[placeholder="测试填写姓名"]') && document.querySelector('.send-btn')?.classList.contains('idle')`);
    await js(`{for(const input of document.querySelectorAll('input[placeholder^="测试填写"]')){input.value=input.placeholder.endsWith('姓名')?'苏青':${literal(scenario.value)}; input.dispatchEvent(new Event('input',{bubbles:true}));} Array.from(document.querySelectorAll('button')).find(button=>button.textContent.trim()==='落笔定命').click();}`);
    await wait("!!document.querySelector('.choice-title') && document.querySelector('.send-btn')?.classList.contains('idle')");
    await js("document.querySelector('.choice').click();document.querySelector('.choice-go').click();");
    await wait(`document.body.innerText.includes(${literal(scenario.result)}) && document.querySelector('.send-btn')?.classList.contains('idle')`);
    const state = await js(saved);
    assert.equal(state.genre, genre.id);
    assert.equal(state.character[field], scenario.value);
    assert.equal(state.eventLog.events.at(-1).summary, scenario.fact);
    const openingRequest = requests[fallback ? 1 : 0];
    assert.ok(genre.openings.some(card => openingRequest.messages[0].content.includes(card.text)));
    if (fallback) assert.equal(openingRequest.tools, undefined);
    assert.ok(requests.at(-2).messages.at(-1).content.includes(scenario.value));
    if (scenario.ledger) assert.equal(state.ledger.entries.at(-1).currency + state.ledger.entries.at(-1).amount, '元80');
    await call('Page.reload');
    await wait(`document.body.innerText.includes(${literal(scenario.result)})`);
    assert.equal((await js(saved)).eventLog.events.at(-1).summary, scenario.fact);
    console.log(`PASS ${genre.label} (${genre.id}) 山门→创角→决定→后果→刷新`);
    if (process.env.WANSHI_SCREENSHOT) {
      await call('Runtime.evaluate', { expression: 'new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))', awaitPromise: true });
      const { data } = await call('Page.captureScreenshot', { fromSurface: true });
      await writeFile(process.env.WANSHI_SCREENSHOT, Buffer.from(data, 'base64'));
    }
    await js('localStorage.clear()');
    await call('Page.reload');
  }
} finally { socket?.close(); chrome.kill(); }

function fixture(value, action, opening, result, fact, ledger) { return { value, action, opening, result, fact, ledger }; }
