// 启动韧性回归：看门狗判失败口径、import 自动重试、自动刷新限次、
// index.html 内联脚本慢网时序模拟。运行：bun tests/boot-watchdog.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => readFileSync(join(root, rel), 'utf8');
let cases = 0;
const eq = (actual, expected, why) => { assert.equal(actual, expected, why); cases++; };
const ok = (value, why) => { assert.ok(value, why); cases++; };

const {
  BOOT_FAIL_MS, ENTRY_RETRY_AT_MS, BootTimeoutError, autoReloadDecision,
  cacheBustUrl, describeBootFailure, importWithRetry, parseAutoReloadState,
  watchdogDecision,
} = await import('../src/bootResilience.ts');

// ---- 看门狗决策：绝不 12 秒误判，慢网爬到 60 秒以上也不判失败 ----
eq(BOOT_FAIL_MS >= 60_000, true, '判失败门槛至少 60 秒');
eq(watchdogDecision({ elapsedMs: 12_000, mounted: false, heartbeatAgeMs: null, retriesDone: 0, lastProgressAgeMs: null }),
  'wait', '12 秒不判失败（旧误判点）');
eq(watchdogDecision({ elapsedMs: 60_000, mounted: false, heartbeatAgeMs: null, retriesDone: 2, lastProgressAgeMs: 2_000 }),
  'wait', '60 秒仍在下资源不判失败');
eq(watchdogDecision({ elapsedMs: 90_000, mounted: false, heartbeatAgeMs: null, retriesDone: 2, lastProgressAgeMs: 1_000 }),
  'wait', '资源还在陆续完成就继续等');
eq(watchdogDecision({ elapsedMs: BOOT_FAIL_MS, mounted: false, heartbeatAgeMs: null, retriesDone: 2, lastProgressAgeMs: 20_000 }),
  'fail', '等满且 15 秒无进度才判失败');
eq(watchdogDecision({ elapsedMs: BOOT_FAIL_MS, mounted: false, heartbeatAgeMs: null, retriesDone: 2, entryErrored: true, lastProgressAgeMs: 1_000 }),
  'fail', '入口明确报错且等满判失败');
eq(watchdogDecision({ elapsedMs: 180_000, mounted: false, heartbeatAgeMs: 500, retriesDone: 0 }),
  'wait', 'main 心跳新鲜时看门狗不抢先判失败');
eq(watchdogDecision({ elapsedMs: 5_000, mounted: true, heartbeatAgeMs: null, retriesDone: 0 }),
  'done', '已挂载撤骨架');
eq(watchdogDecision({ elapsedMs: ENTRY_RETRY_AT_MS[0], mounted: false, heartbeatAgeMs: null, retriesDone: 0 }),
  'retry-entry', '18 秒入口未执行自动重试');
eq(watchdogDecision({ elapsedMs: ENTRY_RETRY_AT_MS[1], mounted: false, heartbeatAgeMs: null, retriesDone: 1 }),
  'retry-entry', '40 秒第二次自动重试');
eq(watchdogDecision({ elapsedMs: 90_000, mounted: false, heartbeatAgeMs: null, retriesDone: 2, lastProgressAgeMs: 30_000 }),
  'fail', '重试用完不再重试，判失败');
eq(watchdogDecision({ elapsedMs: 3_000, mounted: false, heartbeatAgeMs: null, retriesDone: 0, entryErrored: true, lastRetryAgeMs: null }),
  'retry-entry', '入口明确报错提前重试');
eq(watchdogDecision({ elapsedMs: 5_000, mounted: false, heartbeatAgeMs: null, retriesDone: 1, entryErrored: true, lastRetryAgeMs: 2_000 }),
  'wait', '两次重试至少间隔 10 秒防刷');
eq(watchdogDecision({ elapsedMs: 30_000, mounted: false, heartbeatAgeMs: 20_000, retriesDone: 0 }),
  'wait', 'main 已启动后心跳断了也不重注入入口，等判失败门槛');

// ---- import 自动重试 ----
{
  let calls = 0; const retries = [];
  const value = await importWithRetry(
    async () => { calls++; if (calls < 3) throw new Error('chunk 404'); return 'ok'; },
    { sleep: async () => undefined, onRetry: attempt => retries.push(attempt) },
  );
  eq(value, 'ok', 'import 第三次成功');
  eq(calls, 3, 'import 共试三次');
  assert.deepEqual(retries, [2, 3]); cases++;
}
{
  let calls = 0;
  await assert.rejects(
    importWithRetry(() => { calls++; return new Promise(() => undefined); },
      { attempts: 3, attemptTimeoutMs: 25, budgetMs: 70, backoffsMs: [1, 1] }),
    error => error instanceof BootTimeoutError,
  );
  cases++;
  ok(calls >= 2 && calls <= 3, '挂起 import 在总预算内重试后放弃');
}
{
  let calls = 0;
  await assert.rejects(
    importWithRetry(async () => { calls++; throw new Error('nope'); }, { attempts: 2, sleep: async () => undefined }),
    /nope/,
  );
  cases++;
  eq(calls, 2, 'attempts 上限生效');
}

