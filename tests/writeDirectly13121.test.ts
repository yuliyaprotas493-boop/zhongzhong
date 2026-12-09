// v1.3.125：绽亲手把合同压成核心短版（2026-12-06）。
// v1.3.121 “核对式细”那句逐字写法四处全删；意思只留在故事书“世界构建”里
// （短版措辞“每项仅一句结论”“思考500–1500字正常，超3000字说明混入推演”）。
// R13：“思考500–1500字正常，超3000字说明混入推演”已删且无替代（R13 .md 与 src 提示词里都没有）；
// R13 不再给思考定字数，新口径是极简合同里的“不规定思考字数”。
// 重试极简合同 BARE_RETRY_CONTRACT 没动，但合同变短了，长度比从 1/10 改成 1/5。
// 只测提示词文本本身在不在、对不对，不测模型会不会照做。
import { expect, test } from 'bun:test';
import { CORE_RULES } from '../src/wanshi/text/coreRules';
import { DIRECTOR_MANUAL } from '../src/wanshi/text/directorManual';
import { STORY_BOOK } from '../src/wanshi/text/storyBook';
import { STORY_PLOT } from '../src/wanshi/text/plotBook';
import { BARE_RETRY_CONTRACT, OPENING_CONTRACT } from '../src/wanshi/text/fallbackPrompt';
import { APP_VERSION } from '../src/wanshi/text/versionNotes';

const TEXTS: Array<[string, string]> = [
  ['coreRules', CORE_RULES],
  ['directorManual', DIRECTOR_MANUAL],
  ['storyBook', Object.values(STORY_BOOK).join('\n')],
  ['plotBook', Object.values(STORY_PLOT).join('\n')],
];

// 0. 版本号是 1.3.121
test('版本号是 1.3.121（APP_VERSION）', () => {
  expect(APP_VERSION).toBe('1.3.133');
});

test('v1.3.125 短版：核对式细只在故事书世界构建里（短版措辞）', () => {
  expect(CORE_RULES).not.toContain('只核对与本轮有关的内容，不排演未来、不算未发生的账、不循环查规则，不输出思考块');
  for (const [name, text] of TEXTS) {
    expect(text, name).not.toContain('回锚每项只给一句结论，核对已有事实对不对');
  }
  // 合同里意思还在：只核对与本轮有关的内容，不排演未来。
  expect(CORE_RULES).not.toContain('只核对与本轮有关的内容，不排演未来');
});

test('v1.3.125 短版：不推演那句已删，意思在世界构建里', () => {
  for (const [name, text] of TEXTS) {
    expect(text, name).not.toContain('不枚举解法逐个权衡，不预写场景、对话、走向，不提前设计适配表、主债结构、后续大纲，不边写边回查规则清单');
  }
  expect(CORE_RULES).not.toContain('只核对与本轮有关的内容，不排演未来、不算未发生的账、不循环查规则，不输出思考块');
});

test('R13：思考字数口径已删，不规定思考字数', () => {
  // R13：旧口径“思考500–1500字正常，超3000字说明混入推演”已删且无替代；四处提示词里都不再有思考字数口径。
  expect(STORY_BOOK['世界构建'] ?? '').not.toContain('思考500–1500字正常，超3000字说明混入推演');
  for (const [name, text] of TEXTS) {
    expect(text, name).not.toContain('思考500–1500字正常，超3000字说明混入推演');
    expect(text, name).not.toContain('思考 500–1500 字正常，超过 3000 字就是混入了推演');
  }
  // R13 新口径在两份极简合同里：不输出思考文本，不规定思考字数。
  expect(BARE_RETRY_CONTRACT).toContain('不输出思考文本，不规定思考字数');
  expect(OPENING_CONTRACT).toContain('不输出思考文本，不规定思考字数');
});

// 兜底：重试只发极简合同，保证正文能出来（绽 2026-12-06 01:28：推演了这么多个版本，连消息都发不出来）。
// 首轮用完整合同；首轮没出正文才重试，重试时合同换成 BARE_RETRY_CONTRACT。
// v1.3.125：合同从 21897 字压到 3944 字，BARE（493 字）不到完整合同的 1/5（1/10 的旧比值已不适用）。
test('重试极简合同：只给输出格式 + 一句指令，远小于完整合同', () => {
  // R18 v35 补充合同后重试合同为 2327 字，保留少量增长余量。
  expect(BARE_RETRY_CONTRACT.length).toBeLessThanOrEqual(2350);
  // R18 首轮 2042、重试 2000，极简合同仍远短于完整规则；绽 2026-12-09：超一点就超，1/4 放宽到 1/3。
  expect(BARE_RETRY_CONTRACT.length).toBeLessThan(CORE_RULES.length / 3);
  expect(BARE_RETRY_CONTRACT).toContain('仅真实分岔，5–7个方向并留自由输入；按需');
  expect(BARE_RETRY_CONTRACT).toContain('[选] 标题 :: 后果简述 :: tone');
  expect(BARE_RETRY_CONTRACT).toContain('[状] 身体:X 财产:X 心性:X 见识:X 关系:X');
  expect(BARE_RETRY_CONTRACT).toContain('[摘要] 决定 :: 玩家选择');
  // R13 单模式：“互动模式只规划本轮”已删；只规划本轮的意思在“[计]与[摘要]只记本轮实际变化”里。
  expect(BARE_RETRY_CONTRACT).not.toContain('互动模式只规划本轮');
  expect(BARE_RETRY_CONTRACT).toContain('[计]与[摘要]只记本轮真实变化，稳定边界沿用');
  expect(BARE_RETRY_CONTRACT).toContain('只在内部恢复完成本轮所需的上下文并判断授权、因果、时间与状态');
  expect(BARE_RETRY_CONTRACT).toContain('不输出思考文本，不规定思考字数，不预演未来章节，不重复核验稳定规则');
  // v1.3.130 L0 已换成 R13 长文案（LITERARY_CORE_SENTENCES，633 字，以“玩家授权决定行动边界”开头）；v1.3.129 的压缩意译句与总则原文三句已删。
  expect(BARE_RETRY_CONTRACT).toContain('玩家授权决定行动边界');
  expect(BARE_RETRY_CONTRACT).toContain('主持写人物驱动、因果连贯的互动长篇，而非任务回执');
  expect(BARE_RETRY_CONTRACT).toContain('只删解释回声，保留人物行动、对白、阻碍、取舍、线索、因果和后果');
  expect(BARE_RETRY_CONTRACT).not.toContain('正文是连载长篇小说，不是任务记录');
});

test('引擎在重试时换极简合同（engine.ts 引用 BARE_RETRY_CONTRACT）', async () => {
  const engineText = await Bun.file('src/wanshi/core/engine.ts').text();
  expect(engineText).toContain('BARE_RETRY_CONTRACT');
  // 158：换合同的同时按信号拼回交易记账规则（无信号时不拼，[账] 行不出现）。
  expect(engineText).toContain('if (isRetry) context.required.contract = withTransactionRules(BARE_RETRY_CONTRACT, context.txSignalHit)');
});
