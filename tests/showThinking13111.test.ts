// v1.3.111：中断卡片下加「他刚才在想什么」折叠区，露思考末尾约 1500 字。
// 来源 ①：引擎随 onError 把尾巴交过来，界面按组记下来；诊断页本身不动，正常出正文的轮次不动。
// 只测 App.vue 源码里有没有这处折叠区、条件对不对，不挂载整个 App.vue。
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../src/wanshi/App.vue', import.meta.url), 'utf8');

test('中断卡片：折叠区在重试按钮后，标题是「他刚才在想什么」，默认收起', () => {
  const idx = app.indexOf('他刚才在想什么');
  expect(idx).toBeGreaterThan(-1);
  const detailsOpen = app.lastIndexOf('<details', idx);
  expect(detailsOpen).toBeGreaterThan(-1);
  // 标签占一整行（行里有个 =>，不能按第一个 > 截）；取整行核对。
  const tag = app.slice(detailsOpen, app.indexOf('\n', detailsOpen));
  expect(tag).toContain('v-if="interruptedReasoningTail.has(g.id) && g.blocks.some(b => b.type === \'error\')"');
  expect(tag).not.toContain('open');
  expect(detailsOpen).toBeGreaterThan(app.indexOf('重试本轮'));
});

test('中断卡片：折叠区只在中断卡片上出现（组里有思考尾巴 + 组里有 error 块）', () => {
  // 正常出正文的轮次组里是正文块，没有 error 块，折叠区不出现；重试开跑时 setTurnParser
  // 把组块换成新的，error 块没了折叠区跟着消失，不会挂在成功轮上。
  expect(app).toContain('v-if="interruptedReasoningTail.has(g.id) && g.blocks.some(b => b.type === \'error\')"');
});

test('中断卡片：有尾巴显示尾巴，没尾巴显示「这轮没留下思考记录」', () => {
  expect(app).toContain('{{ interruptedReasoningTail.get(g.id) }}');
  expect(app).toContain('这轮没留下思考记录');
});

test('中断卡片：onError 把引擎交过来的尾巴按组记下来', () => {
  expect(app).toContain('interruptedReasoningTail.value.set(gid, detail.reasoningTail)');
  expect(app).toContain('detail?.reasoningTail !== undefined');
});

test('中断卡片：引擎六处熔断/超时报错都带尾巴', () => {
  const engine = readFileSync(new URL('../src/wanshi/core/engine.ts', import.meta.url), 'utf8');
  expect(engine).toContain('const reasoningTail = attemptReasoningText.slice(-1500);');
  for (const text of [
    '连续多圈没有推进，已停止，本轮未保存。',
    '本圈工具调用过多，已停止，本轮未保存。',
    '这一圈想得太久了，还没写出正文，已自动停止。本轮未保存，点一下重新发就行。',
    '这一轮已经超过 6 分钟还没写完，已自动停止。本轮未保存，点一下重新发就行。',
    '接口超过 120 秒没有任何回应，已自动停止。本轮未保存。',
  ]) {
    expect(engine).toContain(text);
  }
  expect(engine).toContain('onError(text: string, detail?: EngineErrorDetail): void;');
});
