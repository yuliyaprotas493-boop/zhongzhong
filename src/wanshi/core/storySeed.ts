import { ref } from 'vue'
import type { GameState } from '../types'
import { leadingWireEnvelope } from '../genui/fenceAlias'
import { activeSlot } from './storage'
import { providers, produce } from './seedServices'
import { summaryFingerprint } from './historySummary'
import { narrativeLines } from './loopRecall'
import {
  changeSeed,
  claimSeed,
  type SeedKey,
  type SeedKind,
  seedRecords,
  deskState,
  trimSeeds,
} from './seedStore'

export const viewingSeed = ref('')
export const seedRevision = ref(0)
export const pendingSeeds = ref(new Set<string>())

export function deskKey(slot: string, branch: string, st: GameState): SeedKey {
  const t = st.timeline
  return [slot, branch, t ? String(t.iteration) + '/' + (st.messages[t.boundary]?.id ?? t.boundary) : 'book']
}
export async function seedGuide(st: GameState) {
  const cfg = providers(),
    slot = activeSlot()
  if (!cfg || !slot) return
  const key = deskKey(slot.id, slot.branchId || '', st)
  const [desk, records] = await Promise.all([deskState(key), seedRecords(key[0], key[1])])
  const visible = new Set(st.messages.slice((st.timeline?.boundary ?? -1) + 1).map((m) => m.id))
  const votes = new Map<string, number>()
  const recent: string[] = []
  for (const r of records.filter((r) => visible.has(r.key[2])).sort((a, b) => b.at - a.at)) {
    const kind = r.kind ?? '画一张'
    if (r.liked || r.disliked) votes.set(kind, (votes.get(kind) || 0) + (r.liked ? 1 : -1))
    if (recent.length < 3 && (r.state === 'ready' || r.state === 'pending')) recent.push(kind)
  }
  const preference = desk.adopted.map((p) => p.text)
  const hint =
    '\n必要旧事先用可用的回读工具核实，再写正文。普通选项和常规表格继续直接写在正文里；只在有期待、紧张、参与感或情感回响的关键节点决定是否委托可视化/互动：重要人物初登场、大场面、正面交锋、突破或情绪高光时优先委托 画一张，普通过场、重复效果、未揭示秘密不委托。值得留画或复杂可视化交互时，首行「[计] 经营 :: …」末尾附 @助(类型)，仅选一项：' +
    cfg.available.join('、') +
    '。可视化用于探索已公开的关系、方位或线索；组件用于辅助模型制作动态 SVG 图解或复杂交互小游戏。画面细节写进正文。' +
    (recent.length ? '近期已做：' + recent.join('、') + '。' : '') +
    (votes.size ? '玩家反馈分（正数偏好，负数少用）：' + JSON.stringify(Object.fromEntries(votes)) : '')
  return { hint, preference }
}

/** 代码硬规则判定：哪些重大节点即使主模型没写 @助(画一张) 也必须自动留画 */
export function isMandatoryImageMoment(st: GameState, index: number): boolean {
  const source = st.messages[index]
  if (st.chat || st.phase !== 'life' || !source?.id || source.role !== 'assistant' || source.turnKind === 'system') return false
  const boundary = (st.timeline?.boundary ?? -1) + 1
  const assistantLifeMsgs = st.messages.slice(boundary, index + 1).filter(m => m.role === 'assistant' && m.turnKind !== 'system')
  // 1) 首幕开场必画
  if (assistantLifeMsgs.length === 1) return true
  const raw = source.content
  // 2) 开新章 / 境界变化 / 终局 / 生死级险情必画
  if (/^\s*\[章\]/m.test(raw)) return true
  if (/^\s*\[境\]/m.test(raw)) return true
  if (/^\s*\[终\]/m.test(raw)) return true
  if (/^\s*\[险\][^\n]*danger=lethal/m.test(raw)) return true
  return false
}

function buildSceneInput(st: GameState, index: number, kind: SeedKind) {
  const source = st.messages[index]
  if (!source?.id || source.role !== 'assistant' || source.turnKind === 'system') return
  const scene = narrativeLines(source).join('\n')
  if (!scene || scene.length > 24000) return
  const previous: string[] = []
  for (
    let i = index - 1;
    i >= Math.max((st.timeline?.boundary ?? -1) + 1, index - 10) && previous.length < 2;
    i--
  ) {
    const text = narrativeLines(st.messages[i]).join('\n')
    if (text) previous.unshift(text.slice(-900))
  }
  return { previous, scene, kind }
}

