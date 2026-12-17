// Optional post-commit structural check. Never await it in the turn or use its result.
type Observer = { observeSaved(parts:unknown[], validated:true):Promise<unknown>; stop():void; dispose():void }
declare const __SGR_AUDIT_ENABLED__: boolean
function createAudit() {
  let serial = 0, disposed = false, active: Observer | undefined
  function stop() {
    ++serial
    active?.stop()
  }
  return {
    stop,
    dispose() { disposed = true; stop(); active?.dispose(); active = undefined },
    async saved(spec:unknown) {
      const ticket = serial
      try {
        if (disposed || !/^https?:$/.test(location.protocol) || typeof Worker !== 'function') return
        const path = './r22/observer.mjs'
        const url = new URL(path, import.meta.url)
        if (url.origin !== location.origin) return
        if (!active) {
          const { createSgrAudit } = await import(/* @vite-ignore */ url.href)
          if (disposed || serial !== ticket) return
          active = createSgrAudit() as Observer
        }
        await active.observeSaved([{ kind:'composition', spec }], true)
      } catch { /* Missing or blocked observer: no DOM fallback, mutation, or replay. */ }
    }
  }
}
export const createTurnAudit = __SGR_AUDIT_ENABLED__ ? createAudit : undefined
