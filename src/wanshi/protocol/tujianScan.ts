// 图鉴注册系统 · 正文扫描：把正文按注册词条切段
// 词条 = 条目名 + 别名；按长度降序交替匹配，保证最长优先（「青冥剑」优先于「剑」）。
import type { TujianEntry, TujianRegistry } from '../core/tujian';

export interface ProseSeg { t: string; entry?: TujianEntry }

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 收集全部可点词条（条目名 + 别名），按长度降序。
    词条先去空白再入表：注册时混进首尾或中间空格的条目名，正文里照样能点亮。 */
export function collectWords(reg: TujianRegistry): { word: string; entry: TujianEntry }[] {
  const out: { word: string; entry: TujianEntry }[] = [];
  for (const e of Object.values(reg.entries)) {
    const w = (e.name || '').replace(/\s+/g, '');
    if (w) out.push({ word: w, entry: e });
    for (const a of e.aliases || []) {
      const aw = (a || '').replace(/\s+/g, '');
      if (aw) out.push({ word: aw, entry: e });
    }
  }
  out.sort((a, b) => b.word.length - a.word.length);
  return out;
}

// Only immutable snapshots can be cached. Mutable registries used by the
// transaction parser must see new aliases immediately.
const indices=new WeakMap<TujianRegistry,ReturnType<typeof compileWords>>()
function compileWords(reg:TujianRegistry){
  const map=new Map<string,TujianEntry>()
  for(const w of collectWords(reg)) if(!map.has(w.word))map.set(w.word,w.entry)
  return {map,re:map.size?new RegExp([...map.keys()].map(escapeRe).join('|'),'g'):null}
}
export function indexSnapshot(reg:TujianRegistry){
  indices.set(reg,compileWords(reg))
  return reg
}
export function scanProse(text:string,reg:TujianRegistry):ProseSeg[]{
  if(!text)return [{t:text}]
  const {map,re}=indices.get(reg)??compileWords(reg)
  if(!re)return [{t:text}]
  const segs: ProseSeg[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    const i = m.index ?? 0;
    if (i > last) segs.push({ t: text.slice(last, i) });
    segs.push({ t: m[0], entry: map.get(m[0]) });
    last = i + m[0].length;
  }
  if (last < text.length) segs.push({ t: text.slice(last) });
  return segs;
}

/* —— 显式标记解析（对齐手机端 v64 tjProseSegs）—— */

export const TJ_MARK = /\{([^{}|]+)\|([^{}]+)\}/g;

export interface MarkSeg { t: string; entry?: TujianEntry; grade?: string; color?: string; bold?: boolean }

/** 正文切段：先解析 {词|品级}/{词|#色值} 显式标记，纯文本段再过注册词条感应。
    mapGrade 把标记里的品级写法解析成可被 resolveGrade 识别的规范化写法，认不出返回 null。 */
export function parseProse(text: string, reg: TujianRegistry, mapGrade: (g: string) => string | null): MarkSeg[] {
  if (text == null) return [];
  const s = String(text);
  // 正文不应出现 markdown，但 AI 偶尔会写 **加粗**；解析成粗体段，不让 ** 漏到画面上。
  const out: MarkSeg[] = [];
  let last = 0;
  for (const m of s.matchAll(/\*\*([^*]+)\*\*/g)) {
    if (m.index > last) out.push(...parseChunk(s.slice(last, m.index), reg, mapGrade));
    out.push(...parseChunk(m[1], reg, mapGrade).map(seg => ({ ...seg, bold: true })));
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push(...parseChunk(s.slice(last), reg, mapGrade));
  return out;
}

function parseChunk(text: string, reg: TujianRegistry, mapGrade: (g: string) => string | null): MarkSeg[] {
  const out: MarkSeg[] = [];
  let last = 0;
  const s = String(text);
  for (const m of s.matchAll(TJ_MARK)) {
    if (m.index > last) out.push(...scanProse(s.slice(last, m.index), reg));
    const word = m[1], g = m[2];
    const entry = reg.entries[word] || null;
    if (entry) out.push({ t: word, entry });
    else if (g.charAt(0) === '#') out.push({ t: word, color: g });
    else {
      const ng = mapGrade(g);
      if (ng) out.push({ t: word, grade: ng });
      else out.push({ t: word });
    }
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push(...scanProse(s.slice(last), reg));
  return out;
}
