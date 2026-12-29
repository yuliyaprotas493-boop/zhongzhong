// Build the local widget preview compiler with Rust's wasm32 target. The core
// is iterative and no_std; reserve a small stack instead of the 1 MiB default.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const target = resolve(root, 'rust-widget-core/target')
execFileSync('cargo', ['rustc','--offline','--locked','--target','wasm32-unknown-unknown',
  '--release','--target-dir',target,'--manifest-path','rust-widget-core/Cargo.toml',
  '--','-C','link-arg=-zstack-size=16384'],{ cwd:root, stdio:'inherit' })
const bytes = readFileSync(resolve(target,'wasm32-unknown-unknown/release/wanshi_widget_core.wasm'))
const { instance } = await WebAssembly.instantiate(bytes)
const api = instance.exports
const input = new TextEncoder().encode('<div>晨光</div><script>bad(')
const ptr = api.wasm_alloc(input.length)
assert.ok(ptr)
new Uint8Array(api.memory.buffer,ptr,input.length).set(input)
api.prepare_widget_html(ptr,input.length,1)
assert.equal(new TextDecoder().decode(new Uint8Array(api.memory.buffer,api.wasm_out_ptr(),api.wasm_out_len())),'<div>晨光</div>')
api.wasm_dealloc(ptr,input.length)
writeFileSync(resolve(root,'public/wasm/wanshi_widget_core.wasm'),bytes)
console.log('wanshi_widget_core.wasm:', bytes.length, 'bytes')
