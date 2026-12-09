// MEMORY-2.1-04 loadedRules 与世界设定累积预算专项测试（Node 直跑，零测试框架依赖）
// 覆盖任务书 10 项：重复读取不累积 / 大量规则预算有效 / 核心规则不截断 / 场景相关优先 /
//       排除有记录 / 事件与事实既有预算有效 / 旧档加载 / 构建不改 GameState /
//       多次构建稳定 / 大量规则+事件性能。
// 运行：npx esbuild tests/promptBudget.test.ts --bundle --platform=node --format=cjs --outfile=<临时文件> && node <临时文件>
import { buildSystemPrompt, buildMemoryContext, getLastPromptReport, PROMPT_BUDGETS, PROMPT_TOTAL_BUDGET, estimateChars } from '../src/wanshi/core/prompt';
import { execTool } from '../src/wanshi/core/tools';
import { getLastRecallReport } from '../src/wanshi/core/factCheck';
import { appendEvent } from '../src/wanshi/core/eventLog';
import { CORE_PROMPT } from '../src/wanshi/text/corePrompt';
import { newGameState, type GameState } from '../src/wanshi/types';

/* —— localStorage 内存 mock（须在任何存储调用前就位） —— */
const mem = new Map<string, string>();
(globalThis as unknown as Record<string, unknown>).localStorage = {
  getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
  setItem: (k: string, v: string) => { mem.set(String(k), String(v)); },
  removeItem: (k: string) => { mem.delete(String(k)); },
};

let pass = 0;
let failCount = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { failCount++; console.log('  FAIL ' + name + (extra !== undefined ? ' — ' + JSON.stringify(extra).slice(0, 500) : '')); }
}

const RULE_SECTIONS = ['主持总则', '行动选择', '总责', '卷宗心法', '叙事调度', '输出协议'];

/** 经工具通道把一章读入 loadedRules（真实路径） */
function loadRule(st: GameState, book: 'read_story' | 'read_components' | 'read_plot', section: string): void {
  execTool(st, book, { section });
}

console.log('== 1. loadedRules 多次读取不会重复累积 ==');
{
  const st = newGameState();
  loadRule(st, 'read_story', '主持总则');
  loadRule(st, 'read_story', '主持总则');
  loadRule(st, 'read_story', '主持总则');
  // 新 main：read_* 按需当轮有效，不再写 loadedRules 永久常驻（协同者架构选择）
  const r1 = execTool(st, 'read_story', { section: '主持总则' });
  const r2 = execTool(st, 'read_plot', { section: '总责' });
  check('1a 同章节重复读取当轮有效（不写 loadedRules）', r1.includes('当轮有效') && r2.includes('当轮有效'), r1.slice(0, 40));
  const out = buildSystemPrompt(st, []);
  check('1c 无 loadedRules 时 system prompt 正常构建', out.includes('妄想目标'));
  // 注入层防御：手工构造重复 section 的 loadedRules（旧档/导入数据脏数据场景）
  const st2 = newGameState();
  (st2 as unknown as { loadedRules: unknown[] }).loadedRules = [
    { section: '主持总则', content: '内容A' }, { section: '主持总则', content: '内容B重复' },
  ];
  const out2 = buildSystemPrompt(st2, []);
  check('1d 注入层去重：脏数据重复 section 只注入一份', (out2.match(/内容A/g) || []).length === 1 && !out2.includes('内容B重复'), out2.includes('内容B重复'));
}

