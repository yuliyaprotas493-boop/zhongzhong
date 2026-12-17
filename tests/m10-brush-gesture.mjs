// No fixture business data: the rectangle is in a 100×80 SVG beneath a
// rotated, scaled and translated CTM. Run with node tests/m10-brush-gesture.mjs.
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { createSceneBrush } from '../src/wanshi/genui/primitives/sceneBrush.ts';

const doc = new EventTarget(), page = doc.defaultView = new EventTarget();
const frames = new Map(), captures = new Set(), writes = [];
let tick = 10, seq = 0, reads = 0, enabled = false, inert = false, fail = false;
globalThis.requestAnimationFrame = f => { frames.set(seq, f); return seq++; };
globalThis.cancelAnimationFrame = n => frames.delete(n);
const paint = () => { const batch = [...frames.values()]; frames.clear(); batch.forEach(f => f(0)); };
const initial = [2, 3, 30, 40];
let state = initial.slice();
const inverse = { a: .3, b: -.1, c: .1, d: .3, e: -11.7, f: -.1 }; // (35, 12) + (3x−y, x+3y)
let matrix = inverse;
function node() {
  return {
    isConnected: true, ownerDocument: doc, closest: () => inert ? {} : null,
    getScreenCTM() { reads++; return { inverse() { if (!matrix) throw Error(); return matrix; } }; },
    setPointerCapture(id) { if (fail) throw Error(); captures.add(id); },
    hasPointerCapture(id) { return captures.has(id); },
    releasePointerCapture(id) { captures.delete(id); },
  };
}
let target = node();
const brush = createSceneBrush(() => enabled, () => state.slice(), box => {
  assert.ok(enabled && !inert && target.isConnected);
  const [l, t, r, b] = box;
  assert.ok(box.length === 4 && box.every(Number.isInteger) && 0 <= l && l < r && r <= 100 && 0 <= t && t < b && b <= 80);
  state = box.slice();
  writes.push(state);
});
assert.equal(brush.layer(), null);
enabled = true;
const props = brush.layer().props;
assert.equal(props.class, 'g-scene-brush-target');
assert.equal(props.style.touchAction, 'none');
function fire(name, x, y, overrides = {}) {
  let stops = 0;
  const e = { currentTarget: target, pointerId: 7, button: 0, isPrimary: true, timeStamp: ++tick,
    clientX: 35 + 3*x - y, clientY: 12 + x + 3*y, cancelable: true,
    preventDefault() {}, stopPropagation() { stops++; }, ...overrides };
  props['on' + name](e);
  return stops;
}
const down = (...a) => fire('Pointerdown', ...a);
const move = (...a) => fire('Pointermove', ...a);
const up = (...a) => fire('Pointerup', ...a);
function clean() {
  assert.equal(brush.drawing(), false);
  assert.equal(captures.size + frames.size, 0);
  for (const k of ['pointerdown', 'visibilitychange', 'keydown', 'blur', 'pagehide'])
    assert.equal(getEventListeners(doc, k).length + getEventListeners(page, k).length, 0, k);
}
function event(where, name, fields) {
  const e = new Event(name);
  for (const [k, v] of Object.entries(fields || {})) Object.defineProperty(e, k, { value: v });
  where.dispatchEvent(e);
}
for (const [x, y] of [[-.001, 0], [100.001, 20], [51, -.001], [20, 80.001], [NaN, 1], [1, Infinity]]) {
  assert.equal(down(x, y), 0);
  clean();
}
for (const m of [null, { ...inverse, a: NaN }, { ...inverse, a: 0, c: 0 }]) {
  matrix = m; down(10, 12); clean();
}
matrix = inverse;
for (const invalid of [[1, 2, 1, 3], [0, 0, 10.1, 80], [0, 0, 10, 81], [0, 0, 10], [0, NaN, 10, 30]]) {
  state = invalid; down(10, 12); clean();
}
state = initial.slice();
for (const p of [{ button: 2 }, { isPrimary: false }]) { down(3, 4, p); clean(); }
inert = true; down(3, 4); clean(); inert = false;
fail = true; down(3, 4); clean(); fail = false;
target.isConnected = false; down(3, 4); clean(); target.isConnected = true;
for (const [x, y] of [[10, 10], [10.55, 10.55], [10, 70], [90, 10]]) {
  down(10, 10); move(x, y); paint(); up(x, y); clean();
}
assert.deepEqual(writes, []);

