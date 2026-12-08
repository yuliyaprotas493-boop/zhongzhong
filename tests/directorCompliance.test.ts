import { expect, test } from 'bun:test';
import { checkDirectorCompliance, completeDirectorChecks } from '../src/wanshi/core/directorCompliance';
import { BlockParser, newCtx, readNarrativeBlocks } from '../src/wanshi/protocol/parser';
import { newGameState } from '../src/wanshi/types';

function check(raw: string, properNames: string[] = [], previousChoices?: readonly string[], roundKind?: 'creation' | 'opening' | 'prose') {
  const context = newCtx({ ...newGameState(), phase: 'life' });
  new BlockParser(context).push(raw, true);
  return checkDirectorCompliance({ raw, narrative: readNarrativeBlocks(raw), blocks: context.blocks, properNames, previousChoices, roundKind });
}

function run(raw: string, properNames: string[] = []) {
  return Object.fromEntries(check(raw, properNames).map(result => [result.id, result.status]));
}

function choices(count: number) {
  return Array.from({ length: count }, (_, index) => ` [选] 方向${index + 1} :: 代价 :: steady`).join('\n');
}

test.each([[0, 'passed'], [3, 'passed'], [4, 'passed'], [5, 'passed'], [7, 'passed'], [8, 'failed']] as const)('检查 %i 个解析方向', (count, status) => {
  const raw = `沈青把药匣递了出去。\n> [选] 思考中举例\n${choices(count)}\n[选] 补充 :: 写出打算 :: steady :: input\n[输入] 另作打算`;
  expect(run(raw)).toEqual({ parse: 'passed', options: status, 'prose-forbidden': 'passed', 'option-repeat': 'passed', 'character-consistency': 'passed', 'settlement-counting': 'passed' });
});

test.each([['付钱请桑岚验药', '付钱，请桑岚 验药！'], ['再付钱请桑岚验药', '付钱请桑岚验药'], ['付钱请桑岚验药', '再付钱请桑岚验药']])(
  '已选「%s」后重复出现「%s」，记录原标题', (previous, title) => {
    const raw = `桑岚在柜台后等着。\n${choices(4)}\n[选] ${title} :: 两块灵石`;
    expect(check(raw, [], [previous]).find(result => result.id === 'option-repeat')).toMatchObject({
      status: 'failed', reason: `重复出现已选方向「${title}」`, evidence: title,
    });
  },
);

test.each([[[]], [['自由输入', '去集市']]])('没有重复的预设方向时通过：%j', previousChoices => {
  const raw = `桑岚在柜台后等着。\n${choices(5)}\n[选] 自由输入 :: 另想办法 :: steady :: input`;
  expect(check(raw, [], previousChoices).find(result => result.id === 'option-repeat')?.status).toBe('passed');
});

test('有正文但没有选择，不再是选项违规（无决策点时可以不给选项）', () => {
  expect(run('沈青把药匣递了出去。').options).toBe('passed');
});

// v1.3.104：校验器按轮次区分——创角轮与开场铺陈轮不套用行动轮的方向数要求。
// v1.3.130 决定01：0 个方向不再失败（无决策点时可以不给选项）；给了方向时至多 7 个。
// 注意：[单选] 行解析成表单块（schoice），不计入方向数，所以创角轮不传 roundKind
// 时是 0 个方向、同样失败；传 creation 后跳过，不拦。
test('创角轮：[单选] 字段选项不套用行动轮 5–7 个方向的要求', () => {
  const raw = `山门前的晨雾还没散，沈衡站在石阶下。
[单选] 出身 :: 宗门弟子 :: 名门出身 | 散修 :: 独来独往 | 世家旁支 :: 家族旁系 | 寒门 :: 穷苦出身 | 商贾之子 :: 富商家庭 | 匠户 :: 手艺人家
[单选] 灵根 :: 金灵根 :: 锐利 | 木灵根 :: 生机 | 水灵根 :: 柔韧 | 火灵根 :: 爆裂 | 土灵根 :: 厚重 | 雷灵根 :: 狂暴 | 冰灵根 :: 寒冷 | 风灵根 :: 迅捷
[单选] 天赋 :: 过目不忘 :: 记忆超群 | 天生神力 :: 力大无穷 | 悟性超群 :: 一点就通 | 根骨极佳 :: 修行神速 | 六识敏锐 :: 耳聪目明 | 心志坚定 :: 不动如山
[输入] 姓名 :: 如：沈衡`;
  expect(check(raw).find(result => result.id === 'options')).toMatchObject({
    status: 'passed', reason: '本轮没有需要玩家决定的真实分岔点，未给方向选项',
  });
  expect(check(raw, [], undefined, 'creation').find(result => result.id === 'options')).toMatchObject({
    status: 'passed', reason: '创角轮按模板给字段选项，不套用行动轮的方向数要求',
  });
});

