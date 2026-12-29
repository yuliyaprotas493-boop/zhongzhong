import { hasMainConversation } from '../core/mainConversation'
import { displayNameOf, isApiConfigured, presetOwnModel, type ApiModel, type ApiProfile } from '../core/storage'
import type { GameState } from '../types'

// 空档和普通聊天没有故事账本。不要用题材、旧的角色名或接口配置来推断。
export function hasStorySettings(state: GameState): boolean {
  return !state.chat && hasMainConversation(state)
}

export type ModelChoice = { profile: ApiProfile; model: ApiModel }

export function modelDraft(model?: ApiModel) {
  return {
    displayName: model?.displayName ?? '', group: model?.group ?? '',
    contextWindow: model?.contextWindow ? String(model.contextWindow) : '',
    vision: model?.vision ?? null, toolUse: model?.toolUse ?? null, reasoning: model?.reasoning ?? null,
  }
}

export function hasModelEdits(draft: ReturnType<typeof modelDraft>, model?: ApiModel) {
  const saved = modelDraft(model)
  return (Object.keys(saved) as (keyof typeof saved)[]).some(key => saved[key] !== draft[key])
}

export function profileDraft(profile?: ApiProfile) {
  return {
    name: profile?.name ?? '', url: profile?.url ?? '', key: profile?.key ?? '',
    models: profile?.models.map(model => ({ ...model })) ?? [{ id: '', enabled: true } as ApiModel],
    model: profile?.model ?? '', model2: profile?.model2 ?? '',
    size: profile?.size ?? '1024x1024', thinking: profile?.thinking ?? 'low',
  }
}

// 比较时不序列化密钥，也不为离开确认另存一份接口。空白的待填模型行不会落盘。
export function hasProfileEdits(form: ReturnType<typeof profileDraft>, profile?: ApiProfile) {
  const saved = profile?.models ?? []
  const models = form.models.filter(model => model.id.trim())
  return form.key !== (profile?.key ?? '') || form.url !== (profile?.url ?? '') ||
    form.name !== (profile?.name ?? '') || form.model !== (profile?.model ?? '') ||
    form.model2 !== (profile?.model2 ?? '') || form.size !== (profile?.size ?? '1024x1024') ||
    form.thinking !== (profile?.thinking ?? 'low') || models.length !== saved.length ||
    models.some((model, i) => model.id !== saved[i].id || model.enabled !== saved[i].enabled ||
      hasModelEdits(modelDraft(model), saved[i]))
}

/** 切换列表不是接口管理器：不能立即使用的项目只在管理页出现。 */
export function modelChoices(profiles: readonly ApiProfile[]): ModelChoice[] {
  return profiles.filter(isApiConfigured).flatMap(profile => {
    const own = presetOwnModel(profile)
    return profile.models.filter(model => model.enabled && model.id.trim() && (!own || model.id === own))
      .map(model => ({ profile, model }))
  })
}

export function groupedChoices(choices: readonly ModelChoice[], query: string) {
  const groups = new Map<string, { profile: ApiProfile; entries: ModelChoice[] }>()
  const term = query.trim().toLowerCase()
  for (const entry of choices) {
    const { profile, model } = entry
    if (term && ![displayNameOf(model), model.id, profile.name].some(name => name.toLowerCase().includes(term))) continue
    const group = groups.get(profile.id) ?? { profile, entries: [] }
    group.entries.push(entry)
    groups.set(profile.id, group)
  }
  return [...groups.values()]
}
