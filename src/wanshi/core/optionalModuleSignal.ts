// 可选模块信号检测：AIRP 与策略引擎按需加载。
// 信号来源：本局适配表（chronicle['适配表'] 字符串）+ 玩家本轮输入。
import type { GameState } from '../types';

function adaptationText(st: GameState): string {
  const chronicle = (st as any)?.chronicle;
  const table = chronicle?.['适配表'];
  return typeof table === 'string' ? table : '';
}

/** 独占式恋爱：适配表或玩家输入明确出现「独占式恋爱/独占恋爱」才命中，不从恋爱本身推断。 */
export function detectAIRPSignal(st: GameState, playerInput = ''): boolean {
  const table = adaptationText(st);
  const enabledInTable = /独占式?恋爱[^。\n]*(开|启用|是|：\s*独占)/.test(table)
    && !/独占式?恋爱[^。\n]*(关|无|不启用|未启用)/.test(table);
  const explicitChoice = /(启用|开启|选择|采用|设为)[^。\n]{0,12}(独占式?恋爱)|独占式?恋爱[^。\n]{0,8}(启用|开启)/.test(playerInput);
  return enabledInTable || explicitChoice;
}

/** 策略引擎：适配表启用规则博弈，或玩家输入含明确策略词。 */
export function detectStrategySignal(st: GameState, playerInput: string, contextText = ''): boolean {
  const table = adaptationText(st);
  if (/规则博弈[^。\n]*(开|启用|是)/.test(table) && !/规则博弈[^。\n]*(关|无|不启用|未启用)/.test(table)) return true;
  return /(启用|开启|采用)[^。\n]{0,12}(规则博弈|策略规则|策略引擎)/.test(playerInput);
}