console.log('== 2 & 4 & 5. 大量规则加载后预算仍然有效 / 必读优先 / 排除有记录 ==');
{
  const st = newGameState();
  // 真实全载：三册全部章节经工具读入（24 章 ≈ 18,180 字符 > 预算 10,000）
  // 手工构造 27 章 loadedRules（模拟旧档/外部数据），验证注入层预算
  const ALL = [
    ['设定特化区', '开局与创角', '主持总则', '每幕流程', '授权与暂停', '行动选择', '正文与人物', '结算'],
    ['总责', '故事线账', '钩子埋用收', '新人物', '新事物与消息', '意外剧情', '关系与物品归属', '比重回看', '卷宗心法', '世界事件账', '人物驱动', '阶段大纲', '叙事调度', '战斗与善后', '主动履职', '自动办理边界'],
    ['图鉴注册', '输出协议', '界面适配'],
  ];
  (st as unknown as { loadedRules: unknown[] }).loadedRules = ALL.flat().map(section => ({ section, content: '【' + section + '】合成规则内容，用于预算测试。'.repeat(30) }));
  const rules = (st as unknown as { loadedRules: unknown[] }).loadedRules;
  check('2a 27 章 loadedRules 构造完成（story 8 + plot 16 + components 3）', rules.length === 27, rules.length);
  const out = buildSystemPrompt(st, []);
  const rep = getLastPromptReport()!;
  const rulesStat = rep.sections.find(s => s.name === '已载入规则')!;
  check('2b 规则区未超预算（必读 7.1K + 低优先级装到 10K 内）', rulesStat.chars <= PROMPT_BUDGETS.rules, { chars: rulesStat.chars, budget: PROMPT_BUDGETS.rules });
  check('2c 输出总长小于总目标预算', rep.totalChars <= PROMPT_TOTAL_BUDGET, rep.totalChars);
  for (const s of RULE_SECTIONS) {
    check('2d-必读完整注入「' + s + '」', out.includes('【' + s + '】'), s);
  }
  check('4a 低优先级章节被预算排除（有章节未注入）', rep.excludedRules.length > 0, rep.excludedRules.map(r => r.name));
  check('4b 排除的都是非必读章节（必读清单章节无一被排除）', rep.excludedRules.every(r => RULE_SECTIONS.indexOf(r.name) < 0), rep.excludedRules.map(r => r.name));
  check('5a 排除记录含明确原因（含预算数字与重读指引）', rep.excludedRules.every(r => r.reason.includes('超限') && r.reason.includes('read_')), rep.excludedRules[0]?.reason);
  check('5b 报告分区统计完整（4 个分区组都有）', rep.sections.length === 4, rep.sections.map(s => s.name));
  check('5c 世界设定/卷宗排除记录字段存在（空数组也是合法记录位）', Array.isArray(rep.excludedWorlds) && Array.isArray(rep.excludedChronicle) && Array.isArray(rep.clippedWorlds));
  // 162：中间 1/3 已换 v3，核心宪法前 1/3 不被截断，不再是全文完整。
  check('3a 核心宪法前 1/3 不被截断（中间 1/3 已换 v3）', out.startsWith(CORE_PROMPT.slice(0, Math.floor(CORE_PROMPT.length / 3))));
}

console.log('== 3b. 世界设定预算：单份超限段落级截断（显式标记）/ 整份排除 ==');
{
  const st = newGameState();
  const bigWorld = Array.from({ length: 60 }, (_, i) => '第' + i + '条设定规则：本条描述世界的一个侧面，涵盖地理气候、宗门势力、修炼禁忌、风土人情、货币度量与常见冲突来源，内容足够长以撑大单份设定体积并触发段落边界截断。').join('\n');
  const smallWorld = '宗门：青云观。';
  const out = buildSystemPrompt(st, [
    { name: '大设定', content: bigWorld, enabled: true },
    { name: '小设定', content: smallWorld, enabled: true },
  ]);
  const rep = getLastPromptReport()!;
  check('3b 单份超 4000 被段落级截断且带显式标记', out.includes('…（超出单份预算，已按段落截断）') && rep.clippedWorlds.includes('大设定'), rep.clippedWorlds);
  check('3c 世界设定总预算生效（截断后仍装得下小设定）', out.includes('【小设定】') && out.includes('青云观'), undefined);
  // 极端：多份超限 → 装不下的整份排除且有记录
  const st2 = newGameState();
  const mid = '甲'.repeat(3000);
  const out2 = buildSystemPrompt(st2, [
    { name: '世界甲', content: mid, enabled: true },
    { name: '世界乙', content: '乙'.repeat(3000), enabled: true },
    { name: '世界丙', content: '丙'.repeat(3000), enabled: true },
  ]);
  const rep2 = getLastPromptReport()!;
  check('3d 装不下的世界设定整份排除（不截断）', !out2.includes('【世界丙】') && rep2.excludedWorlds.some(w => w.name === '世界丙' && w.reason.includes('总预算')), rep2.excludedWorlds);
  check('3e 世界设定区未超总预算', (rep2.sections.find(s => s.name === '世界设定')!.chars) <= PROMPT_BUDGETS.worldTotal, rep2.sections);
}