// ---- 自动整页刷新限次 / 穿透缓存 / 失败说明 ----
eq(autoReloadDecision(null, 1_000).allow, true, '首次自动刷新允许');
eq(autoReloadDecision({ count: 1, lastAt: 1_000 }, 2_000).allow, true, '第二次自动刷新允许');
eq(autoReloadDecision({ count: 2, lastAt: 1_000 }, 2_000).allow, false, '第三次自动刷新拦下防循环');
eq(autoReloadDecision({ count: 2, lastAt: 1_000 }, 1_000 + 11 * 60_000).allow, true, '窗口过期重新计数');
eq(parseAutoReloadState('坏数据'), null, '坏计数忽略');
eq(cacheBustUrl('https://example.com/app/?x=1', 42), 'https://example.com/app/?x=1&_v=42', '穿透缓存参数');
ok(describeBootFailure('runtime', 'wire-abc.js', new BootTimeoutError(60_000)).includes('载入书写模块'), '失败说明含阶段');
ok(describeBootFailure('runtime', 'https://x/assets/wire-abc.js').includes('wire-abc.js'), '失败说明含文件名');
ok(describeBootFailure('home').includes('存档没有被动过'), '失败说明安抚存档');

// ---- 源码口径：三计时统一、engine 延后、预载清单 ----
const indexHtml = read('index.html');
const mainTs = read('src/main.ts');
const homeTs = read('src/home.ts');
const viteConfig = read('vite.config.ts');
ok(indexHtml.includes(`FAIL_MS = ${BOOT_FAIL_MS}`), 'index.html 与 bootResilience 判失败门槛一致');
ok(indexHtml.includes(`RETRY_AT = [${ENTRY_RETRY_AT_MS.join(', ')}]`), 'index.html 与 bootResilience 重试时刻一致');
ok(!indexHtml.includes('12000'), 'index.html 无 12 秒误判');
ok(indexHtml.includes('zz-boot-loading') && indexHtml.includes('已等待'), '骨架报已等待秒数');
ok(indexHtml.includes('__zzBootChunks') && indexHtml.includes('modulepreload'), '条件预载接线');
ok(indexHtml.includes("cache: 'reload'"), '重试刷坏 chunk 缓存');
ok(!mainTs.includes('20000'), 'main 无 20 秒 import 误判超时');
ok(mainTs.includes('importWithRetry') && mainTs.includes('tryAutoReload'), 'main 自动重试+限次刷新');
ok(mainTs.includes('requestIdleCallback') && mainTs.includes('scheduleModelPrefetch'), 'engine 延后到挂载后 idle');
eq((mainTs.match(/void prepareModel\(\)/g) || []).length, 1, 'prepareModel 只在 idle 预取里调，不抢首屏');
ok(mainTs.includes('__zzBooted'), '入口二次执行单飞守卫');
ok(!homeTs.includes('15000'), 'home 无 15 秒误判钮');
ok(homeTs.includes('已等待') && homeTs.includes('describeBootFailure'), 'home 报秒数且失败带原因');
ok(viteConfig.includes('boot-preload') && viteConfig.includes('__zzBootChunks'), '构建注入预载清单');
ok(viteConfig.includes("engine|genres"), 'engine/genres 不进预载清单');

// ---- 内联看门狗时序模拟（假 DOM + 可控时钟） ----
function runWatchdog({ hasSave = true, observer = false } = {}) {
  const script = indexHtml.match(/<script>([\s\S]*?)<\/script>/)[1];
  let now = 1_000_000;
  const created = [], headLinks = [], bodyChildren = [], fetches = [];
  let tick = null, errorHandler = null;
  const app = { childElementCount: 0 };
  const entry = { src: 'https://example.com/assets/index-abc123.js' };
  const makeEl = tag => {
    const el = {
      tag, children: [], style: {}, textContent: '', id: '', rel: '', as: '', href: '', src: '', type: '',
      setAttribute() {}, append(...kids) { el.children.push(...kids); },
      appendChild(kid) { el.children.push(kid); return kid; },
      remove() { el.removed = true; },
    };
    created.push(el);
    return el;
  };
  const sandbox = {
    console, URL,
    Date: { now: () => now },
    setInterval: cb => { tick = cb; return 1; },
    fetch: (url, opts) => { fetches.push([url, opts]); return Promise.resolve({}); },
    localStorage: { getItem: key => (hasSave && key === 'wanshi.saves.v1' ? '{}' : null) },
    sessionStorage: { removeItem() {} },
    location: { href: 'https://example.com/', replace() {} },
    PerformanceObserver: class { observe() {} },
    document: {
      head: { appendChild: el => headLinks.push(el) },
      body: { appendChild: el => bodyChildren.push(el) },
      createElement: makeEl,
      getElementById: id => (id === 'app' ? app : null),
      querySelector: () => entry,
    },
  };
  const life={};
  if (observer) {
    sandbox.MutationObserver = class {
      constructor(cb){life.fire=cb}
      observe(root,opts){life.root=root;life.childList=opts.childList}
      disconnect(){life.retired=true}
    }
    sandbox.clearInterval = token=>{life.cancelled=token};
    sandbox.PerformanceObserver = class {
      observe(){} disconnect(){life.progress=true}
    };
    sandbox.removeEventListener=(name,cb)=>{life.errors=name==='error' && cb===errorHandler;};
  }
  sandbox.window = sandbox;
  sandbox.window.__zzBootChunks = {
    runtime: ['./assets/runtime-x.js', './assets/wire-x.js', './assets/runtime-x.css'],
    home: ['./assets/home-x.js'],
  };
  sandbox.window.addEventListener = (name, handler) => { if (name === 'error') errorHandler = handler; };
  vm.createContext(sandbox);
  vm.runInContext(script, sandbox);
  return {
    sandbox, app, created, headLinks, bodyChildren, fetches, life,
    advance(ms) { now += ms; tick(); },
    fireError(url) { errorHandler({ target: { src: url } }); },
    box: () => bodyChildren.find(el => el.id === 'zz-boot-loading'),
  };
}

