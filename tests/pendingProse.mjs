// node tests/pendingProse.mjs (Node >= 22.18). No network or API requests.
import assert from 'node:assert/strict'
import {PendingProse} from '../src/wanshi/genui/pendingProse.ts'

// Pre-change observer, kept as the independent oracle. This is a display-only
// projection: the raw committed line is checked separately in the stream tests.
function oracle(raw) {
  const line = raw.trimStart()
  if (!line || /^(?:[>｜|{<~`]|#(?:\s|$)|[-+*•#]+$|\d+[.、])/.test(line)) return ''
  const safe = line.split(/[\[［【]|::|\{[^}]*$/u, 1)[0].trimEnd()
  return /^[-+*•]+$/.test(safe) ? '' : safe
}
let checks=0,seed=0xb907812
const random=max=>(seed=(Math.imul(seed,1664525)+1013904223)>>>0)%max
function check(parts) {
  const p=new PendingProse()
  let line=''
  for(const part of parts){
    line+=part
    p.feed(part)
    assert.equal(p.value,oracle(line),JSON.stringify(parts))
    checks++
  }
}
for(const s of [
  '  甲:',' 甲::叙事','\t中文{山[海}人','中{一{二}三{四','甲::乙{丙}',
  '甲: :乙', '【选】 私密','1234. 序号','000、选中','# 一级','## 二级','### ',
  ' * + ','-- [密]','-# [密]','--#','.\u2028😎\u3000📚','\uFEFF\t#\r副标题',
  'δ{🌏}江水：测\r','— “未完。”','---•#','+ +','  【','🚢🌿👩🏽‍💻',
]) {
  check(s.split(''))
  for(let a=0;a<=s.length;a++)for(let b=a;b<=s.length;b++)
    check([s.slice(0,a),s.slice(a,b),s.slice(b)])
}
const pool='1234.,、[［【 }{ \t　🔖🍁树###-*+•::\r‼「 」><|｜`~：\uFEFF'
for(let i=0;i<10000;i++)check(Array.from({length:10},()=>Array.from({length:random(9)},()=>pool[random(pool.length)]).join('')))
console.log('PendingProse UTF-16 boundary checks:',checks)
