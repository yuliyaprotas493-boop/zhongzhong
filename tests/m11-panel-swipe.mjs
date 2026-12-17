// Native TouchEvents through Vue's real passive event binding; layout and
// viewport coordinates are synthetic here, not browser or device evidence.
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createPanelSwipe } from '../src/wanshi/genui/primitives/panelSwipe.ts';

const dom = new JSDOM('<main id="app"></main><aside id="outside">不在面板</aside>', { pretendToBeVisual: true });
const page = dom.window, doc = page.document;
Object.assign(globalThis, { window: page, document: doc, Element: page.Element, SVGElement: page.SVGElement });
const { createApp, h, nextTick, ref } = await import('vue');
const viewport = Object.assign(new page.EventTarget(), { offsetLeft: 0, width: 390, scale: 1 });
Object.defineProperty(page, 'visualViewport', { value: viewport });
const activeListeners = new Set();
const watch = new Set(['touchstart', 'selectionchange', 'visibilitychange', 'scroll', 'blur', 'pagehide', 'resize']);
for (const target of [doc, page, viewport]) {
  const add = target.addEventListener, remove = target.removeEventListener, local = new Map();
  target.addEventListener = function (name, fn, options) {
    if (watch.has(name)) {
      const token = [target, name, fn, options?.capture === true];
      local.set(fn + name + token[3], token); activeListeners.add(token);
    }
    add.call(this, name, fn, options);
  };
  target.removeEventListener = function (name, fn, options) {
    const key = fn + name + (options?.capture === true);
    activeListeners.delete(local.get(key)); local.delete(key);
    remove.call(this, name, fn, options);
  };
}
const swipe = createPanelSwipe(), nest = createPanelSwipe();
const index = ref(1), count = ref(3), insideIndex = ref(0), on = ref(true), inner = ref(false), show = ref(true);
const prose = ref('正文'), output = [];
const panelClass = 'g-switch-panel';
const inert = ref(false);
const app = createApp({ render: () => h('div', { id: 'scroll-host' }, !show.value ? [] : [
  h('div', { class: panelClass, id: 'panel', inert: inert.value || undefined,
    ...(on.value ? swipe.bindings(index.value, count.value, n => { output.push(['outer', n]); index.value = n; }) : {}) },
  [
    h('p', { id: 'text' }, prose.value),
    h('img', { id: 'img', alt: '普通图片' }),
    h('button', { id: 'button' }, [h('span', { id: 'button-copy' }, '真实按钮')]),
    h('a', { id: 'link', href: '#ok' }, '链接'),
    h('input', { id: 'field' }),
    h('div', { id: 'editor', contenteditable: 'true' }, '可编辑正文'),
    h('label', { id: 'label', for: 'field' }, '字段标签'),
    h('div', { id: 'role', role: 'slider' }, '拖动'),
    h('canvas', { id: 'canvas' }),
    h('svg', { class: 'g-scene-view' }, [h('rect', { id: 'scene' })]),
    h('table', [h('tbody', [h('tr', [h('td', { id: 'table' }, '表格')])])]),
    h('div', { class: 'g-page-rail' }, [h('p', { id: 'rail' }, '原生滚动')]),
    h('div', { id: 'generic-scroll', style: { overflowX: 'auto' } }, [h('p', { id: 'overflow' }, '局部宽栏')]),
    h('div', { class: panelClass, id: 'inner', ...(inner.value ? nest.bindings(insideIndex.value, 2, n => {
      output.push(['inner', n]); insideIndex.value = n;
    }) : {}) }, [h('p', { id: 'inner-text' }, '内层切换')]),
  ]),
]) });
app.mount('#app');
const $ = id => doc.getElementById(id);
const rect = (left = 0, right = 390) => ({ x: left, y: 60, left, right, top: 60, bottom: 440, width: right - left, height: 380 });
function sizes() {
  $('panel').getBoundingClientRect = () => rect();
  $('inner').getBoundingClientRect = () => rect(40, 350);
  Object.defineProperties($('generic-scroll'), { scrollWidth: { value: 680 }, clientWidth: { value: 300 } });
}
sizes();
let hit, clock = 2000;
doc.elementFromPoint = () => hit || $('text');
const t = (x, y, identifier = 7) => ({ clientX: x, clientY: y, identifier });
function fire(target, type, contact, stamp = (clock += 36), others = []) {
  const end = type === 'touchend' || type === 'touchcancel';
  const e = new page.TouchEvent(type, {
    cancelable: true, bubbles: true, touches: end ? others : [contact, ...others], changedTouches: [contact],
  });
  Object.defineProperty(e, 'timeStamp', { value: stamp });
  let prevent = 0, stopped = 0;
  e.preventDefault = () => { prevent++; };
  e.stopPropagation = () => { stopped++; };
  (typeof target === 'string' ? $(target) : target).dispatchEvent(e);
  assert.equal(prevent + stopped, 0, 'do not intercept native interaction');
}
const start = (id = 'text', touch = t(300, 200)) => fire(id, 'touchstart', touch);
const move = (id = 'text', touch = t(211, 201)) => fire(id, 'touchmove', touch);
const end = (id = 'text', touch = t(151, 204)) => fire(id, 'touchend', touch);
const swipeLeft = (id = 'text') => { start(id); move(id); end(id); };
async function reject(label, attempt) {
  const snapshot = output.length;
  await attempt(); await nextTick();
  assert.equal(output.length, snapshot, label); rejectionCases++;
}
async function pick(i) { index.value = i; await nextTick(); }
const events = []; let rejectionCases = 0;
doc.addEventListener('touchend', () => events.push('end'), { passive: true });
doc.addEventListener('click', () => events.push('click'));