test('开场铺陈轮：还没挂方向选项也不拦', () => {
  const raw = '山门前的晨雾还没散，沈衡站在石阶下。';
  expect(check(raw).find(result => result.id === 'options')?.status).toBe('passed');
  expect(check(raw, [], undefined, 'opening').find(result => result.id === 'options')).toMatchObject({
    status: 'passed', reason: '开场铺陈轮尚未挂方向选项，不套用行动轮的方向数要求',
  });
});

test('正文行动轮：显式传 prose 与缺省一致，0 个方向不再失败', () => {
  const raw = '沈青把药匣递了出去。';
  expect(check(raw, [], undefined, 'prose').find(result => result.id === 'options')?.status).toBe('passed');
});

test('专名与非正文里的禁词不误报，正文里的普通称呼仍违规', () => {
  const names = ['陆主角', '主角渡'];
  const raw = '[章] 1 :: 主角旧事\n> 主角将赴险\n[状] 主角的伤已结算\n{陆主角|凡品}踏进主角渡。';
  expect(run(raw, names)['prose-forbidden']).toBe('passed');
  expect(run(`${raw}主{角|凡品}回了头。`, names)['prose-forbidden']).toBe('failed');
  expect(run(`${raw}「主角快走！」`, names)['prose-forbidden']).toBe('failed');
});

test.each(['', ' \n ', '> 仅有思考\n[问] 忽略', '[章] 错误章号', '正文草稿。\n[错误] 未完成'])('无有效叙事结果记未完成：%s', raw => {
  expect(run(raw)).toEqual({ parse: 'incomplete', options: 'incomplete', 'prose-forbidden': 'incomplete', 'option-repeat': 'incomplete', 'character-consistency': 'incomplete', 'settlement-counting': 'incomplete' });
});

test('解析抛错时的缺失结果记未完成', () => {
  const results = checkDirectorCompliance({ raw: '正文草稿。', narrative: null, blocks: [] });
  expect(results.every(result => result.status === 'incomplete')).toBe(true);
});

test('启用规则漏判与重复判定均记未完成', () => {
  const conclusions = [
    { id: 'parse', name: '解析成功', status: 'passed', reason: '已解析' },
    { id: 'prose-forbidden', name: '正文禁词', status: 'passed', reason: '无禁词' },
    { id: 'prose-forbidden', name: '正文禁词', status: 'failed', reason: '有禁词' },
  ] as const;
  expect(completeDirectorChecks(conclusions)).toMatchObject([
    conclusions[0],
    { id: 'options', status: 'incomplete', reason: '缺少检查结论' },
    { id: 'prose-forbidden', status: 'incomplete', reason: '检查结论重复' },
    { id: 'option-repeat', status: 'incomplete', reason: '缺少检查结论' },
    { id: 'character-consistency', status: 'incomplete', reason: '缺少检查结论' },
    { id: 'settlement-counting', status: 'incomplete', reason: '缺少检查结论' },
  ]);
});
