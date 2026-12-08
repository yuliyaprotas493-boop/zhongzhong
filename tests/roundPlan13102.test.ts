// v1.3.102：每轮四行小计划（绽 2026-12-05 14:27 令“行”）。
// 只测规则文本与解析配合本身在不在、对不对，不测模型会不会照做。
// 来源：任务文件 work/kernel-round-plan-13102-task.md。
import { expect, test } from 'bun:test';
import { BlockParser, newCtx, readNarrativeBlocks } from '../src/wanshi/protocol/parser';
import { newGameState } from '../src/wanshi/types';
import { CORE_RULES } from '../src/wanshi/text/coreRules';
import { DIRECTOR_MANUAL } from '../src/wanshi/text/directorManual';
import { APP_VERSION } from '../src/wanshi/text/versionNotes';

// v1.3.125 短版：四行小计划在合同与手册里措辞不同，不再同文；旧的整节写法已删。
const CORE_PLAN = '2. **四行计划**：正文前写 `[计]` 经营、篇幅、人物、主角所知各一句，只计划本轮；经营记事件或人物关系的重心，篇幅记何处展开、何处略写，人物记关键人物当下的心事与立场，主角所知记知识边界。计划不是正文结构或行动清单；按程序解析并隐藏，不改大纲、不列后续选项。';
const MANUAL_PLAN = '正文前写四行计划（[计]）：经营（本轮要推进的事件、人物或关系）、篇幅（何处展开、何处略写）、人物（关键人物当下的心事、所求、立场及可能反应）、主角所知（知道与不知道什么）。这只是本轮工作提示，不是正文结构或行为清单；不预定玩家选择，不改大纲，正文与计划不一致时，以实际写出的事实结算。';

const ROUND = `[计] 经营 :: 这轮立住测灵根的局，翻出执事的轻视，兑现上轮埋的玉佩线头。
[计] 篇幅 :: 主戏测灵根占大半，过场赶路一句话带过。
[计] 人物 :: 执事自己在盘算怎么把测出的天灵根报上去邀功。
[计] 主角所知 :: 主角只知道自家是破落旁支，不知道测灵石的规矩。
> 契约：无偏离
> 落点：接续
> 伏笔：回收玉佩
> 钩子：换型
> 台账：无冲突
张飞走进山门，执事抬眼打量他。`;

function parse(content: string, replayTurn?: number) {
  const state = newGameState();
  state.messages.push({ role: 'user', content: '继续' });
  const ctx = newCtx(state, replayTurn);
  const parser = new BlockParser(ctx);
  parser.push(content, true);
  parser.commitTx();
  return { state, blocks: ctx.blocks };
}

// 1. 版本号是 1.3.121
test('版本号是 1.3.121（APP_VERSION）', () => {
  expect(APP_VERSION).toBe('1.3.133');
});

// 2. 计划一节两处措辞不同：合同是“四行计划”一行，手册是“四行本轮计划”一段
test('v1.3.125 短版：四行小计划在合同与手册里各有短版写法', () => {
  expect(CORE_RULES).not.toContain(CORE_PLAN);
  expect(DIRECTOR_MANUAL).toContain('输出标记、字段、顺序、字数和结算规则均以 CORE_RULES「五、输出协议」为唯一准则；本手册不重复协议或另设记账流程。');
  expect(CORE_RULES).not.toContain('### 动笔前四行小计划（[计] · 计划，不是规则）');
  expect(DIRECTOR_MANUAL).not.toContain('### 动笔前四行小计划（[计] · 计划，不是规则）');
});

// 3. 计划是计划，不是硬规则：短版两处写法里没有“必须 / 不许”
test('计划短版写法里没有必须/不许硬约束句', () => {
  expect(CORE_PLAN).not.toContain('必须');
  expect(CORE_PLAN).not.toContain('不许');
  expect(MANUAL_PLAN).not.toContain('必须');
  expect(MANUAL_PLAN).not.toContain('不许');
});

// 4. 一轮结构两处都是四行 [计] 在先，思考块已取消
test('一轮结构两处都是四行 [计] 在先、思考块已取消', () => {
  expect(CORE_RULES).toContain('通常顺序：四行 `[计]` → 新章时 `[章]` → 正文 → 已发生事项结算 → `[选]` 或 `[终]` → `[摘要]`');
  expect(DIRECTOR_MANUAL).toContain('输出标记、字段、顺序、字数和结算规则均以 CORE_RULES「五、输出协议」为唯一准则；本手册不重复协议或另设记账流程。');
  expect(CORE_RULES).not.toContain('思考（必填）');
  expect(DIRECTOR_MANUAL).not.toContain('思考（必填）');
});

// 5. 输出协议：合同有 [计] 格式行，手册有四行计划段
test('输出协议：合同有 [计] 格式行，手册有四行计划段', () => {
  expect(CORE_RULES).toContain('[计] 经营／篇幅／人物／主角所知 :: 一句话');
  expect(DIRECTOR_MANUAL).toContain('输出标记、字段、顺序、字数和结算规则均以 CORE_RULES「五、输出协议」为唯一准则；本手册不重复协议或另设记账流程。');
  expect(DIRECTOR_MANUAL).not.toContain('[计] 经营 / 篇幅 / 人物 / 主角所知 :: 一句话');
});