const meter = reads;
down(100, 80);
for (let i = 0; i < 90; i++) move(98-i, 70-i*.5);
assert.equal(frames.size, 1); assert.equal(writes.length, 0);
paint(); assert.deepEqual(writes, [[9, 26, 100, 80]]);
move(9, 26); paint(); assert.equal(writes.length, 1);
move(4, 3); up(-12, -2); clean(); assert.equal(reads, meter + 1);
assert.deepEqual(state, [0, 0, 100, 80]);
down(0, 80); up(300, 4); clean(); assert.deepEqual(state, [0, 4, 100, 80]);

function draft() {
  state = initial.slice(); down(20, 50); move(40, 22); paint();
  assert.deepEqual(state, [20, 22, 40, 50]);
  move(33, 56);
  return [...frames.values()][0];
}
for (const interrupt of [
  () => brush.cancel(), () => up(20, 78), () => up(21, 50), () => up(20, 50),
  () => fire('Pointercancel'), () => fire('Lostpointercapture'), () => move(NaN, 1),
  () => event(page, 'blur'), () => event(page, 'pagehide'), () => event(doc, 'visibilitychange'),
  () => event(doc, 'keydown', { key: 'Escape' }),
  () => down(20, 12, { pointerId: 8, isPrimary: false }),
  () => event(doc, 'pointerdown', { pointerId: 9, timeStamp: ++tick }),
]) {
  const late = draft(), count = writes.length;
  interrupt(); clean(); late(); up(40, 40);
  assert.equal(writes.length, count + 1);
  assert.deepEqual(state, initial);
}
const staleNode = target, late = draft(), oldStamp = tick;
brush.cancel(); target = node(); down(4, 7); move(18, 35);
late(); assert.equal(frames.size, 1);
for (const fields of [{ currentTarget: staleNode }, { timeStamp: oldStamp }, { pointerId: 61 }]) {
  move(55, 22, fields); up(94, 70, fields); fire('Lostpointercapture', 10, 10, fields);
}
props.onVnodeBeforeUnmount({ el: staleNode });
assert.ok(brush.drawing()); paint(); assert.deepEqual(state, [4, 7, 18, 35]);
up(0, 0); clean(); assert.deepEqual(state, [0, 0, 4, 7]);

draft(); state = [6, 8, 11, 13]; paint(); clean(); assert.deepEqual(state, [6, 8, 11, 13]);
draft(); enabled = false; assert.equal(brush.layer(), null); clean(); enabled = true;
draft(); inert = true; paint(); clean(); inert = false;
draft(); target.isConnected = false; up(90, 32); clean(); target.isConnected = true;
draft(); props.onVnodeBeforeUnmount({ el: target }); clean();

// Fixed seed; exercise every orientation, opposite corners and clipped ends.
let seed = 171;
const random = n => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) % n;
for (let i = 0; i < 2048; i++) {
  const a = random(101), b = random(81), c = random(171) - 35, d = random(141) - 30;
  const x = Math.max(0, Math.min(100, c)), y = Math.max(0, Math.min(80, d));
  const before = state.slice();
  down(a, b); up(c, d);
  const expected = a === x || b === y ? before : [Math.min(a,x), Math.min(b,y), Math.max(a,x), Math.max(b,y)];
  assert.deepEqual(state, expected); clean();
}
const afterDispose = draft(), count = writes.length;
brush.dispose(); brush.dispose(); clean();
afterDispose(); down(2, 2); up(8, 9); clean();
assert.equal(writes.length, count); assert.equal(brush.layer(), null);
console.log('PASS: 2048 transformed/clipped boxes, 90 moves/one frame, 13 rollback paths, stale ids, disabled, replaced and retired owners');
