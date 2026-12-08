import { expect, test } from 'bun:test';
import { parse as parseSfc } from '@vue/compiler-sfc';
import { compile, createSSRApp, toRaw } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { BlockParser, newCtx } from '../src/wanshi/protocol/parser';
import { newGameState, type GameState } from '../src/wanshi/types';

function parse(state: GameState, text: string, turn?: number) {
  const ctx = newCtx(state, turn);
  new BlockParser(ctx).push(text, true);
  return toRaw(ctx.blocks);
}

test('账目跨正文、章节和结算仍只用一个默认收起的记账组', () => {
  const state = newGameState();
  const blocks = parse(state, [
    '[账] @1 收 2 下品灵石 :: 卖药',
    '她收好药箱。',
    '[时] 推进0.5天',
    '[章] 1 :: 药铺',
    '[卷宗] 人物志 :: 秦执事',
    '[状] 身体+1',
    '[卷宗删] 人物志 :: 秦执事',
    '[勘误] 第 1 章误记姓名',
  ].join('\n'));
  expect(blocks.map(block => block.type)).toEqual(['ledger', 'prose', 'chapter', 'state']);
  expect(blocks[0]).toMatchObject({ open: false, mixed: true, rows: [
    '@1 收 2 下品灵石 :: 卖药', '推进0.5天', '【卷宗·人物志】已入册',
    '【卷宗·人物志】清除 1 条：秦执事', '【勘误】第 1 章误记姓名',
  ] });
  expect(state.ledger?.entries).toHaveLength(1);
  expect(state.chronicle).toMatchObject({ 人物志: '', 勘误: '第 1 章误记姓名' });
  expect(state.gameTime?.day).toBe(0.5);
  expect(parse(state, '[账] @2 收 1 下品灵石 :: 卖草')[0]).toMatchObject({ mixed: false });
});

test('光阴回放不重复累计，失败轮回滚，异常天数不写入', () => {
  const state = newGameState();
  state.gameTime = { day: 3, anchor: '起点' };
  expect(parse(state, '[时] 推进0.5天', 0)[0]).toMatchObject({ mixed: true, rows: ['推进0.5天'] });
  expect(state.gameTime.day).toBe(3);
  const parser = new BlockParser(newCtx(state));
  parser.push('[时] 推进30天\n[时] 推进-1天', true);
  expect(state.gameTime).toEqual({ day: 33, anchor: '起点' });
  parser.rollbackTx();
  expect(state.gameTime.day).toBe(3);
});

test('名籍与修行静默写入，结算照旧显示，已移除的标记不落入记账组', () => {
  const state = newGameState();
  const blocks = parse(state, '[问] 你要说什么？\n[多行] 说说打算\n[角色] 道号 :: 守拙\n[境] 炼气·三层\n[状] 心性+1', 0);
  expect(blocks.map(block => block.type)).toEqual(['state']);
  expect(state.character.道号).toBe('守拙');
  expect(state.cultivation).toMatchObject({ realm: '炼气', realmTier: '三层' });
});

test('废弃日期标记在流式和旧档回放中都跳过，不打断正文、不进账目', () => {
  const text = '她推开山门。\n[日期] 你约在哪一日登门？\n她进了院子。';
  for (const turn of [undefined, 0]) {
    const state = newGameState();
    expect(parse(state, text, turn)).toMatchObject([{ type: 'prose', text: '她推开山门。\n她进了院子。' }]);
  }
});

test('当轮有效名籍与修行登记合成一条提示，不拆分选项，不影响结算', () => {
  const state = newGameState();
  const ctx = newCtx(state);
  const parser = new BlockParser(ctx);
  parser.push('[选] 听他说\n[角色] 姓名 :: 陆沉\n[角色] 道号 :: 守拙\n[选] 随他去\n');
  parser.push('[状] 心性+1\n[境] 炼气·三层', true);
  parser.push('', true);
  const blocks = toRaw(ctx.blocks);
  expect(blocks.map(block => block.type)).toEqual(['choices', 'state', 'registration']);
  expect(blocks[0]).toMatchObject({ items: [{ title: '听他说' }, { title: '随他去' }] });
  expect(blocks[2]).toMatchObject({ character: ['姓名 陆沉', '道号 守拙'], cultivation: ['炼气·三层'] });
  expect(state.character).toMatchObject({ 姓名: '陆沉', 道号: '守拙' });
  expect(state.cultivation).toMatchObject({ realm: '炼气', realmTier: '三层' });
  expect(parse(state, '[角色] 灵根 :: 未知\n[境] 状态')).toEqual([]);
  expect(parse(state, '[角色] 灵根 :: 木')).toMatchObject([{ type: 'registration', character: ['灵根 木'], cultivation: [] }]);
});