export function seedContext(st: GameState, index: number) {
  const source = st.messages[index]
  if (
    st.chat ||
    st.phase !== 'life' ||
    !source?.id ||
    source.role !== 'assistant' ||
    source.turnKind === 'system'
  )
    return
  const wire = leadingWireEnvelope(source.content)?.rest ?? source.content
  const intent =
    /^\[计\][ \t]*经营[ \t]*(?:::|：)[^@\r\n]+@助[（(](画一张|朗读|短片|小游戏|人物卡|可视化|组件)[)）][ \t]*(?:\r?\n|$)/u.exec(
      wire.trimStart(),
    )
  if (intent) return buildSceneInput(st, index, intent[1] as SeedKind)
  // 重大节点硬兜底：已配置绘图接口时必定生成一张
  if (providers()?.available.includes('画一张') && isMandatoryImageMoment(st, index)) {
    return buildSceneInput(st, index, '画一张')
  }
}

/** 玩家主动点击「画一张」：绕过模型判定，直接为指定幕生成图片并存入种子圆 */
export async function requestManualSeedImage(
  st: GameState,
  index: number,
  current: () => GameState,
  signal: AbortSignal,
): Promise<'started' | 'already' | 'unavailable' | 'failed'> {
  const cfg = providers()
  const slot = activeSlot()
  if (!cfg || !cfg.available.includes('画一张') || !slot) return 'unavailable'
  const context = buildSceneInput(st, index, '画一张')
  if (!context) return 'unavailable'
  const { id, content } = st.messages[index]
  const key: SeedKey = [slot.id, slot.branchId || '', id!]
  function valid() {
    const owner = activeSlot()
    const source = current().messages[index]
    return (
      !signal.aborted &&
      owner?.id === key[0] &&
      (owner.branchId || '') === key[1] &&
      source?.id === key[2] &&
      source.content === content
    )
  }
  if (!valid()) return 'unavailable'
  try {
    await claimSeed(
      key,
      '画一张',
      summaryFingerprint(String(st.timeline?.iteration ?? 0), context.scene.replace(/\s/g, '')),
    )
  } catch (error) {
    if ((error as Error).name === 'ConstraintError') return 'already'
    throw error
  }
  pendingSeeds.value.add(key[2])
  seedRevision.value++
  try {
    if (!valid()) throw Error('expired')
    const asset = await produce(
      cfg,
      '画一张',
      { previous: context.previous, scene: context.scene },
      valid,
      signal,
    )
    if (!valid()) throw Error('expired')
    await changeSeed(key, { shape: asset?.shape }, asset?.blob, !asset)
    if (asset) await trimSeeds(key[0], key[1], viewingSeed.value).catch(() => {})
    return asset ? 'started' : 'failed'
  } catch (error) {
    await changeSeed(key, {}, undefined, true)
    throw error
  } finally {
    pendingSeeds.value.delete(key[2])
    seedRevision.value++
  }
}

// Configuration stays in memory for this attempt only. Never serialize credentials into TurnOptions.
export function prepareSeed() {
  const cfg = providers()
  if (!cfg) return
  return async (st: GameState, index: number, current: () => GameState, signal: AbortSignal) => {
    const slot = activeSlot()
    const context = seedContext(st, index)
    if (!slot || !context || !cfg.available.includes(context.kind)) return
    const { id, content } = st.messages[index]
    const key: SeedKey = [slot.id, slot.branchId || '', id!]
    function valid() {
      const owner = activeSlot()
      const source = current().messages[index]
      return (
        !signal.aborted &&
        owner?.id === key[0] &&
        (owner.branchId || '') === key[1] &&
        source?.id === key[2] &&
        source.content === content &&
        JSON.stringify(providers()) === JSON.stringify(cfg)
      )
    }
    if (!valid()) return
    try {
      await claimSeed(
        key,
        context.kind,
        summaryFingerprint(String(st.timeline?.iteration ?? 0), context.scene.replace(/\s/g, '')),
      )
    } catch (error) {
      if ((error as Error).name === 'ConstraintError') return
      throw error
    }
    pendingSeeds.value.add(key[2])
    seedRevision.value++
    try {
      if (!valid()) throw Error('expired')
      const asset = await produce(
        cfg,
        context.kind,
        { previous: context.previous, scene: context.scene },
        valid,
        signal,
      )
      if (!valid()) throw Error('expired')
      await changeSeed(key, { shape: asset?.shape }, asset?.blob, !asset)
      if (asset) await trimSeeds(key[0], key[1], viewingSeed.value).catch(() => {})
    } catch (error) {
      await changeSeed(key, {}, undefined, true)
      if (valid() || signal.reason?.name === 'TimeoutError') throw error
    } finally {
      pendingSeeds.value.delete(key[2])
      seedRevision.value++
    }
  }
}
