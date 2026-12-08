// 创角格式兜底（v1.3.26）：模型把选项写成 * 列表、把适配表写成 markdown 表、
// [状] 写“没变化 0”时，解析器要接住，不让原文漏到页面上。
import { expect, test } from 'bun:test';
import { newCtx, parseLine } from '../src/wanshi/protocol/parser';
import { matchCreationField } from '../src/wanshi/protocol/forms';
import { newGameState } from '../src/wanshi/types';

function feed(lines: string[]) {
  const st = newGameState();
  const ctx = newCtx(st);
  for (const line of lines) parseLine(line, ctx);
  return { st, ctx };
}

test('* 列表行接进上一 [单选]：说明项被替换，语气词去掉，不进正文', () => {
  const { ctx } = feed([
    '[单选] 先天命赋 :: 重生带来的唯一生机与宿命代价',
    '* 宿慧残识 :: 脑海残存前世丹道记忆 :: steady',
    '* 逆煞通脉 :: 能将煞气化作搏命杀力 :: bold',
    '* 龟息敛光 :: 隐匿生机与煞气 :: warm',
  ]);
  const form = ctx.blocks.find(b => b.type === 'form' && b.kind === 'schoice');
  expect(form).toBeDefined();
  expect((form as any).payload.options).toEqual([
    '宿慧残识 :: 脑海残存前世丹道记忆',
    '逆煞通脉 :: 能将煞气化作搏命杀力',
    '龟息敛光 :: 隐匿生机与煞气',
  ]);
  const prose = ctx.blocks.filter(b => b.type === 'prose').map(b => (b as any).text).join('\n');
  expect(prose).not.toContain('宿慧残识');
  expect(prose).not.toContain('steady');
});

test('选项齐全的 [单选] 后面的 * 行还是正文，不动原选项', () => {
  const { ctx } = feed([
    '[单选] 灵根 :: 天灵根|双灵根',
    '* 备注 :: 这行是正文 :: steady',
  ]);
  const form = ctx.blocks.find(b => b.type === 'form' && b.kind === 'schoice');
  expect((form as any).payload.options).toEqual(['天灵根', '双灵根']);
  const prose = ctx.blocks.filter(b => b.type === 'prose').map(b => (b as any).text).join('\n');
  expect(prose).toContain('备注');
});

test('[卷宗] 后跟的 markdown 表格行续进同一册', () => {
  const { st } = feed([
    '[卷宗] 适配表 :: 题材：凡人流修仙',
    '| 核心进展类型 | 境界突破 |',
    '| 章节长度 | 3000 字 |',
  ]);
  expect(st.chronicle['适配表']).toContain('题材：凡人流修仙');
  expect(st.chronicle['适配表']).toContain('核心进展类型：境界突破');
  expect(st.chronicle['适配表']).toContain('章节长度：3000 字');
});

test('[卷宗] 只有册名、内容全在表里时也收得进', () => {
  const { st, ctx } = feed([
    '[卷宗] 适配表 ::',
    '| 题材 | 凡人流修仙 / 宿命破局 |',
    '| --- | --- |',
    '| 章节长度 | 3000 字 |',
  ]);
  expect(st.chronicle['适配表']).toContain('题材：凡人流修仙 / 宿命破局');
  expect(st.chronicle['适配表']).toContain('章节长度：3000 字');
  expect(st.chronicle['适配表']).not.toContain('---');
  const prose = ctx.blocks.filter(b => b.type === 'prose').map(b => (b as any).text).join('\n');
  expect(prose).not.toContain('凡人流修仙');
});

test('没有 [卷宗] 的裸表渲染成表格块，不进正文', () => {
  const { ctx } = feed([
    '| 填空 | 本局填什么 |',
    '| --- | --- |',
    '| 题材 | 凡人流修仙 / 宿命破局 |',
    '| 章节长度 | 3000 字 |',
  ]);
  const table = ctx.blocks.find(b => b.type === 'dtable');
  expect(table).toBeDefined();
  expect((table as any).head).toEqual(['填空', '本局填什么']);
  expect((table as any).rows).toEqual([['题材', '凡人流修仙 / 宿命破局'], ['章节长度', '3000 字']]);
  const prose = ctx.blocks.filter(b => b.type === 'prose').map(b => (b as any).text).join('\n');
  expect(prose).not.toContain('|');
});

test('[状] 写 0 也显示算出来的实际值，不显示 0', () => {
  const { st, ctx } = feed(['[状] 身体:0 财产:0 心性:0 见识:0 关系:0']);
  expect(st.stats.health).toBe(60);
  expect(st.stats.wealth).toBe(30);
  const state = ctx.blocks.find(b => b.type === 'state');
  expect((state as any).text).toBe('状态已结算 · 身体:60 财产:30 心性:60 见识:30 关系:30');
});

