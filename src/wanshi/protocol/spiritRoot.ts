import type { FormBlock, GameBlock } from '../types'

export const spiritStoneSeed = 217359021

export interface SpiritRootSelection {
  root: FormBlock
  custom: FormBlock | undefined
  label: string
  usesCustom: boolean
}

function isSpiritRootBlock(block: GameBlock): block is FormBlock {
  if (block.type !== 'form' || !['schoice', 'dropdown'].includes(block.kind)) return false
  const title = String(block.title || block.payload?.title || '').replace(/\s/g, '')
  const options: unknown[] = Array.isArray(block.payload?.options) ? block.payload.options : []
  if (!options.length) return false
  if (/灵根/.test(title) && !/[吗呢？?]|擅长|探查|检测|感知|是否|能否|介绍|描述/.test(title)) return true
  return /资质|天赋/.test(title) && options.filter(option => typeof option === 'string' && /灵根|五行|[单双二三四五]系/.test(option)).length >= 2
}

export function resolveSpiritRoot(blocks: GameBlock[]): SpiritRootSelection | null {
  const root = blocks.find(isSpiritRootBlock)
  if (!root || root.done) return null

  const picked = root.kind === 'schoice' ? root.payload.picked : root.payload.val
  const name = typeof picked === 'string' ? picked.trim() : ''
  const custom = blocks.find((block): block is FormBlock =>
    block.type === 'form' &&
    block.kind === 'inputline' &&
    /(?:自定义|手写|自设|其他).*灵根|灵根.*(?:自定义|手写|自设|其他)/.test(block.title),
  )
  const usesCustom = /^(?:自定义|其他|自设)(?=$|[\s（(：:·]|灵根|选项)/.test(name)
  const draft = custom ? custom.payload.val : root.payload.spiritRootDraft
  const label = usesCustom ? (typeof draft === 'string' ? draft.trim() : '') : name
  return { root, custom, label, usesCustom }
}