console.log('== 6. Event Log 和事实投影原有预算仍然有效 ==');
{
  const st = newGameState();
  // 50 条长期（imp3）长行 + 30 条近期（imp1）长行：分档装配后总体积 > 4000，触发既有预算整行丢弃
  for (let i = 0; i < 50; i++) appendEvent(st, { kind: 'world', summary: '长期里程碑事件第' + i + '件：' + '重要叙事摘要'.repeat(15), turn: i + 1, source: 'auto', importance: 3 });
  for (let i = 0; i < 30; i++) appendEvent(st, { kind: 'world', summary: '近期江湖流水第' + i + '件：' + '普通叙事摘要'.repeat(15), turn: 51 + i, source: 'auto', importance: 1 });
  const out = buildSystemPrompt(st, []);
  const rep = getLastPromptReport()!;
  const rec = getLastRecallReport();
  check('6a 事件区既有预算仍生效（整区 ≤4000 字符）', rep.sections.find(s => s.name === '卷宗+事件+事实+人物记忆')!.chars <= PROMPT_BUDGETS.chronicle + PROMPT_BUDGETS.event + PROMPT_BUDGETS.fact, rep.sections);
  check('6b 事件区既有预算报告仍产出（budgetDropped 有记录）', !!rec && rec.budgetDropped.length > 0, rec?.budgetDropped?.length);
  check('6c 事件区注入字符 ≤ EVENT_INJECT_MAX_CHARS', (rec?.chars ?? 0) <= 4000, rec?.chars);
}

console.log('== 7 & 8 & 9. 旧档加载 / 构建不改 GameState / 多次构建稳定 ==');
{
  const legacy = newGameState();
  // 旧档形态：无 loadedRules / 无 cultivation / 无 eventLog 字段
  (legacy as unknown as Record<string, unknown>).loadedRules = undefined;
  const snapshot = JSON.stringify(legacy);
  const out1 = buildSystemPrompt(legacy, []);
  const out2 = buildSystemPrompt(legacy, []);
  check('7a 旧档（无 loadedRules 字段）构建正常', out1.includes('妄想目标') && getLastPromptReport() !== null);
  check('8a 构建不修改原始 GameState（JSON 快照一致）', JSON.stringify(legacy) === snapshot);
  check('9a 多次构建同一上下文结果稳定（字节级一致）', out1 === out2);
  // 大量数据下同样稳定
  const heavy = newGameState();
  for (const s of ['主持总则', '行动选择', '总责', '卷宗心法', '叙事调度', '输出协议', '设定特化区', '卷宗心法']) loadRule(heavy, s === '输出协议' ? 'read_components' : (['总责', '卷宗心法', '叙事调度'].indexOf(s) >= 0 ? 'read_plot' : 'read_story'), s);
  const hr = ((heavy as unknown as { loadedRules?: unknown[] }).loadedRules ||= []) as unknown[];
  hr.push({ section: '主持总则', content: '重复条目应被去重' });
  const h1 = buildSystemPrompt(heavy, []);
  const h2 = buildSystemPrompt(heavy, []);
  check('9b 含脏数据的大量规则下构建仍稳定', h1 === h2 && (h1.match(/【主持总则】/g) || []).length === 1);
}