test('[状] 有增量时显示增量后的实际值', () => {
  const { ctx } = feed(['[状] 身体:+5 财产:-10']);
  const state = ctx.blocks.find(b => b.type === 'state');
  expect((state as any).text).toBe('状态已结算 · 身体:65 财产:20 心性:60 见识:30 关系:30');
});

test('字段名对齐：精确匹配优先，唯一包含关系兜底，多个不猜', () => {
  const fields = ['出身', '灵根', '天赋', '姓名', '性别', '年龄', '容貌特征'];
  expect(matchCreationField('天赋', fields)).toBe('天赋');
  expect(matchCreationField('先天命赋', fields)).toBe('天赋');
  expect(matchCreationField('年龄起点', fields)).toBe('年龄');
  expect(matchCreationField('决定修行门槛与功法适配', fields)).toBeNull();
  expect(matchCreationField('姓名与形象', fields)).toBe('姓名');
  expect(matchCreationField('不存在的字段', fields)).toBeNull();
});

// v1.3.29 全角括号/冒号：模型把标记写成【单选】、字段写成“出身起点：散修启程::描述”时也要接住，不让原文漏到页面上。
test('【单选】全角括号 + 字段名：选项名::描述：标题拆开，第一个选项拼回去', () => {
  const { ctx } = feed([
    '【单选】出身起点：散修启程::不靠宗门不靠家族，出发前须说清生计打算；自由，风险自担',
  ]);
  const form = ctx.blocks.find(b => b.type === 'form' && b.kind === 'schoice');
  expect(form).toBeDefined();
  expect((form as any).title).toBe('出身起点');
  expect((form as any).payload.options).toEqual([
    '散修启程 :: 不靠宗门不靠家族，出发前须说清生计打算；自由，风险自担',
  ]);
  const prose = ctx.blocks.filter(b => b.type === 'prose').map(b => (b as any).text).join('\n');
  expect(prose).not.toContain('出身起点');
});

test('【输入】全角括号 + 姓名：张飞：值拆出来当占位示例', () => {
  const { ctx } = feed(['【输入】姓名：张飞']);
  const form = ctx.blocks.find(b => b.type === 'form' && b.kind === 'inputline');
  expect(form).toBeDefined();
  expect((form as any).title).toBe('姓名');
  expect((form as any).payload.ph).toBe('张飞');
});

test('【滑块】全角括号 + 年龄：17：默认值取 17，不再是 50', () => {
  const { ctx } = feed(['【滑块】年龄：17']);
  const form = ctx.blocks.find(b => b.type === 'form' && b.kind === 'sliderpick');
  expect(form).toBeDefined();
  expect((form as any).title).toBe('年龄');
  expect((form as any).payload.val).toBe(17);
});

test('【选】全角括号照样出选项；[选] 标题：说明拆成标题与详情', () => {
  const { ctx } = feed(['【选】去山门 :: 看看', '[选] 去白记：领回药份']);
  const choices = ctx.blocks.find(b => b.type === 'choices');
  expect((choices as any).items).toEqual([
    expect.objectContaining({ title: '去山门', detail: '看看' }),
    expect.objectContaining({ title: '去白记', detail: '领回药份' }),
  ]);
});

test('截图原样：8 行全角创角行全进表单，一行原文不漏，年龄是 17', () => {
  const { ctx } = feed([
    '【单选】出身起点：散修启程::不靠宗门不靠家族，出发前须说清生计打算；自由，风险自担',
    '【单选】灵根：金灵根::锐利主杀伐，剑修与炼器一脉吃香',
    '【单选】天赋：市侩眼::看货看价，三成真伪一眼辨，行情涨落心里有谱',
    '【输入】姓名：张飞',
    '【输入】性别：男',
    '【滑块】年龄：17',
    '【单选】偏好方向：独闯秘境::冒险夺宝，刀口舔血',
    '【单选】裁决模式：叙事裁决::行动前公布前置、投入与把握，按情理定成败，可部分成功（默认）',
  ]);
  expect(ctx.blocks.filter(b => b.type === 'form')).toHaveLength(8);
  const prose = ctx.blocks.filter(b => b.type === 'prose').map(b => (b as any).text).join('\n');
  expect(prose).not.toContain('单选');
  expect(prose).not.toContain('张飞');
  const slider = ctx.blocks.find(b => b.type === 'form' && b.kind === 'sliderpick');
  expect((slider as any).payload.val).toBe(17);
  const origin = ctx.blocks.find(b => b.type === 'form' && (b as any).title === '出身起点');
  expect((origin as any).payload.options).toEqual([
    '散修启程 :: 不靠宗门不靠家族，出发前须说清生计打算；自由，风险自担',
  ]);
});

test('* 列表行用全角冒号分隔也接进表单', () => {
  const { ctx } = feed([
    '[单选] 灵根 :: ',
    '* 天灵根：上天的宠儿 :: steady',
  ]);
  const form = ctx.blocks.find(b => b.type === 'form' && b.kind === 'schoice');
  expect((form as any).payload.options).toEqual(['天灵根 :: 上天的宠儿']);
});
