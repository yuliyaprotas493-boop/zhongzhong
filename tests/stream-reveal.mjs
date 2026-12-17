// node tests/stream-reveal.mjs — 流式显字纯逻辑：grapheme 切分、追赶速率、单时钟停帧。
import assert from 'node:assert/strict';
import {
  graphemeBoundaries, graphemeBoundariesFallback, sliceGraphemes, countGraphemes,
  revealTargetRate, smoothRevealRate, MotionClock, streamGlowStyle, REVEAL_TAIL_GRAPHEMES,
  REVEAL_MIN_RATE, REVEAL_MAX_RATE, REVEAL_SETTLE_MS, STREAM_GLOW_COLORS,
} from '../src/wanshi/ui/streamReveal.ts';

let checks = 0;
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); checks++; };

/* grapheme：组合符 / 变体选择符 / ZWJ / 肤色 / 旗帜 / 键帽 永不拆簇 */
for (const [text, clusters] of [
  ['你好世界', ['你', '好', '世', '界']],
  ['e\u0301x', ['e\u0301', 'x']], // 组合重音
  ['❤️好', ['❤️', '好']], // 变体选择符
  ['👩🏽‍💻码', ['👩🏽‍💻', '码']], // 肤色 + ZWJ
  ['👨‍👩‍👧‍👦家', ['👨‍👩‍👧‍👦', '家']], // ZWJ 链
  ['🇨🇳🇯🇵', ['🇨🇳', '🇯🇵']], // 区域指示符对
  ['1️⃣2', ['1️⃣', '2']], // 键帽
  ['a\r\nb', ['a', '\r\n', 'b']],
  ['', []],
]) {
  for (const boundaries of [graphemeBoundaries(text), graphemeBoundariesFallback(text)]) {
    eq(boundaries.length, clusters.length, JSON.stringify(text));
    clusters.forEach((cluster, i) => eq(sliceGraphemes(text, boundaries, i, i + 1), cluster));
    eq(sliceGraphemes(text, boundaries, 0), text);
  }
  eq(countGraphemes(text), clusters.length);
}

/* 缓冲平滑定版：目标速率 clamp(积压/0.55,55,360)，指数平滑 dt/180 */
eq(revealTargetRate(0, false), 0);
eq(revealTargetRate(10, false), REVEAL_MIN_RATE);
eq(REVEAL_MIN_RATE, 55); eq(REVEAL_MAX_RATE, 360);
assert.ok(Math.abs(revealTargetRate(110, false) - 200) < 1e-9); checks++;
eq(revealTargetRate(10000, false), 360);
assert.ok(revealTargetRate(700, true) >= 2000 - 1); checks++; // 流结束约0.35s排空
eq(smoothRevealRate(90, 90, 16), 90);
assert.ok(smoothRevealRate(90, 360, 16) > 90 && smoothRevealRate(90, 360, 16) < 120); checks++; // 不跳帧
assert.ok(Math.abs(smoothRevealRate(90, 360, 180) - 360) < 1e-9); checks++;
/* 阵发模拟：积压忽大忽小，速率连续变化不跳变 */
{ let rate = 90, prev = rate;
  for (const backlog of [90, 82, 8, 68, 5, 110, 12, 90, 0]) {
    rate = smoothRevealRate(rate, revealTargetRate(backlog, false), 16);
    assert.ok(Math.abs(rate - prev) < 30, `rate jump ${prev}->${rate}`); checks++; prev = rate;
  } }
