// 中文排版全面审计防回潮：小字下限、半像素、字距上限、段落信号、
// 阅读面断行、表格字号、输入控件 iOS 缩放。运行：node tests/typography-audit.mjs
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
const all = files.map((p) => [p, readFileSync(p, 'utf8')]);
const joined = all.map(([, t]) => t).join('\n');

// 1. 文字不小于 11px（SVG 图内标注 .g-fchart-text 4.5px 是图形坐标系，不在此列）
for (const [p, t] of all) {
  for (const m of t.matchAll(/font(?:-size)?\s*:[^;{}]*?\b(9(?:\.\d+)?|10(?:\.\d+)?)px/g)) {
    assert.fail(`${p} 有小于 11px 的文字: ${m[0]}`);
  }
  // 2. 半像素字号档清零
  assert.ok(!/font(?:-size)?\s*:[^;{}]*?\b\d+\.5px/.test(t.replace(/\.g-fchart-text[^}]*}/g, '')),
    `${p} 有半像素字号`);
  // 3. 字距上限 .08em，正文/说明不靠大字距撑高级感
  for (const m of t.matchAll(/letter-spacing:\s*(0?\.\d+)em/g)) {
    assert.ok(parseFloat(m[1]) <= 0.08, `${p} 字距 ${m[1]}em 超上限`);
  }
}

// 4. 段落信号只留段距：叙事/阅卷正文不许缩进+段距双叠
assert.ok(!/\.prose \.prose-para\s*\{[^}]*text-indent:\s*2em/.test(joined), '叙事正文首行缩进回潮');
assert.ok(!/\.reader-text p\s*\{[^}]*text-indent:\s*2em/.test(joined), '阅卷正文首行缩进回潮');

// 5. 阅读面断行规范在场；未定义变量 --body-size 不许回来
assert.ok(joined.includes('text-autospace'), '缺 text-autospace 中西文自动间距');
assert.ok(!joined.includes('--body-size'), '--body-size 未定义变量回潮');

// 6. GenUI 输入控件 >=16px，iOS 聚焦不放大整页
const prim = all.find(([p]) => p.endsWith('primitives.css'))[1];
assert.ok(/\.g-input, \.g-textarea, \.g-select \{[^}]*font-size: max\(16px/.test(prim),
  'GenUI 输入控件字号低于 16px');

console.log(`typography-audit: PASS (${files.length} files audited)`);
