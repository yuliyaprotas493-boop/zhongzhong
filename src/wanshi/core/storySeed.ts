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
    '\n必要旧事先用可用的回读工具核实，再写正文。普通选项和常规表格继续直接写在正文里；只在有期待、紧张、参与感或情感回响的关键节点决定是否委托可视化/互动：路人按情节作用判断，普通过场、重复效果、未揭示秘密不委托。值得留画或复杂可视化交互时，首行「[计] 经营 :: …」末尾附 @助(类型)，仅选一项：' +
    cfg.available.join('、') +
    '。可视化用于探索已公开的关系、方位或线索；组件用于辅助模型制作动态 SVG 图解或复杂交互小游戏。画面细节写进正文。' +
    (recent.length ? '近期已做：' + recent.join('、') + '。' : '') +
    (votes.size ? '玩家反馈分（正数偏好，负数少用）：' + JSON.stringify(Object.fromEntries(votes)) : '')
  return { hint, preference }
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
  if (!intent) return
  const kind = intent[1] as SeedKind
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