/* 流光渐变融合定版参数 */
eq(REVEAL_TAIL_GRAPHEMES, 44);
eq(REVEAL_SETTLE_MS, 1400);
eq([...STREAM_GLOW_COLORS], ['#2e3340', '#e0509a', '#4fc3e8', '#a06ae0']);
eq(streamGlowStyle(0, 0, 0).opacity, '0.5');
assert.ok(streamGlowStyle(0, 0, 0).background.includes('color-mix(in oklab, currentColor 18%, #2e3340)')); checks++;
assert.ok(streamGlowStyle(0, 0, 0).background.includes('#e0509a')); checks++;
assert.ok(streamGlowStyle(0, 0, 0).background.includes('#4fc3e8')); checks++;
assert.ok(streamGlowStyle(0, 0, 0).background.includes('#a06ae0')); checks++;
eq(streamGlowStyle(0, 0, 0).backgroundSize, '240% 100%');
eq(streamGlowStyle(0, 0, 0).backgroundClip, 'text');
eq(streamGlowStyle(0, 0, 0).WebkitTextFillColor, 'transparent');
/* 墨色占比随沉实 18%→100%：700ms 时 p=0.5，mix=18+0.25*82=39（四舍五入38/39） */
assert.ok(/currentColor 3[89]%/.test(streamGlowStyle(700, 0, 0).background)); checks++;
assert.ok(parseFloat(streamGlowStyle(700, 0, 0).opacity) > 0.75); checks++;
eq(streamGlowStyle(1400, 0, 0), {}); // 沉实后空样式合并普通文本
eq(streamGlowStyle(5000, 3, 9999), {});
/* 颜色流动：位置随时间与字序变化 */
assert.ok(streamGlowStyle(100, 0, 0).backgroundPosition !== streamGlowStyle(100, 0, 1200).backgroundPosition); checks++;
assert.ok(streamGlowStyle(100, 0, 0).backgroundPosition !== streamGlowStyle(100, 5, 0).backgroundPosition); checks++;

/* 单时钟：单 rAF、20s 空闲停帧、hidden 停、wake 重启、无订阅者停 */
function fakeEnv() {
  let now = 0, seq = 0, hidden = false;
  const pending = new Map();
  return {
    env: {
      now: () => now,
      raf: cb => { pending.set(++seq, cb); return seq; },
      cancel: id => pending.delete(id),
      isHidden: () => hidden,
    },
    pending,
    setHidden(v) { hidden = v; },
    frame(t) { now = t; const cbs = [...pending.values()]; pending.clear(); for (const cb of cbs) cb(t); },
    setNow(t) { now = t; },
  };
}
{
  const f = fakeEnv();
  const clock = new MotionClock(f.env, 20_000);
  let ticksA = 0, ticksB = 0, idle = 0;
  clock.onIdle(() => idle++);
  const offA = clock.subscribe(() => { ticksA++; return true; });
  const offB = clock.subscribe(() => { ticksB++; return true; });
  eq(f.pending.size, 1); // 两个订阅者只请求一帧
  f.frame(16); f.frame(32);
  eq([ticksA, ticksB], [2, 2]);
  eq(f.pending.size, 1);
  // 20 秒无 wake：到点停帧，不再请求
  f.frame(20_000);
  eq(clock.running, false);
  eq(f.pending.size, 0);
  assert.ok(idle >= 1); checks++;
  // wake 重启
  f.setNow(25_000); clock.wake();
  eq(f.pending.size, 1);
  f.frame(25_016);
  eq(ticksA, 4); // 16/32 两帧 + 20s 到点一帧 + 重启一帧
  // hidden：循环内自停且不请求新帧；hidden 时 wake 不请求
  f.setHidden(true);
  f.frame(25_032);
  eq(f.pending.size, 0);
  clock.wake();
  eq(f.pending.size, 0);
  f.setHidden(false); clock.wake();
  eq(f.pending.size, 1);
  // 全部退订立即停
  offA(); offB();
  eq(f.pending.size, 0);
  eq(clock.running, false);
}
{
  // 订阅者返回 false（没活了）立即停帧
  const f = fakeEnv();
  const clock = new MotionClock(f.env);
  clock.subscribe(() => false);
  f.frame(16);
  eq(f.pending.size, 0);
  eq(clock.running, false);
}

console.log('stream-reveal checks:', checks);
