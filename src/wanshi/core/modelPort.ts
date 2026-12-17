import type { Engine, EngineHooks } from './engine'
import { KEY } from '../text/storageKeys'

let EngineClass: typeof Engine | undefined
let pending: Promise<void> | undefined

// Import-only: no model request, storage writes, engine creation or deferred send.
// Unlike a rejected lazy component, a failed download must not block reading.
export function prepareModel() {
  return pending ??= import('./engine').then(m => { EngineClass = m.Engine }, () => { pending = undefined })
}

// The authoritative check remains activeApi() after the real save/profile boot.
// This is only a hint to start the two downloads in parallel for model users.
export function hasModelProfile() {
  try {
    if (document.querySelector<HTMLMetaElement>('meta[name="zz-model"]')?.content) return true
    const legacy = JSON.parse(localStorage.getItem(KEY.settings) || 'null')
    const stored = JSON.parse(localStorage.getItem(KEY.apis) || 'null')
    return !!legacy?.key || (Array.isArray(stored?.items) && stored.items.some((api:unknown) =>
      api && typeof api === 'object' && 'key' in api && api.key))
  } catch { return true }
}

// All sample entry points pass readyToWrite *before* changing drafts or inputs.
// Once active, forward synchronously, including stop, pause and pagehide. The
// lazy boundary never retries or queues a turn when the user leaves the page.
export class ModelPort {
  private instance?: Engine
  constructor(private hooks: EngineHooks) {}
  lockStaleForms?: Engine['lockStaleForms']
  getWorlds: Engine['getWorlds'] = () => []
  ready() {
    if (!this.instance && EngineClass) {
      this.instance = new EngineClass(this.hooks)
      this.instance.lockStaleForms = this.lockStaleForms
      this.instance.getWorlds = this.getWorlds
    }
    return !!this.instance
  }
  get streaming() { return !!this.instance?.streaming }
  get paused() { return !!this.instance?.paused }
  stop() { this.instance?.stop() }
  pause() { this.instance?.pause() }
  resume() { this.instance?.resume() }
  suspendCurrentTurn(...args: Parameters<Engine['suspendCurrentTurn']>) { return this.instance?.suspendCurrentTurn(...args) }
  stoppableText(...args: Parameters<Engine['stoppableText']>) { return this.instance?.stoppableText(...args) }
  send(...args: Parameters<Engine['send']>) { return this.instance?.send(...args) }
  retry(...args: Parameters<Engine['retry']>) { return this.instance?.retry(...args) }
}

