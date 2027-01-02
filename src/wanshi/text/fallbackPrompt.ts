import { mortalContract } from './worlds/mortalContract';
// 生产降级提示词只有主合同视图：无工具模式带完整合同，开局/重试带路由、指针和原样子集。
// 历史冻结旧提示词已删除（2026-12-15 绽令完全隔离）：任何消融组合都只读现行主合同，不再注入旧文本。
import { coreRulesFor, P0_SETTLEMENT_SENTENCE, type AblationConfig } from '../core/ablation';
import { CORE_CONTRACT } from './coreContract';
import { EXPRESSION_TAIL_INDEX } from './expressionIntent';
import { withTransactionRules } from './transactionRules';

/** 极简合同：开局/重试一律现行主合同子集，消融开关不再换旧文本。 */
export function minimalContractFor(kind: 'opening' | 'retry', ablation: AblationConfig): string {
  return coreRulesFor(ablation, kind === 'opening' ? OPENING_CONTRACT : BARE_RETRY_CONTRACT);
}

/** 无工具降级提示词：一律现行主合同无工具视图，不按题材拼旧章节。 */
export function fallbackPromptFor(_xianxia: boolean, ablation?: AblationConfig): string {
  return ablation ? coreRulesFor(ablation, FALLBACK_PROMPT) : FALLBACK_PROMPT;
}

// —— 生产降级视图：只保留路由说明、条款指针与 CORE_CONTRACT 原样抽取，不另立规则。 ——
const NO_TOOL_FALLBACK_NOTE = '# 本轮无工具：仅用现有卷宗、事件、历史和块协议；不执行手册中提到的任何工具操作，不声称已调阅、抽牌或注册。';

/** 无工具降级是全量主合同加能力边界说明；卷宗与事件仍由 prompt.ts 另行注入。 */
export const FALLBACK_PROMPT = NO_TOOL_FALLBACK_NOTE + '\n\n' + CORE_CONTRACT;

function contractExcerpt(start: string, end?: string, fallback = ''): string {
  const from = CORE_CONTRACT.indexOf(start);
  if (from < 0) return fallback;
  const to = end ? CORE_CONTRACT.indexOf(end, from + start.length) : CORE_CONTRACT.length;
  if (to < 0) return CORE_CONTRACT.slice(from).trim();
  return CORE_CONTRACT.slice(from, to).trim();
}

function contractLine(start: string, end: string, prefix: string, fallback = ''): string {
  const excerpt = contractExcerpt(start, end);
  if (!excerpt) return fallback;
  return excerpt.split('\n').find(candidate => candidate.startsWith(prefix)) ?? fallback;
}

const PLAYER_AGENCY_VIEW = contractExcerpt('3. **玩家决定权与沉默守卫**', '\n4. **多项选择');
const OUTPUT_ORDER_VIEW = contractExcerpt('1. **总规则与每轮块顺序**', '\n2. **`[计]`');
const CLOSING_RED_LINES_VIEW = contractExcerpt('4. **收笔三条最终红线**');

/** 整包末尾的原样短索引：玩家决定权 + 输出顺序 + 收笔红线。
 *  末尾一行表达自调用索引（弱模型实测：组件段埋在长提示词中段会被漏掉，
 *  尾部短提醒不加长协议、不强制数量，纯正文更合适仍可不出）。 */
export const CORE_CONTRACT_FINAL_VIEW = [PLAYER_AGENCY_VIEW, OUTPUT_ORDER_VIEW, CLOSING_RED_LINES_VIEW, EXPRESSION_TAIL_INDEX].join('\n\n');

// OPTION_RULE_VIEW 已移除：coreContract 第 10 条不再是固定选项规则，而是"交互形式由模型决定"。
const INTERACTION_FORM_VIEW = contractExcerpt('10. **交互形式由模型决定**', '\n11. **`[摘要]`');
const RISK_FORMAT_VIEW = contractExcerpt('7. **`[险]` 风险结算**', '\n8. **`[货币]`');

/** 极简合同保留的协议子集；未选入的字段只指回主合同，不维护第二套措辞。 */
const MINIMAL_PROTOCOL_VIEW = [
  contractExcerpt('4. **多项选择与输入不符处理**', '\n5. **限知视角'),
  contractExcerpt('5. **连续性与一致性核对**', '\n\n## §07'),
  contractExcerpt('1. **开局适配表**', '\n2. **运行总禁止清单**'),
  contractExcerpt('2. **`[计]` 四行计划**', '\n3. **`[章]`'),
  contractExcerpt('3. **`[章]` 章节与参考章长**', '\n4. **`[状]`'),
  contractExcerpt('4. **`[状]` 与人物关系**', '\n5. **`[时]`'),
  contractExcerpt('5. **`[时]`、`[境]` 与 `[角色]`**', '\n7. **`[险]`'),
  RISK_FORMAT_VIEW,
  contractExcerpt('8. **`[货币]` 与交易记账指针**', '\n9. **`[终]`'),
  contractLine('9. **`[终]`、`[定]` 与交互／展示块**', '\n10. **', '- [终]'),
  INTERACTION_FORM_VIEW, // 新口径：模型自主决定交互形式
  contractExcerpt('11. **`[摘要]` 固定四项格式**', '\n\n## §08'),
].join('\n\n');

const MINIMAL_RULE_POINTERS = '规则归属：本视图是 CORE_CONTRACT 的降级子集，只执行下列已给出的协议；未提供的工具不执行；档案只用本视图列出的当前结算格式，不假装已查阅或登记。叙事与授权服从随包给出的玩家决定权与收笔红线。';
const OPENING_ROUTE = '你是小说家，依据已提交的创角结果与本局世界事实交付第 1 章或玩家本轮请求的完整作品，叙事章参考 2000 字；未定的细节按世界逻辑自然补齐，不宣布固定字段。';
const RETRY_ROUTE = '你是小说家，继续这个故事并完成本轮实际请求的交付；叙事章参考 2000 字。';

export const BARE_RETRY_CONTRACT = [RETRY_ROUTE, MINIMAL_RULE_POINTERS, MINIMAL_PROTOCOL_VIEW, CORE_CONTRACT_FINAL_VIEW].join('\n\n');
export const OPENING_CONTRACT = [OPENING_ROUTE, MINIMAL_RULE_POINTERS, MINIMAL_PROTOCOL_VIEW, CORE_CONTRACT_FINAL_VIEW].join('\n\n');

/** Actual Engine route selector. Keep all active domain/settlement modules and no-tool
 * constraints; opening/retry/minimal only select a view of the same contract. */
export function selectLifeContractView(current: string, ablation: AblationConfig, route: {
  cultivation?: boolean; phase: string; useTools: boolean; opening: boolean; retry: boolean; minimal: boolean;
  mind: boolean; airp: boolean; strategy: boolean; txSignal: boolean;
}): string {
  if (route.phase !== 'life' || !route.useTools || route.mind || route.airp || route.strategy) return current;
  if (!route.opening && !route.retry && !route.minimal) return current;
  const view = minimalContractFor(!route.retry && route.opening ? 'opening' : 'retry', ablation);
  const scoped = route.cultivation ? mortalContract(view) : view;
  const contract = ablation.settlement === true ? scoped : withTransactionRules(scoped, route.txSignal);
  return ablation.factAnchor ? contract : contract.replace(P0_SETTLEMENT_SENTENCE, '');
}
