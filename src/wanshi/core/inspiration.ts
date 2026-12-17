// 灵感库 · 数据层：AI 自己管的点子库（2026-12-01，绽令）
// 每轮自己看、自己新建、自己取用；不限题材；存在前端，随存档走。
// 种子是绽给的两条，原样种下；旧档进 ensure 时自动补。
import type { GameState} from '../types';
import { omittedNote } from './mind/omittedNote';

/* ---------- 类型 ---------- */

export type InspirationStatus = '未用' | '已用';

export interface InspirationEntry {
/** 短名（绽给的叫 灵感1/灵感2；AI 新建时自拟短名，同名即更新） */
name: string;
/** 灵感内容，一两句 */
text: string;
/** 可用在哪（哪段、哪种场面） */
usableAt: string;
status: InspirationStatus;
/** 用在哪（章节/场面），标已用时填 */
usedAt?: string;
createdTurn?: number;
usedTurn?: number;
}

export interface InspirationLibrary {
entries: Record<string, InspirationEntry>;
}

/** 软上限：到顶只提醒，不静默删（对齐图鉴 TUJIAN_MAX_ENTRIES 的做法） */
export const INSPIRATION_MAX_ENTRIES = 100;

/* ---------- 种子 ---------- */

export const INSPIRATION_SEEDS: readonly InspirationEntry[] = [
{
name: '灵感1',
text: '全城人每晚做同一个梦，只有主角记得',
usableAt: '主角发现真相那段',
status: '未用',
},
{
name: '灵感2',
text: '记忆可以存银行，主角的童年被人取走了',
usableAt: '反转',
status: '已用',
usedAt: '反转',
},
];

/* ---------- 读写 ---------- */

/** 旧档补灵感库字段；种子常驻：缺失的种子补上，已有的种子只补文字与可用在哪，不动状态。 */
export function ensureInspirations(state: GameState): InspirationLibrary {
const raw = (state as GameState & { inspirations?: InspirationLibrary}).inspirations;
const lib: InspirationLibrary = raw && typeof raw === 'object' && raw.entries && typeof raw.entries === 'object'
? raw
: { entries: {}};
for (const seed of INSPIRATION_SEEDS) {
const old = lib.entries[seed.name];
if (!old) {
lib.entries[seed.name] = {...seed};
} else {
if (old.text!== seed.text) old.text = seed.text;
if (old.usableAt!== seed.usableAt) old.usableAt = seed.usableAt;
if (!old.status) old.status = seed.status;
}
}
(state as GameState & { inspirations?: InspirationLibrary}).inspirations = lib;
return lib;
}

/** 只读访问（对齐 peekTujian）：上下文构建与界面用，缺失时返回带种子的临时库，不写回存档 */
export function peekInspirations(state: GameState): InspirationLibrary {
const raw = (state as GameState & { inspirations?: InspirationLibrary}).inspirations;
if (raw && typeof raw === 'object' && raw.entries && typeof raw.entries === 'object') {
const entries = {...raw.entries};
for (const seed of INSPIRATION_SEEDS) {
if (!entries[seed.name]) entries[seed.name] = {...seed};
}
return { entries};
}
return { entries: Object.fromEntries(INSPIRATION_SEEDS.map(seed => [seed.name, {...seed}]))};
}

function cleanText(value: unknown, field: string): string {
if (typeof value!== 'string' ||!value.trim()) throw new Error(`灵感缺少${field}，未保存`);
return value.trim();
}

/** 新建一条灵感；同名即更新内容与可用在哪，不动状态。 */
export function addInspiration(lib: InspirationLibrary, input: {
name: unknown; text: unknown; usableAt?: unknown; createdTurn?: number;
}): InspirationEntry {
const name = cleanText(input.name, '名字');
const text = cleanText(input.text, '内容');
const usableAt = typeof input.usableAt === 'string'? input.usableAt.trim(): '';
if (Object.keys(lib.entries).length >= INSPIRATION_MAX_ENTRIES &&!Object.hasOwn(lib.entries, name)) {
throw new Error(`灵感库已有 ${INSPIRATION_MAX_ENTRIES} 条，先用掉一些再记新的，未保存`);
}
const old = lib.entries[name];
const entry: InspirationEntry = old
? {...old, text, usableAt}
: { name, text, usableAt, status: '未用', createdTurn: input.createdTurn};
lib.entries[name] = entry;
return entry;
}

/** 把一条真正写进正文的灵感标为已用，写清用在哪；没记过的名字打回。 */
export function markInspirationUsed(lib: InspirationLibrary, input: {
name: unknown; usedAt?: unknown; usedTurn?: number;
}): InspirationEntry {
const name = cleanText(input.name, '名字');
const entry = lib.entries[name];
if (!entry) throw new Error(`灵感库里没有「${name}」，先用 inspire（action=新增）记下来`);
const usedAt = typeof input.usedAt === 'string'? input.usedAt.trim(): '';
entry.status = '已用';
if (usedAt) entry.usedAt = usedAt;
if (typeof input.usedTurn === 'number') entry.usedTurn = input.usedTurn;
return entry;
}

/* ---------- 上下文 ---------- */

/** 每轮注入上下文的行：未用在前（全列），已用最近 5 条在后（只记名字与用在哪，防重复用）。 */
export function inspirationLines(state: GameState): string[] {
const entries = Object.values(peekInspirations(state).entries);
const unused = entries.filter(entry => entry.status!== '已用');
const usedAll = entries.filter(entry => entry.status === '已用')
.sort((a, b) => (b.usedTurn?? 0) - (a.usedTurn?? 0));
const used = usedAll.slice(0, 5);
const lines = unused.map(entry =>
`${entry.name}：${entry.text}${entry.usableAt? `（可用在：${entry.usableAt}）`: ''}`);
for (const entry of used) {
lines.push(`${entry.name}：${entry.text}${entry.usedAt? `（用在：${entry.usedAt}）`: ''}`);
}
// REPORT-214：已用超 5 静默会让防重复用落空，尾行明说。
if (usedAll.length > used.length)
lines.push(omittedNote(usedAll.length - used.length));
if (!lines.length) return ['灵感库是空的，想到好点子就调 inspire（action=新增）记下来。'];
return lines;
}

/** 读工具全文：未用与已用的完整清单。 */
export function listInspirations(state: GameState): string {
const entries = Object.values(peekInspirations(state).entries);
if (!entries.length) return '灵感库是空的。';
const unused = entries.filter(entry => entry.status!== '已用');
const used = entries.filter(entry => entry.status === '已用');
const render = (entry: InspirationEntry) =>
`${entry.name}：${entry.text}`
+ (entry.usableAt? `（可用在：${entry.usableAt}）`: '')
+ (entry.usedAt? `（用在：${entry.usedAt}）`: '');
return [
`灵感库共 ${entries.length} 条，未用 ${unused.length} 条，已用 ${used.length} 条。`,
...unused.map(render),
...used.map(render),
].join('\n');
}
