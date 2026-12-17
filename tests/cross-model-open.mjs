// 跨模型真测三档（2026-12-15 接力）：MiniMax-M3.1-Flash / GLM-5.3 / MiniMax-M4
// 生产提示词组装 -> 真模型原始输出 -> 生产解析/校验；创角+人生各一轮。证据落 ../cross-model-open-20261215/
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { newGameState } from '../src/wanshi/types.ts';
import { requestContext, buildNamedSections, buildUserContext } from '../src/wanshi/core/prompt.ts';
import { writeEgiStatus, egiModelScope } from '../src/wanshi/core/experiment/egiSupply.ts';
import { parseCompositionMessage } from '../src/wanshi/genui/parser/index.ts';
import { normalizeCompositionSpec } from '../src/wanshi/genui/normalizeComposition.ts';
import { prunedOf } from '../src/wanshi/genui/pruneComposition.ts';
import { indexComposition } from '../src/wanshi/genui/state/scope.ts';
import { createRoomState } from '../src/wanshi/genui/isolation/rooms.ts';
import { validateCompositionFrame } from '../src/wanshi/genui/renderer/validation.ts';

const OUT = join(process.cwd(), '..', 'cross-model-open-20261215');
mkdirSync(OUT, { recursive: true });
const TIERS = [
  { tier: 'weak-flash', provider: 'minimax', model: 'minimax-m3.1-flash' },
  { tier: 'mid-glm', provider: 'glm', model: 'glm-5.3' },
  { tier: 'strong-m4', provider: 'minimax', model: 'MiniMax-M4' },
].filter(t => !process.env.ONLY_TIER || t.tier === process.env.ONLY_TIER);

function assemble(st, input, scope) {
  const ctx = requestContext(st, false, 'A', input, '', [], undefined, undefined, undefined, undefined,
    'off', undefined, input, null, null, 'cross-model-open', process.env.SLIM === '1', scope);
  const system = buildNamedSections(ctx.required, ctx.tiers).map(s => s.text).join('\n\n');
  return { system, user: buildUserContext(input, st) };
}
const collectTypes = (n, acc = []) => { if (!n || typeof n !== 'object') return acc; if (typeof n.type === 'string') acc.push(n.type); (n.children ?? []).forEach(c => collectTypes(c, acc)); return acc; };
const findSubmit = n => { if (!n || typeof n !== 'object') return null; const a = n.props?.action; if (a?.type === 'submitIntent' && a.value) return String(a.value); for (const c of n.children ?? []) { const v = findSubmit(c); if (v) return v; } return null; };
const labels = (n, acc = []) => { if (!n || typeof n !== 'object') return acc; if (typeof n.props?.label === 'string') acc.push(n.props.label); (n.children ?? []).forEach(c => labels(c, acc)); return acc; };

function judge(raw) {
  const parsed = parseCompositionMessage(raw, true);
  const verdicts = [];
  for (const p of parsed.parts.filter(x => x.kind === 'composition' || x.kind === 'legacy')) {
    if (p.kind !== 'composition') { verdicts.push({ kind: 'legacy', ok: !!p.result.spec }); continue; }
    try {
      const doc = structuredClone(p.spec);
      normalizeCompositionSpec(doc);
      const ix = indexComposition(doc);
      validateCompositionFrame(doc, { mode: 'live' }, createRoomState(ix, { persist: false }), ix);
      verdicts.push({ kind: 'composition', ok: true, types: collectTypes(doc.root), labels: labels(doc.root), submit: findSubmit(doc.root), pruned: prunedOf(doc).map(x => `${x.type}:${x.reason}`) });
      writeFileSync(join(OUT, `judged-${judge.seq}.json`), JSON.stringify(doc, null, 2));
    } catch (e) { verdicts.push({ kind: 'composition', ok: false, error: String(e?.message ?? e), types: collectTypes(p.spec.root) }); }
  }
  const prose = parsed.parts.filter(p => p.kind === 'text').map(p => p.text).join('\n');
  return { chars: raw.length, proseChars: prose.length, parseFailed: parsed.failed, components: verdicts,
    componentOk: verdicts.some(v => v.ok),
    englishLabelLeak: verdicts.flatMap(v => v.labels ?? []).filter(l => /^[A-Za-z][A-Za-z0-9 _-]*$/.test(l)),
    fixedPhrases: { 落笔定命进正文: prose.includes('落笔定命'), 界面无法显示: raw.includes('界面内容无法显示'), 旧选标记: raw.includes('[选]'), 写主角: prose.includes('主角') } };
}

