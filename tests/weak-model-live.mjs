// 弱模型实测核心架构：生产提示词组装 -> 弱模型原始输出 -> 生产解析/校验。
// 运行：node --experimental-transform-types --loader ./tests/egi-scene-node-loader.mjs tests/weak-model-live.mjs
// 模型走 Gemini CLI 免费弱档，不用游戏预置钥匙跑实验。原始输出与报告落 evidence 目录。
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { newGameState } from '../src/wanshi/types.ts';
import { requestContext, buildNamedSections, buildUserContext, dedupeContractFinal } from '../src/wanshi/core/prompt.ts';
import { writeEgiStatus, egiModelScope } from '../src/wanshi/core/experiment/egiSupply.ts';
import { BARE_RETRY_CONTRACT } from '../src/wanshi/text/fallbackPrompt.ts';
import { parseCompositionMessage } from '../src/wanshi/genui/parser/index.ts';
import { normalizeCompositionSpec } from '../src/wanshi/genui/normalizeComposition.ts';
import { indexComposition } from '../src/wanshi/genui/state/scope.ts';
import { createRoomState } from '../src/wanshi/genui/isolation/rooms.ts';
import { validateCompositionFrame } from '../src/wanshi/genui/renderer/validation.ts';

const MODEL = process.env.WEAK_MODEL || 'gemini-3.5-flash-lite';
const scope = egiModelScope('weak-model-live', MODEL);
const OUT = join(process.cwd(), '..', 'agy-carbon-fix', 'weak-model-live-20261215');
mkdirSync(OUT, { recursive: true });

function assemble(st, input) {
  const ctx = requestContext(st, false, 'A', input, '', [], undefined, undefined, undefined, undefined,
    'off', undefined, input, null, null, 'weak-model-live', process.env.SLIM === '1', scope);
  // 镜像引擎瘦身恢复轮：人生轮换极简合同（结算格式子集保留）
  if (st.phase === 'life' && process.env.SLIM === '1' && process.env.BARE_CONTRACT === '1') {
    ctx.required.contract = dedupeContractFinal(BARE_RETRY_CONTRACT, ctx.required.contractFinal ?? '');
  }
  const system = buildNamedSections(ctx.required, ctx.tiers).map(s => s.text).join('\n\n');
  return { system, user: buildUserContext(input, st), sections: buildNamedSections(ctx.required, ctx.tiers).map(s => s.name) };
}

function callModel(system, user) {
  const prompt = `下面是系统提示词与用户消息。严格按系统提示词扮演并输出，不要解释你在做什么，不要调用工具。\n\n===SYSTEM===\n${system}\n\n===USER===\n${user}`;
  const started = Date.now();
  const env = { ...process.env };
  if (!env.GEMINI_API_KEY) {
    try { env.GEMINI_API_KEY = JSON.parse(readFileSync(join(homedir(), '.config/gemini-api-cli/config.json'), 'utf8')).apiKey; } catch {}
  }
  const out = execFileSync(join(homedir(), '.npm-global/bin/gemini'),
    ['-m', MODEL, '--skip-trust', '-p', '按 stdin 的系统提示词与用户消息输出。'],
    { input: prompt, encoding: 'utf8', timeout: 240000, maxBuffer: 16 * 1024 * 1024, cwd: '/tmp', env });
  return { text: out, ms: Date.now() - started };
}

function collectTypes(node, acc = []) {
  if (!node || typeof node !== 'object') return acc;
  if (typeof node.type === 'string') acc.push(node.type);
  for (const c of node.children ?? []) collectTypes(c, acc);
  return acc;
}
function findSubmit(node) {
  if (!node || typeof node !== 'object') return null;
  const a = node.props?.action;
  if (a?.type === 'submitIntent' && a.value) return String(a.value);
  for (const c of node.children ?? []) { const v = findSubmit(c); if (v) return v; }
  return null;
}

