// Switch configuration only. Keep this module free of prompt text so the
// first-screen runtime can read experiment state without downloading the
// core contract / opening book (those live in ablation.ts, send-path only).
//
// 2026-12-15 清理：只保留真生效的开关。旧 130 选项节/题材句/开局问答句/
// 文学核心/极简五段/事实卡/弱化细纲等假开关已删——旧文本早已完全隔离，
// 那些开关读了也无效果，留着只会让人以为实验还在跑。旧存档/回放记录里
// 的多余字段直接忽略，不影响读取。
import { SETTLEMENT_EXPERIMENT_KEY } from '../text/storageKeys';
import type { StorageLike } from './kernel/adapters/browserEventStore';

export interface AblationConfig {
  /** 三层加载（L1 情境注入 + L2 资料目录索引）。生产默认开。 */
  layers130: boolean;
  /** 事实锚定 + P0 稳定性句（沉默句、[账]结算句、沉默守卫）。生产默认开。 */
  factAnchor: boolean;
  /** 四行计划（[计]）是否要求生成。false 时合同不再要求写 [计]，
      解析器照旧解析（旧档兼容）。生产默认开。 */
  planLines: boolean;
  /** v2 结算传输层：正文后只报 [报] 事实行，程序原子结算；
      创作口径、世界供给、表达供给与主路径完全一致，只换结算块。
      缺省关闭。 */
  settlement?: boolean;
}

/** v2 结算判定：只认 settlement 本身，不再与极简合同/无工具/弱化细纲捆绑。
    提示词、解析抑制与结算挂接共用这一判定。 */
export function isE13Ablation(ablation: AblationConfig): boolean {
  return ablation.settlement === true;
}

function resolveSwitchStorage(provided?: StorageLike | null): StorageLike | null {
  if (provided) return provided;
  try {
    const ls = (globalThis as unknown as { localStorage?: StorageLike }).localStorage;
    if (ls && typeof ls.getItem === 'function' && typeof ls.setItem === 'function') return ls;
  } catch { /* 取不到就当没有开关记录 */ }
  return null;
}

/**
 * v2 结算实验开关（设置「功能试用」页）。没存过 = 关（默认关）；只认 '1' 为开。
 */
export function isSettlementExperimentEnabled(storage?: StorageLike | null): boolean {
  const store = resolveSwitchStorage(storage);
  if (!store) return false;
  try {
    return store.getItem(SETTLEMENT_EXPERIMENT_KEY) === '1';
  } catch {
    return false;
  }
}

/** 写 v2 结算实验开关（'1' 开 / '0' 关，立即落盘）。 */
export function setSettlementExperimentEnabled(enabled: boolean, storage?: StorageLike | null): void {
  const store = resolveSwitchStorage(storage);
  if (!store) return;
  try {
    store.setItem(SETTLEMENT_EXPERIMENT_KEY, enabled ? '1' : '0');
  } catch { /* 写不进去就当没存过，下次读回默认关 */ }
}

/** 生产默认：三层加载、事实锚定、四行计划全开，v2 结算关。 */
export const ABLATION_DEFAULT: AblationConfig = {
  layers130: true, factAnchor: true, planLines: true,
};

const OFF: AblationConfig = {
  layers130: false, factAnchor: false, planLines: true,
};

/** 历史预设名保留给跑批 harness 用 --ablation 取；假开关删除后，
    只剩假开关差异的预设与 E0 等价，如实标注，不再假装是独立实验组。 */
export type AblationPreset = 'E0' | 'E1' | 'E2' | 'E3' | 'E4' | 'E5' | 'E6' | 'E7' | 'E8' | 'E9' | 'E10' | 'E11' | 'E12' | 'E13';
export const ABLATION_PRESETS: Record<AblationPreset, AblationConfig> = {
  E0: { ...OFF },
  E1: { ...OFF }, // 旧选项节已删，与 E0 等价
  E2: { ...OFF }, // 旧题材句已删，与 E0 等价
  E3: { ...OFF }, // 旧开局问答句已删，与 E0 等价
  E4: { ...OFF, layers130: true },
  E5: { ...OFF }, // 文学核心假开关已删，与 E0 等价
  E6: { ...OFF, factAnchor: true },
  E7: { ...OFF, factAnchor: true }, // 极简五段已退场，与 E6 等价
  E8: { ...OFF, planLines: false },
  E9: { ...OFF, factAnchor: true, planLines: false },
  E10: { ...OFF }, // 无工具由引擎按结算/降级决定，不再是消融开关
  E11: { ...OFF, factAnchor: true },
  E12: { ...OFF, factAnchor: true }, // 事实卡随极简五段退场
  // E13 = 生产默认 + v2 结算传输层。人生轮无工具由引擎按结算判定执行
  // （写工具能绕过结算器直接写状态，与唯一提交入口冲突），创角轮不受影响。
  E13: { ...ABLATION_DEFAULT, settlement: true },
};