test('登记提示开关默认开启，关闭偏好可重读，也可以重新开启', async () => {
  const key = 'wanshi.registration-notices.v1';
  const storage = new Map<string, string>();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage) },
  });
  try {
    const { registrationNoticesEnabled, toggleRegistrationNotices } = await import('../src/wanshi/ui/registrationNotices');
    expect(registrationNoticesEnabled.value).toBe(true);
    toggleRegistrationNotices();
    expect(registrationNoticesEnabled.value).toBe(false);
    expect(storage.get(key)).toBe('0');
    const reloadPath = '../src/wanshi/ui/registrationNotices.ts?reload';
    const reloaded: typeof import('../src/wanshi/ui/registrationNotices') = await import(reloadPath);
    expect(reloaded.registrationNoticesEnabled.value).toBe(false);
    reloaded.toggleRegistrationNotices();
    expect(reloaded.registrationNoticesEnabled.value).toBe(true);
    expect(storage.get(key)).toBe('1');
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

test('创角保留单行表单，人生阶段兜底只出选项自由输入，过往回放跳过', () => {
  const state = newGameState();
  const legacy = '[输入] 你要说什么？ :: 只说一句';
  expect(parse(state, legacy)[0]).toMatchObject({ kind: 'inputline', payload: { ph: '只说一句' } });
  state.messages = [{ role: 'assistant', content: legacy }];
  expect(parse(state, legacy, 0)[0]).toMatchObject({ kind: 'inputline' });
  state.phase = 'life';
  expect(parse(state, `[选] 先听他说\n${legacy}`)).toMatchObject([{
    type: 'choices', items: [{ title: '先听他说', opens: false }, { title: '你要说什么？', opens: true }],
  }]);
  expect(parse(state, `[选] 另作打算 :: :: steady :: input\n${legacy}`)).toMatchObject([{
    type: 'choices', items: [{ title: '另作打算', opens: true }],
  }]);
  expect(parse(state, legacy, 0)[0]).toMatchObject({ type: 'choices' });
  state.messages[0].content = `${legacy}\n[定] 落笔定命`;
  expect(parse(state, state.messages[0].content, 0)).toMatchObject([{ kind: 'finalize' }]);
  state.messages.push({ role: 'assistant', content: '她摇了摇头。' });
  expect(parse(state, legacy, 0)).toEqual([]);
});

test('方向卡只把实际方向渲染为签，开放项保留自由输入且不改变后续方向索引', async () => {
  const source = await Bun.file(new URL('../src/wanshi/protocol/BlockRenderer.vue', import.meta.url)).text();
  const render = compile(parseSfc(source).descriptor.template!.content);
  const state = newGameState();
  state.phase = 'life';
  const openChoiceTitle = '另作打算';
  const [block] = parse(state, '[选] 先听他说\n[选] 另作打算 :: :: steady :: input\n[选] 随他去');
  const app = createSSRApp({
    components: { Tooltip: {}, StatRadar: {}, SpiritStone: {} },
    setup: () => ({ block, state, choiceActive: true, openChoiceTitle, choicePlaceholder: '另作打算…', CN_NUM: ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'], commitChoices() {} }),
    render,
  });
  const html = await renderToString(app);
  expect(html.match(/<button[^>]+class="choice"[^>]*>/g)).toHaveLength(2);
  expect(html).not.toContain('<span>另作打算</span>');
  expect(html).toContain('class="form-input choice-free"');
  expect(html).toContain('aria-label="另作打算"');
  expect(html).toContain('--i:2;');
  expect(html).toContain('下一步');
});
