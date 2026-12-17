// MIND 场景能力档案登记表（REPORT-082，合流副本预演，默认关
// 供给链的一环）：只登记真实量跑测过的模型，数值逐字取
// REPORT-017 生产章长（1800–2400 字整轮混排）原始分数
// scene-whole1800-raw.json（2026-12-11T20:43:26.784Z，
// 每臂 6 场景×5=30 样本，其中 15 例应出行）：
// - muse-ember-1.1-free：parse 15/15、F1 1.0、误出行 0。
// - subq-savant-1.4-free：parse 13/13、F1 0.911、误出行 0；
//   无约束臂 REPORT-012 误出行 2、加「不得自创入场者」
//   约束 REPORT-013 才过门，故 constraintRequired=true，
//   约束句须常驻（sceneGateWire 据此给句）。
// parseRate 口径同原始分数：已出行行中可解析占比；漏出行
// 由 F1 的 recall 面承担（subq 出行率 0.867、F1 0.911）。
//
// 查表只认精确 modelId（trim 后逐字相等）：未登记、近似名、
// 同名不同渠道、大小写不同一律 null 按 weak——能力靠实测
// 确认，不靠名称推断（全局架构约束）。生产预置模型尚未量跑
// [场] 协议，翻开关仍 weak，这是如实状态不是缺陷；量跑
// 登记新模型时在此加一条并附原始分数出处，不许估数。
import type { MindSceneCapabilityProfile } from './types';

export const MIND_SCENE_CAPABILITY_REGISTRY: Readonly<
  Record<string, Readonly<MindSceneCapabilityProfile>>
> = Object.freeze({
  'opencode-go/muse-ember-1.1-free': Object.freeze({
    modelId: 'opencode-go/muse-ember-1.1-free',
    sceneParseRate: 1,
    sceneF1: 1,
    spuriousLines: 0,
    sampleCount: 30,
    constraintRequired: false,
    verifiedAt: '2026-12-11T20:43:26.784Z',
  }),
  'opencode-go/subq-savant-1.4-free': Object.freeze({
    modelId: 'opencode-go/subq-savant-1.4-free',
    sceneParseRate: 1,
    sceneF1: 0.911,
    spuriousLines: 0,
    sampleCount: 30,
    constraintRequired: true,
    verifiedAt: '2026-12-11T20:43:26.784Z',
  }),
});

/** 精确查表：命中返回副本（改返回值不污染登记表），
 *  未登记/坏形状返回 null（weak，fail-closed）。 */
export function lookupMindSceneCapabilityProfile(
  modelId?: string | null,
): MindSceneCapabilityProfile | null {
  if (typeof modelId !== 'string') return null;
  // 原型键（constructor/__proto__/toString 等）不是登记项：
  // 只认自有键，未登记一律 null（REPORT-101 探针）。
  if (!Object.hasOwn(MIND_SCENE_CAPABILITY_REGISTRY, modelId.trim()))
    return null;
  const profile = MIND_SCENE_CAPABILITY_REGISTRY[modelId.trim()];
  return profile ? { ...profile } : null;
}
