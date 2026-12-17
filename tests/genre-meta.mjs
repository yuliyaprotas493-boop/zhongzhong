// Projection guard: genreMeta (first screen) must match the full catalogue.
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {existsSync} from 'node:fs'
registerHooks({ resolve(specifier,context,next) {
  if (specifier.startsWith('.') && context.parentURL?.endsWith('.ts')) {
    const url = new URL(specifier+'.ts',context.parentURL)
    if(existsSync(url)) return {shortCircuit:true,url:url.href}
  }
  return next(specifier,context)
}})
const {GENRES}=await import('../src/wanshi/text/genres.ts')
const {GENRE_META,findGenreMeta,getGenreMeta,isXianxia}=await import('../src/wanshi/text/genreMeta.ts')
const projection=({id,label,category,aliases,fields,currencies})=>({id,label,category,aliases,fields,currencies})
assert.deepEqual(GENRE_META,Object.values(GENRES).map(projection))
assert.equal(findGenreMeta(undefined)?.id,'xianxia')
assert.equal(findGenreMeta('no-such-genre'),undefined)
assert.equal(getGenreMeta('no-such-genre').id,'xianxia')
assert.equal(isXianxia(undefined),true)
assert.equal(isXianxia('wuxia'),false)
console.log(`genre-meta ok ${GENRE_META.length} genres`)
