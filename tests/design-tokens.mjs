// 设计令牌审计：动效/弹簧/字距单一源头在 entry.css，旧名只许别名；
// 与语义刻度等值的写死字号不许回潮。运行：node tests/design-tokens.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('../src/', import.meta.url).pathname;
const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(css|vue)$/.test(name)) files.push(p);
  }
})(root);
const read = (p) => readFileSync(p, 'utf8');
const entry = read(join(root, 'entry.css'));

// 1. 弹簧/时长/字距令牌在 entry.css 定义且为 linear() 真弹簧
for (const t of ['--spring-press', '--spring-pop', '--spring-sheet', '--spring-gentle',
  '--dur-press', '--dur-release', '--dur-pop', '--dur-sheet',
  '--track-tight', '--track-label', '--track-eyebrow']) {
  assert.ok(entry.includes(`${t}:`), `entry.css 缺令牌 ${t}`);
}
for (const t of ['--spring-press', '--spring-pop', '--spring-sheet', '--spring-gentle']) {
  assert.match(entry, new RegExp(`${t}:linear\\(`), `${t} 不是 linear() 弹簧`);
}

// 2. entry.css 之外不许再定义动效令牌（别名 var() 指向源头除外）
const defRe = /--(spring-[\w-]+|dur-[\w-]+|ease-[\w-]+)\s*:\s*(?!var\()/g;
for (const p of files) {
  if (p.endsWith('entry.css')) continue;
  const hits = [...read(p).matchAll(defRe)].map((m) => m[0]);
  assert.deepEqual(hits, [], `${p} 私自定义动效令牌: ${hits.join(', ')}`);
}

// 3. 与语义刻度等值的写死字号清零（14/10 等刻度外旧档不在此列）
const scalePx = /\bfont-size:\s*(11|12|13|15|16|17|20|26)px\b/;
for (const p of files) {
  if (p.endsWith('entry.css')) continue;
  assert.ok(!scalePx.test(read(p)), `${p} 有等值写死字号，应迁 --t-*`);
}

// 4. 语义排版类齐全
for (const c of ['.t-display', '.t-title', '.t-head', '.t-body', '.t-reading', '.t-sub', '.t-cap', '.t-mini', '.t-eyebrow', '.t-num']) {
  assert.ok(entry.includes(`${c}{`), `entry.css 缺排版类 ${c}`);
}

console.log(`design-tokens: PASS (${files.length} files audited)`);
