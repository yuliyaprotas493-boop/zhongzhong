import { auditAssets } from './release/r22'
import { defineConfig } from 'vite'
import { verifiedBinary } from './scripts/egi-rust-proof.mjs'
import vue from '@vitejs/plugin-vue'
import { GENRES } from './src/wanshi/text/genres'
import type { GenreHeading } from './src/wanshi/text/catalog/entry'

// Project directly from the canonical, ordered catalogue; never ship opening
// scenes, host rules, currencies or mind tables just to populate the reel.
const homeGenres: GenreHeading[] = Object.values(GENRES).map(({id,label,category,aliases}) => ({id,label,category,aliases}))
const id = process.env.BUILD_ID || Date.now().toString(36)
const rustGenui = process.env.VITE_RUST_GENUI === '1'
const sgrAudit = process.env.SINGLE !== '1' && process.env.VITE_SGR_AUDIT === '1'
const egiRust = process.env.VITE_EGI_RUST === '1'
if (egiRust) verifiedBinary()

// 启动预载清单：构建期从真实 bundle 算出 runtime/home 两条首屏链的静态依赖
// （含 CSS），注入 index.html。内联看门狗按 localStorage 存档键选链预载，
// 与入口 chunk 并行下载；engine/genres 不进清单，挂载后 idle 再下。
// 通用件（Vue helper + shellRecovery）两条链都要，直接静态 modulepreload。
const bootPreload = {
  name: 'boot-preload',
  transformIndexHtml(_html: string, ctx: { bundle?: Record<string, any> }) {
    const bundle = ctx.bundle
    if (!bundle || process.env.SINGLE === '1') return []
    const chunks = Object.values(bundle).filter((item: any) => item.type === 'chunk')
    const byFile = new Map(chunks.map((chunk: any) => [chunk.fileName, chunk]))
    const entry = chunks.find((chunk: any) => chunk.isEntry)
    const find = (name: string) => chunks.find((chunk: any) =>
      chunk.name === name || new RegExp(`(^|/)${name}-[^/]+\\.js$`).test(chunk.fileName))
    const closure = (root: any): string[] => {
      if (!root) return []
      const seen = new Set<string>(), queue = [root]
      while (queue.length) {
        const chunk = queue.pop()
        if (!chunk || seen.has(chunk.fileName)) continue
        // 入口已由 HTML 直接引用；engine/genres 是挂载后才需要的重链，不预载。
        if (chunk === entry || /^(engine|genres)$/.test(chunk.name ?? '')) continue
        seen.add(chunk.fileName)
        for (const css of chunk.viteMetadata?.importedCss ?? []) seen.add(css)
        for (const dep of chunk.imports ?? []) queue.push(byFile.get(dep))
      }
      return [...seen].map(file => `./${file}`)
    }
    const manifest = { runtime: closure(find('runtime')), home: closure(find('home')) }
    const universal = [...new Set([...manifest.runtime, ...manifest.home])]
      .filter(href => /_plugin-vue_export-helper|shellRecovery/.test(href))
    return [
      { tag: 'script', children: `window.__zzBootChunks=${JSON.stringify(manifest)}`, injectTo: 'head' as const },
      ...universal.map(href => ({
        tag: 'link',
        attrs: href.endsWith('.css')
          ? { rel: 'preload', as: 'style', crossorigin: '', href }
          : { rel: 'modulepreload', crossorigin: '', href },
        injectTo: 'head' as const,
      })),
    ]
  },
}
export default defineConfig({
  base: './',
  build:process.env.SINGLE==='1'?{outDir:'single',cssCodeSplit:false,rolldownOptions:{output:{codeSplitting:false}}}:{},
  plugins: [vue(), bootPreload, { name: 'version', generateBundle(_, bundle) {
    if (sgrAudit) for (const asset of auditAssets()) this.emitFile(asset)
    this.emitFile({type:'asset', fileName:'version.json', source:JSON.stringify({buildId:id})})
    // The wasm URL is statically discoverable by Vite; when the compile-time
    // gate is off, discard its orphaned asset instead of shipping a dead binary.
    if (!rustGenui) for (const [name, item] of Object.entries(bundle)) {
      if (item.type === 'asset' && /(?:^|\/)genui[^/]*\.wasm$/i.test(name)) delete bundle[name]
    }
  }}],
  define: { 'import.meta.env.VITE_AS01_SINGLE': JSON.stringify(process.env.SINGLE==='1'), __EGI_RUST_ENABLED__: JSON.stringify(egiRust), __SGR_AUDIT_ENABLED__: JSON.stringify(sgrAudit), __HOME_GENRES__: JSON.stringify(homeGenres), __BUILD_ID__: JSON.stringify(process.env.SINGLE==='1'?'':id), __RUST_GENUI_ENABLED__: JSON.stringify(rustGenui) }
})
