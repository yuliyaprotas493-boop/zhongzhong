// v1.3.132 提示词消融实验（绽 2026-12-06 18:31 定：从加提示词转向做减法）。
// E0 恢复 69 分基线的实际提示词组装方式；129 版文本逐字取自回归基线存档
//（work/regression/results/1.3.129/*-system.md），不是凭记忆复写。
import { expect, test } from 'bun:test';
import { ABLATION_DEFAULT, ABLATION_PRESETS, coreRulesFor, genreRulesFor, openingModuleFor, type AblationConfig } from '../src/wanshi/core/ablation';
import { BARE_RETRY_CONTRACT, fallbackPromptFor, LITERARY_CORE_SENTENCES, minimalContractFor, OPENING_CONTRACT } from '../src/wanshi/text/fallbackPrompt';
import { getGenre } from '../src/wanshi/text/genres';
import { requestContext } from '../src/wanshi/core/prompt';
import { newGameState } from '../src/wanshi/types';

const E0 = ABLATION_PRESETS.E0;
const E1 = ABLATION_PRESETS.E1;
const E2 = ABLATION_PRESETS.E2;
const E3 = ABLATION_PRESETS.E3;
const E4 = ABLATION_PRESETS.E4;
const E5 = ABLATION_PRESETS.E5;
const E6 = ABLATION_PRESETS.E6;

function lifeState(focus: string) {
  const st = newGameState();
  st.genre = 'xianxia';
  st.phase = 'life';
  st.chronicle = { '适配表': '世界：仙侠。主角张飞，外门杂役。' };
  st.messages = [
    { role: 'user', content: JSON.stringify({ 玩家输入: '进山门', 当前阶段: '人生 · 自由行动' }) },
    { role: 'assistant', content: '张飞站在山门前，心里盘算着三块灵石够不够。\n[选] 进山 :: 往里走 :: steady' },
  ];
  return { st, focus };
}

// —— 预设：E0 全关，E1–E4 各开一项，E5 只开文学核心，E6 只开事实锚定 ——
test('预设：E0 全关；E1–E4 各开一项；E5 只开文学核心；E6 只开事实锚定；E7 极简；默认全开', () => {
  expect(E0).toEqual({ options130: false, genre130: false, opening130: false, layers130: false, literaryCore: false, factAnchor: false, minimal: false, planLines: true, noTools: false, limitedTools: false, factCards: false, weakOutline: false });
  expect(E1).toEqual({ ...E0, options130: true });
  expect(E2).toEqual({ ...E0, genre130: true });
  expect(E3).toEqual({ ...E0, opening130: true });
  expect(E4).toEqual({ ...E0, layers130: true });
  expect(E5).toEqual({ ...E0, literaryCore: true });
  expect(E6).toEqual({ ...E0, factAnchor: true });
  expect(ABLATION_PRESETS.E7).toEqual({ ...E0, factAnchor: true, minimal: true });
  expect(ABLATION_DEFAULT).toEqual({ options130: true, genre130: true, opening130: true, layers130: true, literaryCore: false, factAnchor: true, minimal: false, planLines: true, noTools: false, limitedTools: false, factCards: false, weakOutline: false }); // v1.3.132 P0：事实锚定生产默认开
});

// —— E0：完整合同路径回 129 版 ——
test('E0 完整合同：选项节、题材规则、开局模块、三层加载全部回 129 版', () => {
  const { st, focus } = lifeState('张飞的心事一直放不下');
  const context = requestContext(st, false, 'A', focus, '', [], undefined, undefined, undefined, undefined, 'off', E0);
  // 01 选项节：129 版
  expect(context.required.contract).toContain('除真正终局外，每轮按既有协议给选项。');
  expect(context.required.contract).toContain('每轮 `[选]` 给 **5–7 个**主角能执行的方向');
  expect(context.required.contract).not.toContain('真实分岔点');
  // 02 题材规则：129 版
  expect(context.required.genreRules).toContain('每章都要有修仙的进展（境界、灵根、灵石、寿元、机缘）');
  expect(context.required.genreRules).not.toContain('修仙小说不是修仙工作日报');
  // 03 开局模块：129 版
  expect(context.required.openingModule).toContain('当轮就要给一个能算账的回答');
  expect(context.required.openingModule).not.toContain('允许部分回答、拒绝回答');
  // 04 三层加载：全关
  expect(context.tiers.find(tier => tier.key === 'scenario')!.lines).toEqual([]);
  expect(context.required.bookIndex).toBe('');
  // v1.3.132 P0：E0 关事实锚点
  expect(context.required.factAnchor).toBe('');
  // 绽 2026-12-06 19:05：E0 必须是真正的基线，E0–E5 不混入 E6 的 P0 提示词项
  expect(context.required.contract).not.toContain('玩家沉默、只看、等待不构成新授权');
  expect(context.required.contract).not.toContain('交易写清买方、卖方、物品、付款方、收款方');
});

