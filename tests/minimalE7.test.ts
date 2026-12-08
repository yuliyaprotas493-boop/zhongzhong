// v1.3.132 E7 极简小说创作架构（绽 2026-12-06 19:03 主对话定，实验组，不上线）。
// 只给模型五部分：创作身份、世界事实、近期正文、玩家输入、最小输出协议。
import { expect, test} from 'bun:test';
import { buildMinimalSystem, E7_CREATIVE_INSTRUCTION} from '../src/wanshi/core/minimalPrompt';
import { newGameState, type GameState} from '../src/wanshi/types';

function zhangfeiState(): GameState {
const st = newGameState();
st.genre = 'xianxia';
st.phase = 'life';
st.character = { 姓名: '张飞', 性别: '男', 年龄: '二十', 灵根: '火灵根', 天赋: '过目不忘', 出身: '凡俗入道'};
st.identityDraw = '外门杂役';
st.cultivation = { realm: '炼气', realmTier: '一层', ageYears: 20, updatedAtTurn: 1};
st.ledger = { entries: [{ id: 'L2:1:@1', kind: 'income', amount: 3, currency: '下品灵石', desc: '二叔给的', turn: 1, at: 0, raw: '@1 收 3 下品灵石:: 二叔给的'}]};
st.chronicle = {
'适配表': '世界：仙侠（山门/坊市/世家）。主角张飞，外门杂役，火灵根。',
'人物志': '张飞：外门杂役，火灵根。二叔：张飞的二叔，旧伤未愈。',
'大事记': '第1章：张飞奉二叔之命带包裹进山门，身上三块灵石。',
};
return st;
}

test('E7：五部分齐全，创作指令是绽给的原文一字不改', () => {
const sys = buildMinimalSystem(zhangfeiState(), ['张飞把二叔给的木牌递过去。'], '张飞提着包裹走进山门。');
expect(sys).toContain('# 01 创作身份');
expect(sys).toContain('# 02 世界事实');
expect(sys).toContain('# 03 近期正文');
expect(sys).toContain('# 04 玩家输入');
expect(sys).toContain('# 05 最小输出协议');
expect(sys).toContain(E7_CREATIVE_INSTRUCTION);
// R13 单模式：旧 E7 首段的小说模式句（“默认互动模式……仅在用户明确调用完整小说模式并确认书稿简报后……”）已删，
// “书稿简报”“完整小说模式”在 R13 .md 与 src 里都是 0 次；新首段就是 E7 创作指令的第一句。
expect(sys).not.toContain('书稿简报');
expect(sys).not.toContain('完整小说模式');
expect(sys).toContain('你是一名成熟的长篇小说作者，正在创作一部具有真实世界秩序、独立人物人格与完整因果关系的互动小说。');
expect(sys).toContain('直接创作小说，不解释创作方法，不评价自己的作品。');
});

test('E7：世界事实有锚点与卷宗原文，近期正文与玩家输入原样进', () => {
const sys = buildMinimalSystem(zhangfeiState(), ['张飞把二叔给的木牌递过去。'], '张飞提着包裹走进山门。');
expect(sys).toContain('修仙世界有境界、灵根、灵石与寿元规则');
expect(sys).toContain('主角：张飞，男，二十，火灵根');
expect(sys).toContain('【适配表】世界：仙侠');
expect(sys).toContain('【大事记】第1章：张飞奉二叔之命带包裹进山门');
expect(sys).toContain('张飞把二叔给的木牌递过去。');
expect(sys).toContain('张飞提着包裹走进山门。');
expect(sys).toContain('本轮授权以玩家输入原文为准');
});

test('E7：最小输出协议有正文、选项、事实变化、结算格式，含 [计] 四行，不带文学规则 apparatus', () => {
const sys = buildMinimalSystem(zhangfeiState(), [], '张飞提着包裹走进山门。');
expect(sys).toContain('[选] 方向标题');
expect(sys).toContain('[状] 身体:X');
expect(sys).toContain('[时] 推进N天');
expect(sys).toContain('[账] @操作号 收/支/欠/赊/还/校');
expect(sys).toContain('[摘要] 决定 ::');
// R13：最小输出协议也含 [计] 四行（R13 选项节/四行计划进 E7 #05），不再是不含 [计]。
expect(sys).toContain('[计] 经营 :: 本轮叙事重心');
expect(sys).toContain('[计] 篇幅 :: 本轮详略取舍');
expect(sys).toContain('[计] 人物 :: 本轮变化或“沿用”');
expect(sys).toContain('[计] 主角所知 :: 仅本轮新增/决策所需；无新增写“沿用”');
expect(sys).not.toContain('导演手册');
expect(sys).not.toContain('动机七笔');
expect(sys).not.toContain('人物弧光');
expect(sys).not.toContain('爽点');
expect(sys).not.toContain('陆衡');
expect(sys).not.toContain('文风范例');
});

test('E7：玩家只看不说话时，授权边界加沉默守卫；普通输入不加', () => {
const silent = buildMinimalSystem(zhangfeiState(), [], '张飞只看了一眼老赵，没说话。');
expect(silent).toContain('未授权任何新行动');
const normal = buildMinimalSystem(zhangfeiState(), [], '张飞把包裹递给老赵。');
expect(normal).not.toContain('未授权任何新行动');
});
