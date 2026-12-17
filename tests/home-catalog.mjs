// Node 24; optional argument is an unmodified source root for full differential.
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {existsSync,readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
registerHooks({ resolve(specifier,context,next) {
  if (specifier.startsWith('.') && context.parentURL?.endsWith('.ts')) {
    const url = new URL(specifier+'.ts',context.parentURL)
    if(existsSync(url)) return {shortCircuit:true,url:url.href}
  }
  return next(specifier,context)
}})
const old=pathToFileURL(resolve(process.argv[2] || '.', 'src/wanshi/text/genres.ts')).href
const baseline=await import(old)
const {GENRES,genreGroups}=await import('../src/wanshi/text/genres.ts')
const {groupGenreEntries}=await import('../src/wanshi/text/catalog/entry.ts')
const {default:config}=await import('../vite.config.ts')
const headings=JSON.parse(config.define.__HOME_GENRES__)
const projection=({id,label,category,aliases})=>({id,label,category,aliases})
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
assert.deepEqual(GENRES,baseline.GENRES)
assert.deepEqual(headings,Object.values(baseline.GENRES).map(projection))
assert.equal(new Set(headings.map(h=>h.id)).size,headings.length)
const queries=['',' ', '不存在的搜索词🤍','ＩＤＥＮＴＩＴＹ',...headings.flatMap(h=>[h.label,...h.aliases])]
const cases=[]
for (const query of queries) {
  const grouped = baseline.genreGroups(query)
  assert.deepEqual(genreGroups(query),grouped)
  assert.deepEqual(groupGenreEntries(headings,query),grouped.map(g=>({label:g.label, genres:g.genres.map(projection)})))
  const results=grouped.flatMap(g=>g.genres)
  const selected=results.find(g=>g.label===query.trim()) || (results.length===1 && results[0])
  cases.push({q:query,title:selected?.label || '选择题材',ids:selected ? [] : results.map(h=>h.id)})
}
const c=Object.values(baseline.GENRES).map(g=>g.label), m=Math.floor(c.length/2)
if(process.argv[3]) writeFileSync(process.argv[3], JSON.stringify({reel:[...c.slice(m),'种种',...c.slice(0,m)],cases}))
console.log(JSON.stringify({genreCount:c.length,aliasCount:queries.length-4-c.length,queries:queries.length,headingsSha:hash(headings),fullSha:hash(GENRES),originalSha:hash(baseline.GENRES),orderSha:hash(c),casesSha:hash(cases)}))

