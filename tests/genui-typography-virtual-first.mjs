import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const entry = read('src/entry.css')
const primitives = read('src/wanshi/genui/primitives/primitives.css')
const adaptive = read('src/wanshi/ui/AdaptiveList.vue')
const styles = read('src/wanshi/styles.css')
const main = read('src/main.ts')
const appearance = read('src/wanshi/ui/theme/appearance.ts')
const index = read('index.html')

for (const token of ['--g-title-size', '--g-text-size', '--g-caption-size', '--g-label-size', '--g-value-size', '--g-control-size', '--g-table-size', '--g-measure', '--list-row-intrinsic']) {
  assert.ok(entry.includes(token), `missing typography/list token ${token}`)
}
for (const token of ['var(--g-title-size)', 'var(--g-text-size)', 'var(--g-caption-size)', 'var(--g-label-size)', 'var(--g-value-size)', 'var(--g-table-size)']) {
  assert.ok(primitives.includes(token), `GenUI primitives do not use ${token}`)
}
assert.ok(primitives.includes('content-visibility: auto'), 'GenUI long rows are not skipped offscreen')
assert.ok(adaptive.includes('content-visibility:auto'), 'AdaptiveList rows are not skipped offscreen')
assert.ok(styles.includes('.saves-list > .save-card:nth-child(n+9)'), 'save cards are not skipped offscreen')
assert.ok(!main.includes("theme/mist.css"), 'mist CSS is back on the first-screen path')
assert.ok(appearance.includes("import('./mist.css')"), 'mist CSS is not lazily loaded')
assert.ok(index.includes('html{background:#f6f4ef}'), 'critical paper paint missing')

console.log('genui typography/virtual/first-screen: PASS')
