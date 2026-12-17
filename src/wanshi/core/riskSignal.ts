// v1.3.133 R2 风险信号检测：consequences 按需加载。
import type { GameState } from '../types';

/**
 * 检测本轮是否存在风险/取舍/裁决信号，决定是否注入 consequences 规则。
 * 信号包括：
 * 1. 玩家输入包含风险/交易/裁决关键词
 * 2. 最近正文出现 [险] 标记
 * 3. focus 包含风险相关描述
 */
export function detectRiskSignal(st: GameState, focus: string, playerInput?: string): boolean {
  // 1. 玩家输入信号
  const input = (playerInput ?? '').toLowerCase();
  const riskKeywords = ['风险', '危险', '交易', '承诺', '代价', '后果', '取舍', '赌', '险'];
  const hasInputSignal = riskKeywords.some(kw => input.includes(kw));

  // 2. 最近正文中有未结[险]（从 messages 末 2 条 assistant 消息扫描）
  const recentAssistant = (st.messages ?? [])
    .filter(m => m.role === 'assistant' && m.turnKind !== 'meta')
    .slice(-2)
    .map(m => m.content);
  const recentHistory = recentAssistant.join('\n');
  const hasPendingRisk = recentHistory.includes('[险]');

  // 3. focus 包含风险/取舍描述
  const hasFocusRisk = !!focus && (focus.includes('风险') || focus.includes('代价') || focus.includes('取舍'));

  return hasInputSignal || hasPendingRisk || hasFocusRisk;
}
