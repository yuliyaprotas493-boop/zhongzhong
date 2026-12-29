// 每轮结束后程序侧提取注册（2026-11-30 治本修图鉴不注册）：不靠模型调工具，
// 直接读本轮已解析的结构化数据——[关系]、[背包]、[卷宗] 人物志/物权账/功法账——
// 把首次出现的名字注册进图鉴。已在册的条目一律不动（不覆盖模型写的介绍和内核）。
// 无工具兜底模式下也照常跑（提取是代码，不是工具调用）。
import { isFormLabel } from './storyDetails';
import type { GameState } from '../types';
import { ensureTujian, findGrade, upsertEntry, type TujianEntry, type TujianRegistry } from './tujian';
import { protagonistName } from './imageEligibility';
import { registerFamilyFromRelations, registerProtagonist, registerableName, type CharacterGate } from './characterRegistration';
import { cappedExcerpt } from './mind/omittedNote';

/** [卷宗] 可同步的册子 → 图鉴 kind（只同步这三册：都是「一条一物」的清单体） */
const CHRONICLE_BOOKS: Record<string, string> = {
  '人物志': '人物',
  '物权账': '物品',
  '功法账': '功法',
};

/** 「名字：内容」或「名字——内容」行 → { name, desc }；认不出返回 null */
function parseChronicleLine(line: string): { name: string; desc: string } | null {
  const text = line.trim().replace(/^[-•·\d.、\s]+/, '');
  const match = text.match(/^([^：:—\-－]{2,12})[：:—\-－]\s*(.+)$/);
  if (!match) return null;
  const name = match[1].replace(/（[^）]*）|\([^)]*\)/g, '').trim();
  // REPORT-257：说明超 200 字帽内明说未列字数，不静默截断。
  const desc = cappedExcerpt(match[2].trim(), 200);
  if (isFormLabel(name) || !registerableName(name) || desc.length < 2) return null;
  return { name, desc };
}

function tryRegister(reg: TujianRegistry, entry: TujianEntry): boolean {
  try {
    upsertEntry(reg, entry);
    return true;
  } catch {
    return false;
  }
}

/** [背包] 物品 → 图鉴物品条目（品级沿用行囊写的，认不出落回凡品） */
function extractBackpack(reg: TujianRegistry, state: GameState, added: string[]): void {
  for (const item of state.dash?.items ?? []) {
    const name = (item.name || '').trim();
    if (isFormLabel(name) || !registerableName(name) || reg.entries[name]) continue;
    // 只登记模型已标出品级或来源的物（模型自己标重的信号）：没标的留在行囊里，
    // 不自动进图鉴——否则一轮行囊全数进册，一次性、通用、还没定性的东西全成条目
    // （2026-12-01 职场局：工牌/笔记本/手机/体检单/收据五样全进了图鉴）。
    // 模型仍可用 tj_upsert_entry 按“重要且还会再登场”显式登记。
    if (!item.grade?.trim() && !item.source?.trim()) continue;
    const grade = item.grade && findGrade(reg, '物品', item.grade) ? item.grade : '凡品';
    const desc = (item.desc || '').trim() || (item.source ? `来源：${item.source}` : '行囊中的物品');
    if (tryRegister(reg, { name, kind: '物品', grade, createdTurn: state.messages.length, desc })) added.push(name);
  }
}

/** [卷宗] 三册 → 图鉴条目（只注册新名字，整册重写也不重复落册） */
function extractChronicle(reg: TujianRegistry, state: GameState, added: string[]): void {
  for (const [book, kind] of Object.entries(CHRONICLE_BOOKS)) {
    const text = state.chronicle?.[book];
    if (!text) continue;
    for (const line of text.split('\n')) {
      const parsed = parseChronicleLine(line);
      if (!parsed || reg.entries[parsed.name]) continue;
      if (tryRegister(reg, { name: parsed.name, kind, grade: '凡品', createdTurn: state.messages.length, desc: parsed.desc })) {
        added.push(parsed.name);
      }
    }
  }
}

/**
 * 每轮结束后调用：把本轮结构化数据里首次出现的名字注册进图鉴。
 * 幂等（已在册的不动），永不抛错（提取失败也不拦存档）。返回新注册的名字。
 * 调用点：App.vue onDone，解析完成、存档写入之前。
 * W-CHAR-GATE：主角与亲友的人物写经提交门（gate）；gate 为 null 时人物写跳过、
 * 失败闭合，[背包]/[卷宗] 的条目提取照常跑（条目不在 character.* kind 里）。
 */
export async function extractTurnRegistrations(state: GameState, gate: CharacterGate | null = null): Promise<string[]> {
  const added: string[] = [];
  try {
    if (!state || typeof state !== 'object') return added;
    const reg = ensureTujian(state);
    if (gate) {
      if (await registerProtagonist(state, gate)) added.push(protagonistName(state)); // 旧档补主角；新档定案时已注册，这里直接跳过
      added.push(...await registerFamilyFromRelations(state, gate)); // [关系] 里的人
    }
    extractBackpack(reg, state, added); // [背包] 里的物
    extractChronicle(reg, state, added); // [卷宗] 三册里的名
  } catch { /* 提取失败不拦存档 */ }
  return added;
}