// 6. v1.3.125 短版：五步回锚只在心里做（短版措辞）
test('v1.3.125 短版：思考块已取消，五步回锚只在心里做', () => {
  expect(CORE_RULES).toContain('只用本轮输入、最近相关原文及实际提供的档案，恢复影响当前行动的最小事实锚');
  expect(CORE_RULES).not.toContain('只核对与本轮有关的内容，不排演未来、不算未发生的账、不循环查规则，不输出思考块');
  expect(CORE_RULES).not.toContain('动笔前先在心里做五步回锚（不写出来）');
  expect(CORE_RULES).not.toContain('回锚只在心里做，不输出思考块；想完直接写正文');
  expect(CORE_RULES).not.toContain('动笔前只输出下列五行');
  expect(CORE_RULES).not.toContain('思考块不设第六行');
  expect(CORE_RULES).not.toContain('思考块 · 五行锁死');
  expect(DIRECTOR_MANUAL).toContain('输出标记、字段、顺序、字数和结算规则均以 CORE_RULES「五、输出协议」为唯一准则；本手册不重复协议或另设记账流程。');
  expect(DIRECTOR_MANUAL).not.toContain('思考块 · 五行锁死');
});

// 7. 企划轮已删（v1.3.110）：短版手册说“创角后接写第一章，不另开企划轮”
test('v1.3.125 短版：企划轮已删（创角后接写第一章，不另开企划轮）', () => {
  expect(DIRECTOR_MANUAL).toContain('创角后接写第一章，不另开企划轮');
  expect(DIRECTOR_MANUAL).not.toContain('创角定案后直接写第一章正文，不停、不等拍板');
  expect(DIRECTOR_MANUAL).not.toContain('企划轮输出后立即停顿，等用户审阅、修改或拍板');
  expect(DIRECTOR_MANUAL).not.toContain('每轮四行小计划（[计]）只管本轮的活，不写总大纲、不改分章细纲');
  expect(CORE_RULES).toContain('只提示本轮');
  expect(CORE_RULES).toContain('计划是隐藏接口，不是正文结构、检查清单或行动清单；不重复整套事实/未知，不改大纲、不预演后续选项');
});

// 8. 解析：[计] 四行并进一个块，顺序是经营/篇幅/人物/主角所知
test('[计] 四行并进一个块，顺序对', () => {
  const { blocks } = parse(ROUND);
  const plans = blocks.filter(b => b.type === 'plan') as { lines: string[] }[];
  expect(plans.length).toBe(1);
  expect(plans[0].lines.length).toBe(4);
  expect(plans[0].lines[0]).toContain('经营');
  expect(plans[0].lines[1]).toContain('篇幅');
  expect(plans[0].lines[2]).toContain('人物');
  expect(plans[0].lines[3]).toContain('主角所知');
});

// 9. 解析：空 [计] 行不产生块
test('[计] 空行不产生块', () => {
  const { blocks } = parse('[计] \n张飞走进山门。');
  expect(blocks.some(b => b.type === 'plan')).toBe(false);
});

// 10. 解析：[计] 不写任何状态
test('[计] 不写状态：五维/账本/卷宗/决定都不动', () => {
  const fresh = newGameState();
  const { state } = parse(ROUND);
  expect(state.stats).toEqual(fresh.stats);
  expect(state.ledger?.entries ?? []).toEqual([]);
  expect(state.chronicle).toEqual(fresh.chronicle);
  expect(state.decisions).toEqual([]);
});

// 11. 回放幂等：回放再解析一次，[计] 块相同，状态仍不动
test('[计] 回放幂等：重解析块相同、状态不动', () => {
  const first = parse(ROUND);
  const firstPlan = first.blocks.filter(b => b.type === 'plan') as { lines: string[] }[];
  const second = parse(ROUND, 0);
  const secondPlan = second.blocks.filter(b => b.type === 'plan') as { lines: string[] }[];
  expect(secondPlan.length).toBe(1);
  expect(secondPlan[0].lines).toEqual(firstPlan[0].lines);
  expect(second.state.stats).toEqual(first.state.stats);
});

// 12. [计] 行不漏进正文，旧档思考行仍可解析（parser 未动）
test('[计] 行不漏进正文，旧档思考行仍可解析', () => {
  const narrative = readNarrativeBlocks(ROUND);
  expect(narrative.filter(b => b.kind === 'prose').map(b => b.text).join('\n')).toBe('张飞走进山门，执事抬眼打量他。');
  const { blocks } = parse(ROUND);
  const thinks = blocks.filter(b => b.type === 'think') as { text: string }[];
  expect(thinks.length).toBe(1);
  expect(thinks[0].text.split('\n').length).toBe(5);
});

// 13. [计] 行断开后另起一块
test('[计] 行被别的行断开后另起一块', () => {
  const { blocks } = parse('[计] 经营 :: 立局\n张飞走进山门。\n[计] 篇幅 :: 主戏占大半');
  expect(blocks.filter(b => b.type === 'plan').length).toBe(2);
});