console.log('== 卷宗预算（buildMemoryContext 直接验证，覆盖 fallback 路径） ==');
{
  const st = newGameState();
  // 12 个主题 × ~600 字符 ≈ 7200 > 预算 4000：装最新（插入序尾部），丢最旧
  for (let i = 0; i < 12; i++) st.chronicle['卷宗主题' + String(i).padStart(2, '0')] = '主题' + i + '的当前态记录。' + '细节'.repeat(280);
  const dropped: { name: string; reason: string }[] = [];
  const mem = buildMemoryContext(st, { chronicleDropped: dropped });
  check('C1 卷宗区未超预算', estimateChars(mem) <= PROMPT_BUDGETS.chronicle + 300, estimateChars(mem));
  check('C2 丢弃的是最旧主题（保最新）', !mem.includes('【卷宗主题00】') && mem.includes('【卷宗主题11】'), dropped.map(d => d.name));
  check('C3 排除记录含原因（预算数字）', dropped.length > 0 && dropped.every(d => d.reason.includes('超限')), dropped[0]);
  check('C4 输出保持原主题顺序（最新在尾部）', mem.indexOf('【卷宗主题08】') < mem.indexOf('【卷宗主题11】'), undefined);
  // fallback 路径（不传 out）：卷宗预算同样生效，无异常
  const mem2 = buildMemoryContext(st, { chronicleDropped: [] });
  check('C5 fallback 共用构造同样受预算约束', estimateChars(mem2) <= PROMPT_BUDGETS.chronicle + 300 && !mem2.includes('【卷宗主题00】'));
}

console.log('== 10. 大量规则和事件同时存在时的性能 ==');
{
  const st = newGameState();
  const ALL10 = [
    ['设定特化区', '开局与创角', '主持总则', '每幕流程', '授权与暂停', '行动选择', '正文与人物', '结算'],
    ['总责', '故事线账', '钩子埋用收', '新人物', '新事物与消息', '意外剧情', '关系与物品归属', '比重回看', '卷宗心法', '世界事件账', '人物驱动', '阶段大纲', '叙事调度', '战斗与善后', '主动履职', '自动办理边界'],
    ['图鉴注册', '输出协议', '界面适配'],
  ];
  (st as unknown as { loadedRules: unknown[] }).loadedRules = ALL10.flat().map(section => ({ section, content: '【' + section + '】合成规则内容。'.repeat(120) }));
  for (let i = 0; i < 500; i++) appendEvent(st, { kind: 'world', summary: '长剧情事件第' + i + '件：人物与地点交织的叙事摘要_' + '叙事'.repeat(8), turn: i + 1, source: 'auto', importance: i % 20 === 0 ? 3 : 1 });
  for (let i = 0; i < 30; i++) st.chronicle['大卷宗' + String(i).padStart(2, '0')] = '卷宗主题' + i + '。' + '正文'.repeat(150);
  // 预热一次（排除 JIT 冷启动）
  buildSystemPrompt(st, []);
  const t0 = Date.now();
  let out = '';
  for (let i = 0; i < 20; i++) out = buildSystemPrompt(st, []);
  const perCall = (Date.now() - t0) / 20;
  check('10a 24 章规则 + 500 事件 + 30 主题卷宗单次构建 < 100ms（实测 ' + perCall.toFixed(1) + 'ms）', perCall < 100, perCall);
  check('10b 极端体积下总输出仍受控（≤ 总预算 + 必读强制装填余量）', out.length <= PROMPT_TOTAL_BUDGET + 12000, out.length);
  const rep = getLastPromptReport()!;
  // 新 main：卷宗默认索引模式（不注入全文故无裁剪）；排除记录以规则区为准
  check('10c 极端体积下规则排除记录可追踪', rep.excludedRules.length > 0, { rules: rep.excludedRules.length });
}

console.log(`\n结果：通过 ${pass}，失败 ${failCount}`);
if (failCount > 0) throw new Error(failCount + ' 项断言失败');
