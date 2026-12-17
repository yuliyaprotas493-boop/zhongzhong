import type { GameState } from '../types'
import type { LifeCalculationBasis } from '../genui/renderer/submission'
import { getGenreMeta, isXianxia } from '../text/genreMeta'
import { GENRE_LIFE_STAGE, LIFE_STAGE } from './chapters'

export function buildUserContext(text: string, st: GameState, img: unknown = null, injected: readonly string[] = []): string {
  const genre = getGenreMeta(st.genre);
  // REPORT-263：最近决定只列 12 条，超帽明说未列数（shown+未列=全量），
  // 只报数不报被截内容；恰帽无新字段，请求逐字不变。
  const decisionsOmitted = Math.max(0, (st.decisions?.length ?? 0) - 12);
  return JSON.stringify({
    ...(isXianxia(genre.id) ? {} : { 本局题材: genre.label }),
    当前阶段: st.phase === 'character' ? '创角'
      : isXianxia(genre.id) ? LIFE_STAGE : GENRE_LIFE_STAGE,
    创角进度: st.phase === 'character' ? { 已确定: st.character } : st.character,
    五维状态: st.stats,
    最近决定: (st.decisions ?? []).slice(-12),
    ...(decisionsOmitted ? { 最近决定说明: `另有${decisionsOmitted}条较早决定未列，勿当不存在` } : {}),
    玩家输入: text,
    // 批 D（v1.3.60）：收件箱里排给下一次 pre-step 的注入上下文（inject/steer 的文本）；
    // 没有注入时不出现这个字段，本轮请求与原来逐字相同。
    ...(injected.length ? { 注入上下文: injected } : {}),
    ...(img ? { 玩家附图: '有，请结合本条消息所附图片内容' } : {}),
  });
}


/** Request-only context. Never claim that a projection is a chosen action,
 * actual settlement, or part of the authored player input. */
export function withLifeCalculationBasis(content:string, items:readonly LifeCalculationBasis[]|undefined):string {
  if (!items?.length) return content;
  return JSON.stringify({
    ...JSON.parse(content),
    界面试算依据: {
      说明: '以下为当前确认方案已经显示的计算结果与公式，只供续写参考。不是玩家原话、额外行动授权或已经发生的结算。',
      项目: items,
    },
  });
}
