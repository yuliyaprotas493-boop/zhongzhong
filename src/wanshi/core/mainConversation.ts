import type { GameState } from '../types'
import { preparedOpening } from './storyStart'

// A fresh, unstarted slot is the only place that offers the empty composer.
// An in-progress opening also owns this slot even before the first reply.
export function hasMainConversation(state?: GameState | null): boolean {
  return !!state && !!(state.chat || state.ended || state.phase !== 'character'
    || state.messages.length || preparedOpening(state) || state.step > 0 || Object.keys(state.character ?? {}).length)
}

// Legacy automatic labels are a display concern, never a save rename.
// Never derive a title from a private first message.
export function chatSaveName(name: string): string {
  return name.trim().replace(/^新对话(?=$|\s*[·.\d（）() ]+$)/, '对话存档') || '对话存档'
}

export function storySaveName(name: string, genre: string, firstTitle?: string): string {
  const label = name.trim()
  const automatic = !label || label === genre || /^存档\s*[\d一二三四五六七八九十]+$/.test(label)
    || (label.startsWith(genre) && /^\s*·\s*\d+$/.test(label.slice(genre.length)))
  return automatic ? firstTitle?.trim() || label || genre : label
}