function judge(name, raw, repair) {
  const parsed = parseCompositionMessage(raw, repair);
  const comps = parsed.parts.filter(p => p.kind === 'composition' || p.kind === 'legacy');
  const verdicts = [];
  for (const p of comps) {
    if (p.kind !== 'composition') { verdicts.push({ kind: 'legacy', ok: !!p.result.spec, errors: p.result.errors }); continue; }
    try {
      const doc = structuredClone(p.spec);
      normalizeCompositionSpec(doc);
      const ix = indexComposition(doc);
      const st = createRoomState(ix, { persist: false });
      validateCompositionFrame(doc, { mode: 'live' }, st, ix);
      verdicts.push({ kind: 'composition', ok: true, types: collectTypes(doc.root), submit: findSubmit(doc.root) });
    } catch (e) { verdicts.push({ kind: 'composition', ok: false, error: String(e?.message ?? e), types: collectTypes(p.spec.root) }); }
  }
  const prose = parsed.parts.filter(p => p.kind === 'text').map(p => p.text).join('\n');
  return {
    name, chars: raw.length, proseChars: prose.length, parseFailed: parsed.failed, parseErrors: parsed.errors,
    components: verdicts,
    componentOk: verdicts.some(v => v.ok),
    fixedPhrases: {
      落笔定命进正文: prose.includes('落笔定命'),
      固定四项宣布: /名字|姓名/.test(prose) && prose.includes('性别') && prose.includes('年龄') && prose.includes('灵根'),
      界面无法显示: raw.includes('界面内容无法显示'),
      旧选标记: raw.includes('[选]'),
      写主角: prose.includes('主角'),
      重新生成创角表单: raw.includes('重新生成创角表单'),
    },
  };
}

const results = [];
async function round(name, st, input, repair) {
  const { system, user, sections } = assemble(st, input);
  writeFileSync(join(OUT, `${name}-system.txt`), system);
  writeFileSync(join(OUT, `${name}-user.txt`), user);
  console.log(name, 'systemChars', system.length, 'sections', sections.join(','));
  const { text, ms } = callModel(system, user);
  writeFileSync(join(OUT, `${name}-raw.txt`), text);
  const j = judge(name, text, repair);
  j.ms = ms; j.systemChars = system.length; j.sections = sections;
  results.push(j);
  console.log(JSON.stringify(j, null, 2));
  return { text, j };
}

// 1 创角轮：模型自由开篇、自由决定问什么、自己组织组件（ONLY=life 可跳过省额度）
const creation = newGameState('xianxia');
const r1 = process.env.ONLY === 'life' ? null : await round('01-creation', creation, '开始', true); // 生产 messageKernel 创角/人生同走 repair

// 2 人生轮：不提组件，局面天然适合比较/追踪/选择，看模型自调用
const life = newGameState('xianxia');
life.phase = 'life';
life.character = { 姓名: '陆青', 处境: '石梁坊市租屋，残缺玉简，碎灵石一小袋' };
life.messages = [
  { role: 'user', content: '开始' },
  { role: 'assistant', content: '石梁坊市开市，陆青把残缺玉简贴在额头上，玉简只剩影子。楼上乌婆托话，房钱想缓到月底。' },
];
// 默认测试首次全量生成；SLIM=1 专测真实校验失败后的恢复供给。
const mem = new Map();
globalThis.localStorage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) };
if (process.env.SLIM === '1') writeEgiStatus({ errors: ['fixture: invalid field'], saveId: 'weak-model-live', phase: 'life', modelScope: scope });
const r2 = await round('02-life', life,
  '坊市三家灵草摊子价钱不一，我手里碎灵石有限，乌婆的房钱月底要还，玉简又不知真假。先去街上看看。', true);

// 首次生成是唯一审美样本，不按正文猜测补生成。

// 3 提交回路：若人生轮出了 submitIntent，模拟玩家点选后下一轮是否接得住
const submit = r2.j.components.find(c => c.submit)?.submit;
if (submit) {
  life.messages.push({ role: 'assistant', content: r2.text.slice(0, 4000) });
  await round('03-submit', life, submit, true);
} else {
  results.push({ name: '03-submit', skipped: '人生轮无 submitIntent，提交回路无从实测' });
  console.log('03-submit skipped: no submitIntent');
}

writeFileSync(join(OUT, 'report.json'), JSON.stringify({ model: MODEL, at: new Date().toISOString(), results }, null, 2));
console.log('report', join(OUT, 'report.json'));