// —— 默认：与 v1.3.131 行为一致（130 四项全开） ——
test('默认（不传 ablation）：130 四项全开，与 v1.3.131 行为一致', () => {
  const { st, focus } = lifeState('张飞的心事一直放不下');
  // 154：上轮正文里有“三块灵石”，交易信号来自它；[账] 格式行只在有信号时加载，故把上轮正文当 previous 传进去。
  const context = requestContext(st, false, 'A', focus, st.messages[1].content, []);
  expect(context.required.contract).toContain('只在剧情抵达需要玩家决定的真实分岔点时');
  expect(context.required.genreRules).toContain('不预设角色必以修炼或治理为主线');
  expect(context.required.openingModule).toContain('可答之事按人物所知');
  expect(context.tiers.find(tier => tier.key === 'scenario')!.lines.join('\n')).toContain('【故事书·正文与人物】');
  expect(context.required.bookIndex).toContain('按需资料目录');
  // v1.3.132 P0：默认开事实锚点（人生阶段），最终上线版包含 P0 修复
  expect(context.required.factAnchor).toContain('本轮事实锚点');
  expect(context.required.factAnchor).toContain('主角：');
  expect(context.required.contract).toContain('玩家沉默、只看、等待不构成新授权');
  expect(context.required.contract).toContain('交易写清买方、卖方、物品、付款方、收款方');
});

// —— E1–E4：各开一项，其余仍是 129 ——
test('E1：只开选项机制——合同 130，其余三项仍是 129', () => {
  const { st, focus } = lifeState('张飞的心事一直放不下');
  const context = requestContext(st, false, 'A', focus, '', [], undefined, undefined, undefined, undefined, 'off', E1);
  expect(context.required.contract).toContain('只在剧情抵达需要玩家决定的真实分岔点时');
  expect(context.required.genreRules).toContain('每章都要有修仙的进展');
  expect(context.required.openingModule).toContain('当轮就要给一个能算账的回答');
  expect(context.tiers.find(tier => tier.key === 'scenario')!.lines).toEqual([]);
  expect(context.required.bookIndex).toBe('');
});

test('E2：只开修仙主线——题材规则 130，其余仍是 129', () => {
  const { st, focus } = lifeState('张飞的心事一直放不下');
  const context = requestContext(st, false, 'A', focus, '', [], undefined, undefined, undefined, undefined, 'off', E2);
  expect(context.required.genreRules).toContain('不预设角色必以修炼或治理为主线');
  expect(context.required.contract).toContain('每轮按既有协议给选项');
  expect(context.required.openingModule).toContain('当轮就要给一个能算账的回答');
  expect(context.required.bookIndex).toBe('');
});

test('E3：只开首轮问答——开局模块 130，其余仍是 129', () => {
  const { st, focus } = lifeState('张飞的心事一直放不下');
  const context = requestContext(st, false, 'A', focus, '', [], undefined, undefined, undefined, undefined, 'off', E3);
  expect(context.required.openingModule).toContain('可答之事按人物所知');
  expect(context.required.contract).toContain('每轮按既有协议给选项');
  expect(context.required.genreRules).toContain('每章都要有修仙的进展');
  expect(context.required.bookIndex).toBe('');
});

