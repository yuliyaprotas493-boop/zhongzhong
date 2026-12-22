// Projection of ONE unfinished line only. The committed parser always receives
// the original UTF-16 text. A hard protocol marker stays hidden; an unmatched "{"
// can be made visible again by a later "}", even after a hard marker.
export class PendingProse {
  private head: 'start' | 'hash' | 'marks' | 'digits' | 'hidden' | 'text' = 'start'
  private text = ''
  private visible = ''
  private markEnd = 0
  private beforeBrace?: string
  private beforeColon?: string
  private sealed = false

  get value(): string {
    return this.head === 'text' || this.head === 'digits' ? this.beforeBrace ?? this.visible : ''
  }

  feed(chunk: string): void {
    if (!chunk || this.head === 'hidden') return
    if (this.head === 'start') {
      chunk = chunk.trimStart()
      if (!chunk) return
      if (/^[>｜|{<~\x60\[［【:]/.test(chunk)) { this.head = 'hidden'; return }
      this.head = chunk[0] === '#' ? 'hash' : /^\d/.test(chunk) ? 'digits' : 'marks'
    }
    if (this.head === 'hash') {
      const next = chunk[this.text.length === 0 ? 1 : 0]
      if (next && /\s/.test(next)) { this.head = 'hidden'; return }
      if (next) this.head = 'marks'
    }
    if (this.head === 'digits') {
      const i = chunk.search(/\D/)
      if (i >= 0) {
        if (/[.、]/.test(chunk[i])) { this.head = 'hidden'; return }
        this.head = 'text'
      }
    } else if (this.head === 'marks') {
      if (/[^-+*•#]/.test(chunk)) this.head = 'text'
    }

    if (this.sealed) {
      if (this.beforeBrace !== undefined && chunk.includes('}')) this.beforeBrace = undefined
      return
    }
    // Handle "::" split between two deltas, without indexing/flattening the
    // entire accumulated string. Only the newly arrived delta is inspected.
    if (this.beforeColon !== undefined && chunk[0] === ':') {
      this.visible = this.beforeColon
      this.sealed = true
      if (chunk.includes('}')) this.beforeBrace = undefined
      return
    }
    const stop = chunk.search(/[\[［【]|::/)
    this.sealed = stop >= 0
    const part = this.sealed ? chunk.slice(0, stop) : chunk
    const close = chunk.lastIndexOf('}')
    if (close >= 0) this.beforeBrace = undefined
    if (this.beforeBrace === undefined) {
      const open = part.indexOf('{', close + 1)
      if (open >= 0) this.beforeBrace = this.project(part.slice(0, open))
    }
    this.beforeColon = !this.sealed && part.endsWith(':') ? this.project(part.slice(0, -1)) : undefined
    this.visible = this.project(part)
    if (this.markEnd === this.text.length && /^[-+*•]+$/.test(part)) this.markEnd += part.length
    this.text = this.visible.length === this.text.length + part.length ? this.visible : this.text + part
  }

  private project(part: string): string {
    const span = part.trimEnd()
    if (!span) return this.visible
    if (this.text.length === this.markEnd && /^[-+*•]+$/.test(span)) return ''
    return this.text + span
  }
}
