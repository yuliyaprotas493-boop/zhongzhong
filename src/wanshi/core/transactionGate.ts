// 154 交易记账规则按需加载：交易信号判定。
// 判定表直接复用 105 门控调用任务书（105-gated-call-task.md）的原文，三者任一命中即触发，
// 宁可误触发，不可漏触发：
//   1. 金额数字（阿拉伯数字或中文数字）+ 货币单位（灵石/块/两/碎银/金/银）出现；
//   2. 交易动词（买/卖/付/花/借/还/欠/赊/抵押/典当/成交/结账）出现；
//   3. 物品在册比对命中（行囊/图鉴/同轮买入）。
// 检测跑在提示词组装之前，扫本轮输入（用户消息、当前状态、章节上下文），不是模型生成完的正文。
// 模型自己现编出来的交易由 105 门控调用兜底，不归这一刀管。
//
// 匹配精度的两处收紧（只改“算不算出现”，不改表本身；误触发的代价只是当轮多给约 300 字规则）：
//   1. 裸“块”不算货币单位——“一块石头”里的块不是钱；只有“块灵石”才算。
//      “三块”单独出现也不触发（歧义太大，真交易时同轮一般还有动词或“灵石”二字兜底）。
//   2. 单字动词排除常见非交易合成词——“还是”里的还、“花开”里的花、“借口”里的借、
//      “三金丹”里的金、“三两个人”里的两不是交易；多字动词（抵押/典当/成交/结账）无歧义，直接匹配。
import { peekTujian } from './tujian';
import type { GameState } from '../types';

const NUMERAL = String.raw`(?:\d+(?:\.\d+)?|[一二三四五六七八九十百千万两]+)`;
/** 金额 + 货币单位。两作单位时后须跟银/金/钱/子/碎/黄、标点、空白、句末或交易动词，
    否则“三两个人”之类的“两”会被误认成单位。 */
const AMOUNT_CURRENCY = new RegExp(
  NUMERAL + String.raw`\s*(?:灵石|碎银|块灵石|金(?![丹光色刚])|银(?![针光色])|两(?=[银金钱子碎黄，。！？；、\s]|$|买|卖|付|给|交|花|借|还|欠|赊))`,
  'u',
);
const VERB_MULTI = /(?:抵押|典当|成交|结账|偿还|归还)/u;
const VERB_SINGLE = new RegExp(
  [
    '买',
    '卖',
    '付(?![诸托])',
    '花(?![开朵瓣香草园丛枝叶木前月海瓶篮圃])',
    '借(?![口助此机])',
    // “还剩”“还有”问存量，本身不是还款。偿还、归还及同句的其他交易信号仍单独命中。
    '还(?![是好原没未不在想要得需请记剩有])',
    '欠',
    '赊',
  ].join('|'),
  'u',
);

export interface TransactionSignalInput {
  /** 本轮玩家输入原文。 */
  playerInput: string;
  /** 章节上下文：上轮正文 / focus（玩家输入 + 已选方向）。 */
  contextText?: string;
  /** 当前状态：待核对账目等与交易有关的存量文本。 */
  ledgerText?: string;
  /** 在册物品名（行囊 + 图鉴，含别名；单字名不参与比对）。 */
  itemNames?: string[];
}

export interface TransactionSignal {
  hit: boolean;
  /** 命中了哪条信号（供日志与测试断言；无信号时为空）。 */
  reasons: string[];
}

/** 按 105 判定表扫一遍：三者任一命中即触发。 */
export function detectTransactionSignal(input: TransactionSignalInput): TransactionSignal {
  const reasons: string[] = [];
  const text = [input.playerInput, input.contextText ?? '', input.ledgerText ?? '']
    .filter(Boolean)
    .join('\n');
  const amount = AMOUNT_CURRENCY.exec(text);
  if (amount) reasons.push(`金额+货币：${amount[0]}`);
  const verb = VERB_MULTI.exec(text) ?? VERB_SINGLE.exec(text);
  if (verb) reasons.push(`交易动词：${verb[0]}`);
  const names = (input.itemNames ?? []).filter(name => name.length >= 2);
  const hitItem = names.find(name => text.includes(name));
  if (hitItem) reasons.push(`在册物品：${hitItem}`);
  return { hit: reasons.length > 0, reasons };
}

/** 在册物品名：行囊（dash.items）+ 图鉴（物品/货币类条目名与别名）。 */
export function collectTransactionItemNames(st: GameState): string[] {
  const names = new Set<string>();
  for (const item of st.dash?.items ?? []) {
    if (item.name?.length >= 2) names.add(item.name);
  }
  for (const entry of Object.values(peekTujian(st).entries)) {
    if (entry.kind !== '物品' && entry.kind !== '货币') continue;
    if (entry.name?.length >= 2) names.add(entry.name);
    for (const alias of entry.aliases ?? []) {
      if (alias.length >= 2) names.add(alias);
    }
  }
  return [...names];
}

function extractPlayerInput(content: string): string {
  try {
    const input = JSON.parse(content)?.玩家输入;
    if (typeof input === 'string') return input;
  } catch { /* 不是 JSON，直接用原文 */ }
  return content;
}

/** 从 GameState 拼检测输入：本轮玩家输入（优先显式传入）、上轮正文、未关闭的待核对账目、在册物品名。 */
export function transactionSignalInputFromState(st: GameState, playerInput?: string): TransactionSignalInput {
  const messages = st.messages ?? [];
  const lastUser = [...messages].reverse().find(message => message.role === 'user' && message.turnKind !== 'meta');
  const lastAssistant = [...messages].reverse().find(message => message.role === 'assistant' && message.turnKind !== 'meta');
  const pending = (st.ledger?.pending ?? [])
    .filter(entry => !entry.closedBy)
    .map(entry => `${entry.reason} ${entry.raw}`)
    .join('\n');
  return {
    playerInput: playerInput ?? (lastUser ? extractPlayerInput(lastUser.content) : ''),
    contextText: lastAssistant?.content ?? '',
    ledgerText: pending,
    itemNames: collectTransactionItemNames(st),
  };
}