{
  // 老用户：预载 runtime 链；12 秒无失败钮；18 秒自动重试入口；心跳后不判失败；挂载撤骨架。
  const sim = runWatchdog({ hasSave: true });
  assert.deepEqual(sim.headLinks.map(l => l.href),
    ['./assets/runtime-x.js', './assets/wire-x.js', './assets/runtime-x.css']); cases++;
  eq(sim.headLinks[0].rel, 'modulepreload', 'JS 走 modulepreload');
  eq(sim.headLinks[2].rel, 'preload', 'CSS 走 preload style');
  const box = sim.box();
  ok(box, '骨架已挂到 #app 外');
  ok(box.children[1].textContent.includes('正在载入界面程序'), '骨架报真实阶段');
  sim.advance(12_000);
  eq(box.children.length, 3, '12 秒不出现失败钮');
  ok(box.children[2].textContent.includes('已等待 12 秒'), '骨架报已等待秒数');
  sim.advance(6_000);
  await new Promise(resolve => setTimeout(resolve, 0));
  eq(sim.fetches.length, 1, '18 秒自动重试先刷缓存');
  eq(sim.fetches[0][1].cache, 'reload', '刷缓存用 cache:reload');
  ok(sim.bodyChildren.some(el => el.type === 'module' && el.src.includes('_r=1')), '穿透缓存重注入入口');
  sim.sandbox.__zzBoot.stage = 'runtime';
  for (let elapsed = 18_000; elapsed < 78_000; elapsed += 10_000) {
    sim.sandbox.__zzBoot.heartbeat = 1_000_000 + elapsed + 10_000;
    sim.advance(10_000);
  }
  sim.advance(500);
  eq(box.children.length, 3, '心跳新鲜时 78 秒也不判失败');
  ok(box.children[1].textContent.includes('书写模块'), '阶段跟随 main 打点');
  sim.app.childElementCount = 1;
  sim.advance(500);
  eq(box.removed, true, '挂载后撤骨架');
}
{
  // 新用户预载 home 链；入口明确报错提前重试；真失败说清文件与秒数。
  const sim = runWatchdog({ hasSave: false });
  assert.deepEqual(sim.headLinks.map(l => l.href), ['./assets/home-x.js']); cases++;
  sim.fireError('https://example.com/assets/index-abc123.js');
  sim.advance(3_000);
  await new Promise(resolve => setTimeout(resolve, 0));
  eq(sim.fetches.length, 1, '入口报错 3 秒提前重试');
  sim.fireError('https://example.com/assets/index-abc123.js');
  sim.advance(73_000);
  const box = sim.box();
  eq(box.children.length, 4, '等满 75 秒且报错才给重试钮');
  ok(box.children[2].textContent.includes('index-abc123.js'), '真失败说清卡住的文件');
  ok(box.children[2].textContent.includes('76 秒'), '真失败说清已等待秒数');
  eq(box.children[3].textContent, '轻点重试', '真失败才给重试钮');
}

{
  const sim = runWatchdog({observer:true});
  const box=sim.box();
  eq(sim.life.root,sim.app,'只观察正式挂载容器');
  eq(sim.life.childList,true,'只响应子节点变更');
  sim.life.fire();
  ok(!box.removed && !sim.life.retired,'仅文字/注释时不提前移除');
  sim.app.childElementCount=1;
  sim.life.fire();
  eq(box.removed,true,'不等下一次轮询即可露出第一帧');
  eq(sim.life.cancelled,1,'挂载后停止轮询');
  ok(sim.life.retired && sim.life.progress && sim.life.errors,'释放挂载、资源和错误监听');
  sim.advance(91_000);
  eq(sim.fetches.length,0,'迟到回调不触发自动重试');
}

console.log(`boot-watchdog PASS (${cases} cases)`);
