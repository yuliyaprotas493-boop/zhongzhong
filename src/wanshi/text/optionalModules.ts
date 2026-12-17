// 可选模块按需注入
// AIRP 和策略引擎规则只在信号命中时注入

import { AIRP_RULES } from './airpRules';
import { STRATEGY_RULES } from './strategyRules';

/**
 * 将可选模块（AIRP、策略引擎）按信号注入到核心合同中
 * 注入位置：§05 因果、策略与高潮 段落内
 *
 * @param base 基础合同文本（CORE_CONTRACT）
 * @param airpSignalHit AIRP 信号是否命中
 * @param strategySignalHit 策略信号是否命中
 * @returns 注入可选模块后的合同文本
 */
export function withOptionalModules(
  base: string,
  airpSignalHit: boolean,
  strategySignalHit: boolean
): string {
  let result = base;

  // AIRP 模块注入到 §01 末尾（§01.8 位置）
  if (airpSignalHit) {
    result = result.replace(
      /8\. \*\*独占式恋爱规则按需加载\*\*：[^\n]+/,
      `8. ${AIRP_RULES}`
    );
  }

  // 策略引擎注入到 §05.3 位置
  if (strategySignalHit) {
    result = result.replace(
      /3\. \*\*策略规则按需加载\*\*：[^\n]+/,
      `3. ${STRATEGY_RULES}`
    );
  }

  return result;
}