import { existsSync } from 'node:fs';
const results = existsSync(join(OUT, 'report.json')) ? JSON.parse(readFileSync(join(OUT, 'report.json'), 'utf8')).results.filter(r => !(TIERS.some(t => t.tier === r.tier) && (!process.env.ONLY_ROUND || r.name.endsWith(process.env.ONLY_ROUND)))) : [];
for (const t of TIERS) {
  const scope = egiModelScope(t.provider, t.model);
  for (const roundName of ['creation', 'life'].filter(r => !process.env.ONLY_ROUND || r === process.env.ONLY_ROUND)) {
    const st = newGameState('xianxia');
    let input = '开始';
    if (roundName === 'life') {
      st.phase = 'life';
      st.character = { 姓名: '陆青', 处境: '石梁坊市租屋，残缺玉简，碎灵石一小袋' };
      st.messages = [
        { role: 'user', content: '开始' },
        { role: 'assistant', content: '石梁坊市开市，陆青把残缺玉简贴在额头上，玉简只剩影子。楼上乌婆托话，房钱想缓到月底。' },
      ];
      input = '坊市三家灵草摊子价钱不一，我手里碎灵石有限，乌婆的房钱月底要还，玉简又不知真假。先去街上看看。';
      const mem = new Map();
      globalThis.localStorage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) };
      if (process.env.SLIM === '1') writeEgiStatus({ errors: ['fixture: invalid field'], saveId: 'cross-model-open', phase: 'life', modelScope: scope });
    }
    const name = `${t.tier}-${roundName}`;
    judge.seq = name;
    const { system, user } = assemble(st, input, scope);
    writeFileSync(join(OUT, `${name}-system.txt`), system);
    writeFileSync(join(OUT, `${name}-user.txt`), user);
    const started = Date.now();
    let meta = {}, raw = '', error = null;
    try {
      const out = execFileSync('python3', [join(process.cwd(), '..', 'cross-model-call.py'),
        '--provider', t.provider, '--model', t.model,
        '--system-file', join(OUT, `${name}-system.txt`), '--user-file', join(OUT, `${name}-user.txt`),
        '--out-file', join(OUT, `${name}-raw.txt`), '--max-tokens', '24576'],
        { encoding: 'utf8', timeout: 320000, maxBuffer: 4 * 1024 * 1024 });
      meta = JSON.parse(out.trim().split('\n').pop());
      raw = readFileSync(join(OUT, `${name}-raw.txt`), 'utf8');
    } catch (e) { error = String(e?.stdout ?? e?.message ?? e).slice(0, 500); }
    const j = error ? { componentOk: false, error } : judge(raw);
    const row = { name, tier: t.tier, model: t.model, ms: Date.now() - started, systemChars: system.length, meta, ...j };
    results.push(row);
    console.log(name, 'ms', row.ms, 'componentOk', j.componentOk, 'types', JSON.stringify(j.components?.flatMap(c => c.types ?? [])), 'submit', JSON.stringify(j.components?.map(c => c.submit)), 'labels', JSON.stringify(j.components?.flatMap(c => c.labels ?? [])), error ?? '');
    writeFileSync(join(OUT, 'report.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
  }
}
console.log('report', join(OUT, 'report.json'));