test('E4：只开三层加载——情境资料与目录索引进提示词，其余仍是 129', () => {
  const { st, focus } = lifeState('张飞的心事一直放不下');
  const context = requestContext(st, false, 'A', focus, '', [], undefined, undefined, undefined, undefined, 'off', E4);
  expect(context.tiers.find(tier => tier.key === 'scenario')!.lines.join('\n')).toContain('【故事书·正文与人物】');
  expect(context.required.bookIndex).toContain('按需资料目录');
  expect(context.required.contract).toContain('每轮按既有协议给选项');
  expect(context.required.genreRules).toContain('每章都要有修仙的进展');
  expect(context.required.openingModule).toContain('当轮就要给一个能算账的回答');
});

// —— 极简合同（首轮/重试）：E0 回 129，E1 只回选项行，E5 只换 L0 ——
test('极简合同 E0：首行、L0 句、[选]格式行全部回 129 版', () => {
  for (const kind of ['opening', 'retry'] as const) {
    const text = minimalContractFor(kind, E0);
    expect(text).toContain('再给 5 个方向选项，再填结算。');
    expect(text).toContain('正文是连载长篇小说，不是任务记录：');
    expect(text).toContain('[选] 标题 :: 后果简述 :: tone（5–7 个，tone 取 bold / steady / warm / risky）');
    expect(text).not.toContain('真实分岔点');
    expect(text).not.toContain(LITERARY_CORE_SENTENCES);
    // 158：三份极简合同里的 [账] 行已拆出、按需加载，合同原文里不再有 [账] 行；
    // 132 P0 的“[账]结算短句随 factAnchor”随之作废——E0 与默认都不再含（动了钱才写）/（仅有真实交易时）。
    expect(text).not.toContain('（动了钱才写）');
    expect(text).not.toContain('（仅有真实交易时）');
    expect(text).not.toMatch(/^\s*\[账\]/m);
    expect(text).not.toContain('交易写清买方卖方');
  }
});

test('极简合同默认：与现行 130 版逐字一致', () => {
  expect(minimalContractFor('opening', ABLATION_DEFAULT)).toBe(OPENING_CONTRACT);
  expect(minimalContractFor('retry', ABLATION_DEFAULT)).toBe(BARE_RETRY_CONTRACT);
});

test('极简合同 E1：只开选项——首行与[选]行是 130，L0 仍是 129 压缩句', () => {
  const text = minimalContractFor('retry', E1);
  expect(text).toContain('仅真实分岔，5–7个方向并留自由输入；按需');
  expect(text).toContain('正文是连载长篇小说，不是任务记录：');
  expect(text).not.toContain(LITERARY_CORE_SENTENCES);
});

test('极简合同 E5：只开文学核心——L0 三句原文进合同，选项行仍是 129', () => {
  const text = minimalContractFor('retry', E5);
  expect(text).toContain(LITERARY_CORE_SENTENCES);
  expect(text).toContain('再给 5 个方向选项，再填结算。');
  expect(text).toContain('[选] 标题 :: 后果简述 :: tone（5–7 个，tone 取 bold / steady / warm / risky）');
  expect(text).not.toContain('正文是连载长篇小说，不是任务记录：');
});

// —— 无工具降级路径也走变体 ——
test('无工具降级：fallbackPromptFor 按 ablation 变体，E0 回 129 选项节', () => {
  expect(fallbackPromptFor(true, E0)).toContain('每轮按既有协议给选项');
  expect(fallbackPromptFor(true, E0)).not.toContain('真实分岔点');
  expect(fallbackPromptFor(true, ABLATION_DEFAULT)).toContain('只在剧情抵达需要玩家决定的真实分岔点时');
  expect(fallbackPromptFor(false, E0)).toContain('每轮按既有协议给选项');
});

// —— 变体函数本身：129 文本逐字取自基线存档 ——
test('变体函数：129 句与基线 system 文件逐字一致', () => {
  expect(coreRulesFor(E0)).toContain('每轮 `[选]` 给 **5–7 个**主角能执行的方向');
  expect(genreRulesFor(getGenre('xianxia').rules, E0)).toContain('每章都要有修仙的进展（境界、灵根、灵石、寿元、机缘）');
  expect(openingModuleFor(E0)).toContain('第 1 轮主角问出口的问题，当轮就要给一个能算账的回答');
  expect(coreRulesFor(ABLATION_DEFAULT)).not.toContain('每轮 `[选]` 给 **5–7 个**主角能执行的方向');
});