const probe = createPanelSwipe();
for (const [i, c] of [[0, 0], [0, 1], [0, 9], [-1, 3], [3, 3], [1.2, 3], [0, NaN]]) {
  assert.deepEqual(probe.bindings(i, c, assert.fail), {});
}
const handlers = probe.bindings(0, 8, assert.fail);
assert.equal(handlers, probe.bindings(0, 8, assert.fail));
assert.ok(Object.keys(handlers).filter(k => k.startsWith('onTouch')).every(k => k.endsWith('Passive')));

start(); move(); prose.value += '；后文流式到达'; await nextTick(); end(); await nextTick();
assert.deepEqual(output, [['outer', 2]]);
await reject('last panel/no loop', () => swipeLeft());
start('img', t(91, 220)); move('img', t(193, 220)); end('img', t(310, 221)); await nextTick();
assert.equal(index.value, 1);
hit = $('inner-text');
await reject('unbound nested switcher', () => swipeLeft('inner-text'));
inner.value = true; await nextTick();
swipeLeft('inner-text'); await nextTick();
assert.deepEqual(output.at(-1), ['inner', 1]); assert.equal(index.value, 1);
hit = undefined;

for (const id of ['button-copy', 'link', 'field', 'editor', 'label', 'role', 'canvas', 'scene', 'table', 'rail', 'overflow']) {
  await reject(id, () => swipeLeft(id));
}
const outer = $('scroll-host');
outer.style.overflowX = 'auto';
Object.defineProperties(outer, { scrollWidth:{ value: 650, configurable: true }, clientWidth:{ value: 390 } });
await reject('wrapping rail', () => swipeLeft());
outer.style.overflowX = '';
$('field').focus();
await reject('do not drop active editor', () => swipeLeft());
assert.equal(doc.activeElement, $('field')); $('field').blur();
const selection = page.getSelection(), range = doc.createRange();
selection.removeAllRanges(); range.selectNodeContents($('text')); selection.addRange(range); assert.equal(selection.isCollapsed, false);
await reject('existing text selection', () => swipeLeft());
selection.removeAllRanges();
await reject('text selected in progress', () => { start(); move(); selection.addRange(range); end(); });
selection.removeAllRanges();
for (const x of [1, 24, 366, 389]) await reject('system edge ' + x, () => {
  start('text', t(x, 200)); move(); end();
});
viewport.scale = 1.3;
await reject('zoomed viewport', () => swipeLeft());
viewport.scale = 1;
await reject('tap', () => { start(); end('text', t(300, 200)); });
await reject('small travel', () => { start(); move('text', t(274, 200)); end('text', t(271, 200)); });
await reject('no sampled horizontal movement', () => { start(); end(); });
await reject('vertical first', () => { start(); move('text', t(300, 215)); move(); end(); });
await reject('diagonal', () => { start(); move('text', t(230, 237)); end('text', t(190, 240)); });
await reject('rounded trip', () => { start(); move(); move('text', t(323, 201)); end(); });
await reject('left bounds then reentry', () => { start(); move('text', t(270, 448)); move(); end(); });
await reject('different panel at release', () => { start(); move(); hit = $('outside'); end(); hit = undefined; });
await reject('long press', () => { start(); clock += 521; move(); end(); });
await reject('native cancelled gesture', () => { start(); move(); fire('text', 'touchcancel', t(200, 201)); end(); });
await reject('viewport blur', () => { start(); move(); page.dispatchEvent(new page.Event('blur')); end(); });
await reject('pagehide', () => { start(); move(); page.dispatchEvent(new page.Event('pagehide')); end(); });
await reject('viewport size changed', () => { start(); move(); viewport.dispatchEvent(new page.Event('resize')); end(); });
await reject('actual scroll on panel ancestor', () => { start(); move(); outer.scrollTop = 7; end(); outer.scrollTop = 0; });
await reject('actual page moved', () => {
  start(); move();
  Object.defineProperty(page, 'scrollY', { value: 1, configurable: true }); end();
  Object.defineProperty(page, 'scrollY', { value: 0, configurable: true });
});
await reject('page scrolled then returned between touch samples', () => {
  start(); move(); doc.dispatchEvent(new page.Event('scroll')); end();
});
await reject('two touches on start', () => {
  fire('text', 'touchstart', t(300,200), clock += 30, [t(290,200,9)]); move(); end();
});
await reject('second finger outside panel', () => {
  start(); move(); fire('outside', 'touchstart', t(65, 201,9), clock += 40, [t(211,201)]); end();
});
await reject('external tab change, then back', async () => {
  start(); move(); await pick(0); await pick(1); end();
});
await reject('count invalidated', async () => {
  start(); move(); count.value = 1; await nextTick(); end(); count.value = 3; await nextTick();
});
await reject('inert while finger held', async () => { start(); move(); inert.value = true; await nextTick(); end(); inert.value = false; });
await nextTick();
await reject('disabled', async () => {
  start(); move(); swipe.cancel(); on.value = false; await nextTick(); end(); swipeLeft(); on.value = true; await nextTick();
});
await reject('unmounted', async () => {
  start(); move(); const old = $('text'); show.value = false; await nextTick(); end(old);
  show.value = true; await nextTick(); sizes(); end();
});
await reject('first panel/no loop', async () => {
  await pick(0); start('text',t(95,220)); move('text',t(168,220)); end('text',t(301,220));
});
await pick(1);
const oldStamp = clock;
start(); fire('text','touchend',t(100,200),oldStamp); move(); end(); end(); await nextTick();
assert.equal(index.value, 2); assert.equal(output.length, 4);
assert.ok(events.length > 30 && !events.includes('click'));
await pick(1);
start();
for(let k=1;k<=12;k++){clock+=32;move('text',t(300-13*k,202));}
end('text',t(144,202));await nextTick();
assert.equal(index.value,2);assert.equal(output.length,5);
await pick(1);
await reject('pause halfway across',()=>{start();move();clock+=450;end();});
await reject('excessive total duration',()=>{start();for(let k=1;k<=12;k++){clock+=105;move('text',t(300-12*k,204));}end();});
start(); move();
assert.equal(activeListeners.size, 9, 'one active listener set for an accepted gesture');
app.unmount();
assert.equal(activeListeners.size, 0, 'zero surviving listeners after unmount');
dom.window.close();
console.log('PASS: five single-step switches (including slow continuous motion), ' + rejectionCases + ' rejection cases, nested ownership, selected text, native passive propagation, stale/duplicate release; Vue/jsdom');
