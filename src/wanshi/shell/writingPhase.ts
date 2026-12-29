export type WritingPhase = 'idle' | 'preparing' | 'running' | 'paused' | 'saving' | 'settling'
export interface WriterStatus {
  transport: 'idle' | 'running' | 'paused'
  saving: boolean
  preparing: boolean
  pending: boolean
}

/** Saving supersedes cancellation, and settling must never expose a second send. */
export function writingPhase(status: WriterStatus): WritingPhase {
  if (status.saving) return 'saving'
  if (status.preparing) return 'preparing'
  if (status.transport !== 'idle') return status.transport
  return status.pending ? 'settling' : 'idle'
}

export function canSubmit(phase: WritingPhase, text: string, hasAlternative: boolean) {
  return phase === 'idle' && (!!text.trim() || hasAlternative)
}
