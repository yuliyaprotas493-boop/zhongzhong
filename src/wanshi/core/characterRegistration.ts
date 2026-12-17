// 主角自动注册（2026-11-30 治本修图鉴不注册）：按本地版
// core/characterRegistration.ts 的 finishCharacterCreation 移植，只留注册那半——
// 创角定案时代码直接立梯子并注册主角，不经过模型。
// 本地版还负责解析创角表单、改 phase/step；仓库版里 runTurn（App.vue）已做完那些，
// 这里只注册。人物内核只用仓库版 tujian.ts 已有的六项（驱动/经历/恐惧/心智/说话方式/
// 关键关系），本地版 core 里那项「长相」仓库版没有，容貌改放介绍与属性表，不进内核。
import type { GameState, V2SlotRecord } from '../types';
import { readCharacter } from './character';
import { protagonistEntry, protagonistName } from './imageEligibility';
import { ensureCharacterRegistry, ensureTujian, linkEntryToPerson, upsertEntry, upsertLadder } from './tujian';
import {
  addName, registerPerson, resolvePersonByName, updateLife,
  type AddNameInput, type CharacterRegistry, type NameRecord, type PersonRecord,
} from './characters/identity';
import type { CharacterId } from './characters/ids';
import type { Provenance } from './characters/common';
import type { LifeState } from './characters/lifecycle';
import { sha256 } from './random/sha256';
import { runV2Transaction } from './saveIdb';

/**
 * C11 接线：按名取人——在册唯一命中就复用那张身份证，未知就程序发新号，
 * 同名多人（歧义）不猜、不发新号、不合并，调用方自行挂起。返回的新 registry
 * 须由调用方写回 reg.characters（身份册是不可变风格的值，函数只返回新值）。
 */
export interface EnsurePersonResult {
  readonly registry: CharacterRegistry;
  readonly personId: CharacterId | null;
  readonly person: PersonRecord | null;
  readonly created: boolean;
  readonly ambiguous: boolean;
}

export function ensurePersonForName(
  registry: CharacterRegistry,
  name: string,
  source: Provenance,
  fromEventId?: string | null,
): EnsurePersonResult {
  const resolution = resolvePersonByName(registry, name);
  if (resolution.status === 'resolved') {
    return { registry, personId: resolution.id as CharacterId, person: registry.people[resolution.id] ?? null, created: false, ambiguous: false };
  }
  if (resolution.status === 'archived' && resolution.candidateIds?.length === 1) {
    // 已确认死亡仍是同一个人，不许借“未知”再发新号（死了不能换皮重发）。
    const id = resolution.candidateIds[0] as CharacterId;
    return { registry, personId: id, person: registry.people[id] ?? null, created: false, ambiguous: false };
  }
  if (resolution.status === 'ambiguous') {
    return { registry, personId: null, person: null, created: false, ambiguous: true };
  }
  const created = registerPerson(registry, { name, source, ...(fromEventId !== undefined ? { fromEventId } : {}) });
  return { registry: created.registry, personId: created.person.id, person: created.person, created: true, ambiguous: false };
}

/**
 * W-CHAR-DOUBLE：主角/亲友注册发号前先问槽（与结算登场同一招，settlement.ts 的
 * resolveSlotPersonForName 同形，只是查槽里的册）。
 * 内存认得 → 照旧走提交（门判 duplicate，不多写）；内存不认得 → 先读槽：
 * 槽里唯一命中就复用那张身份证（不新发号、不再提批，只把槽里那条人并进内存册）；
 * 槽里歧义/已故不猜、拒登场；槽读不到失败闭合。返回 'submit' 时调用方照旧发号提批；
 * 返回 'reuse' 时调用方只镜像、不提批。门一字不动，不在门里按名去重。
 */
export type RegistrationPersonResolution =
  | { kind: 'reuse' | 'submit'; registry: CharacterRegistry; personId: CharacterId; person: PersonRecord }
  | { kind: 'ambiguous' | 'archived' | 'unreadable' };

type SlotPersonHit =
  | { status: 'resolved'; personId: CharacterId; registry: CharacterRegistry; person: PersonRecord }
  | { status: 'archived' | 'ambiguous' | 'unknown' | 'unreadable' };

async function resolveSlotPersonForName(gate: CharacterGate, name: string): Promise<SlotPersonHit> {
  let slotRegistry: CharacterRegistry | null;
  try {
    slotRegistry = await readSlotRegistry(gate.slotId);
  } catch {
    return { status: 'unreadable' };
  }
  if (!slotRegistry) return { status: 'unknown' };
  const resolution = resolvePersonByName(slotRegistry, (name ?? '').trim());
  if (resolution.status === 'resolved') {
    const person = slotRegistry.people[resolution.id as CharacterId];
    if (!person) return { status: 'unknown' };
    return { status: 'resolved', personId: resolution.id as CharacterId, registry: slotRegistry, person };
  }
  if (resolution.status === 'archived') return { status: 'archived' };
  if (resolution.status === 'ambiguous') return { status: 'ambiguous' };
  return { status: 'unknown' };
}

async function resolvePersonForRegistration(
  registry: CharacterRegistry, name: string, source: Provenance, gate: CharacterGate,
): Promise<RegistrationPersonResolution> {
  const mem = resolvePersonByName(registry, (name ?? '').trim());
  if (mem.status === 'ambiguous') return { kind: 'ambiguous' };
  if (mem.status === 'archived') return { kind: 'archived' };
  if (mem.status === 'resolved') {
    const person = registry.people[mem.id as CharacterId];
    if (!person) return { kind: 'ambiguous' }; // 不应发生：认出却无记录，不猜
    return { kind: 'submit', registry, personId: mem.id as CharacterId, person };
  }
  // 内存未知：发新号之前先问槽。槽里已落册就复用那张身份证，不新发号、不再提批。
  const slotHit = await resolveSlotPersonForName(gate, name);
  if (slotHit.status === 'resolved') {
    return {
      kind: 'reuse',
      registry: {
        ...registry,
        revision: Math.max(registry.revision, slotHit.registry.revision),
        people: { ...registry.people, [slotHit.personId]: slotHit.person },
      },
      personId: slotHit.personId, person: slotHit.person,
    };
  }
  if (slotHit.status === 'archived') return { kind: 'archived' };
  if (slotHit.status === 'ambiguous') return { kind: 'ambiguous' };
  if (slotHit.status === 'unreadable') return { kind: 'unreadable' };
  const ensured = ensurePersonForName(registry, name, source);
  if (ensured.ambiguous || !ensured.personId || !ensured.person) return { kind: 'ambiguous' };
  return { kind: 'submit', registry: ensured.registry, personId: ensured.personId, person: ensured.person };
}

/* —— W-CHAR-GATE：人物写提交缝（接 C11-wire 与 W-GATE-KINDS 的 character.* kind） ——
 * 缝，不接门：只按 C2-W2 的 commitRandomOutcome 同款做法，把算好的人物写包成批、
 * 交给调用方传进来的 submit（生产传 execute），门答 committed/duplicate 才算落册。
 * 缝本身不写内存、不读门外状态：发号（registerPerson / addName 的纯函数）在提批前算好，
 * 批号是内容的纯函数（同槽同内容必同批号，重提即 duplicate）；提批前先读当前槽 revision
 * 当 baseRevision，stale 直接 CONFLICT、失败闭合，调用方下轮重试。门拒则内存一字不动；
 * 门落册后调用方才把算好的注册表镜像进内存——镜像是已提交结果的应用，不是绕门直写。
 * 注意：门只写槽 state 里的身份册（state.tujian.characters），图鉴条目（upsertEntry /
 * linkEntryToPerson）不在 character.* kind 里，仍走既有整档保存路，与旧口径一致。 */

/** 人物写批的来源口径（与 W-GATE-KINDS 的 CHAR_SOURCE 同形，门内不变量 #2 核 type/producer）。 */
export const CHARACTER_GATE_RULES_VERSION = 'character-registry-v1';

export type CharacterGateKind = 'character.register' | 'character.addName' | 'character.updateLife';

/** submit 回来的最小形状：execute 的 TransactionResult 可直接代入（多余字段忽略）。 */
// Only the App's isolated turn gate may return prepared. This allows mirroring
// on that candidate, not a durable receipt: snapshot commit is still required.
export type CharacterGateResult =
  | { status: 'prepared' }
  | { status: 'committed' | 'duplicate'; revision: number }
  | { status: 'rejected'; code: string; details: string };

/** character.* 单命令批（与门内 Batch 同形；单批只许一族、单命令，门已定）。 */
export interface CharacterBatch {
  schemaVersion: 1;
  rulesVersion: string;
  storeId: 'wanshi';
  slotId: string;
  branchId: string;
  baseRevision: number;
  batchId: string;
  actor: string;
  cause: string;
  commands: [{ kind: CharacterGateKind; commandId: string; payload: unknown }];
}

export type CharacterGateSubmit = (batch: CharacterBatch) => Promise<CharacterGateResult>;

/** 人物写门：槽身份 + 提交函数 + 现读 revision。调用方（App.vue）从当前存档槽造一个传进来；
 * 无槽可造时返回 null，调用方失败闭合、不走旧路。 */
export interface CharacterGate {
  readonly slotId: string;
  readonly branchId: string;
  readonly actor: string;
  readonly rulesVersion: string;
  readonly submit: CharacterGateSubmit;
  /** 提批前现读当前槽 revision（不缓存）；槽未迁移/读不到时抛错，调用方失败闭合。 */
  readonly readRevision: () => Promise<number>;
}

/** 从槽号造门；slotId 为空时返回 null（调用方跳过人物写，不 legacy 直写）。 */
export function characterGateForSlot(
  slotId: string | null | undefined,
  submit: CharacterGateSubmit,
  opts?: { branchId?: string; actor?: string; rulesVersion?: string },
): CharacterGate | null {
  if (!slotId) return null;
  const branchId = opts?.branchId ?? 'main';
  return {
    slotId, branchId,
    actor: opts?.actor ?? 'host',
    rulesVersion: opts?.rulesVersion ?? CHARACTER_GATE_RULES_VERSION,
    submit,
    readRevision: () => readSlotRevision(slotId),
  };
}

/** 现读槽 revision（只读事务，不写）。槽记录不存在即抛错——未迁移槽的写一律拒绝。 */
export async function readSlotRevision(slotId: string): Promise<number> {
  let revision: number | undefined;
  await runV2Transaction(['slots'], 'readonly', async tx => {
    const rec = (await tx.get('slots', slotId)) as V2SlotRecord | undefined;
    if (!rec || typeof rec.revision !== 'number') {
      throw new Error(`slot ${slotId} is not migrated in IDB v2; character write refused`);
    }
    revision = rec.revision;
  });
  return revision as number;
}

/** 只读槽里的身份册（CONFLICT 核实专用：人在槽里即已提交过，不写）。 */
export async function readSlotRegistry(slotId: string): Promise<CharacterRegistry | null> {
  let registry: CharacterRegistry | null = null;
  await runV2Transaction(['slots'], 'readonly', async tx => {
    const rec = (await tx.get('slots', slotId)) as V2SlotRecord | undefined;
    const characters = rec?.state?.tujian?.characters;
    registry = characters && typeof characters === 'object' && characters.people
      && typeof characters.people === 'object' && Array.isArray(characters.unresolved)
      ? characters : null;
  });
  return registry;
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj).sort().map(k => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

/** 确定性批号：同槽同内容必同批号——同一笔重提是 duplicate，不是第二笔。 */
export function characterBatchId(slotId: string, kind: CharacterGateKind, content: unknown): string {
  const digest = toHex(sha256(new TextEncoder().encode(canonicalJson({ slotId, kind, content }))));
  return `character-${kind.split('.')[1]}:${digest}`;
}

function characterSource(ref: string) {
  return { type: 'host', ref, producer: 'host', rulesVersion: CHARACTER_GATE_RULES_VERSION, trust: 'fact' };
}

export function buildCharacterRegisterBatch(
  person: PersonRecord, gate: CharacterGate, baseRevision: number, ref: string,
): CharacterBatch {
  const batchId = characterBatchId(gate.slotId, 'character.register', person);
  return {
    schemaVersion: 1, rulesVersion: gate.rulesVersion, storeId: 'wanshi',
    slotId: gate.slotId, branchId: gate.branchId, baseRevision, batchId,
    actor: gate.actor, cause: `character.register ${person.id} (${ref})`,
    commands: [{ kind: 'character.register', commandId: batchId, payload: { assertsFact: true, source: characterSource(ref), person } }],
  };
}

export function buildCharacterAddNameBatch(
  personId: CharacterId, name: NameRecord, gate: CharacterGate, baseRevision: number, ref: string,
): CharacterBatch {
  const batchId = characterBatchId(gate.slotId, 'character.addName', { personId, name });
  return {
    schemaVersion: 1, rulesVersion: gate.rulesVersion, storeId: 'wanshi',
    slotId: gate.slotId, branchId: gate.branchId, baseRevision, batchId,
    actor: gate.actor, cause: `character.addName ${personId} (${ref})`,
    commands: [{ kind: 'character.addName', commandId: batchId, payload: { assertsFact: true, source: characterSource(ref), personId, name } }],
  };
}

export function buildCharacterUpdateLifeBatch(
  personId: CharacterId, life: LifeState, gate: CharacterGate, baseRevision: number, ref: string,
): CharacterBatch {
  const batchId = characterBatchId(gate.slotId, 'character.updateLife', { personId, life });
  return {
    schemaVersion: 1, rulesVersion: gate.rulesVersion, storeId: 'wanshi',
    slotId: gate.slotId, branchId: gate.branchId, baseRevision, batchId,
    actor: gate.actor, cause: `character.updateLife ${personId} (${ref})`,
    commands: [{ kind: 'character.updateLife', commandId: batchId, payload: { assertsFact: true, source: characterSource(ref), personId, life } }],
  };
}

interface CharacterSubmitOutcome {
  readonly ok: boolean;
  readonly status: 'prepared' | 'committed' | 'duplicate' | 'rejected';
  readonly reason?: string;
}

/** 独立门等落册；回合内的 prepared 只可写隔离候选。拒绝或抛错不写。 */
async function submitCharacterBatch(batch: CharacterBatch, gate: CharacterGate): Promise<CharacterSubmitOutcome> {
  let result: CharacterGateResult;
  try {
    result = await gate.submit(batch);
  } catch (e) {
    return { ok: false, status: 'rejected', reason: `submit threw: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (result.status === 'rejected') return { ok: false, status: 'rejected', reason: `${result.code}: ${result.details}` };
  return { ok: true, status: result.status };
}

export interface SubmittedCharacter {
  readonly ok: boolean;
  readonly registry: CharacterRegistry;
  readonly status: 'prepared' | 'committed' | 'duplicate' | 'already-registered' | 'rejected';
  readonly reason?: string;
}

/**
 * 落册一人的提交：先读当前槽 revision 当 baseRevision，再提 character.register 批。
 * 门拒 CONFLICT 时读槽核实——人已在槽里就是早已提交过，按已提交处理（幂等重提）；
 * 人不在槽里（stale 或真冲突）则失败闭合，调用方不写内存、下轮重试。
 * 返回的 registry 是调用方算好的那份（含此人），只在 ok 时才可镜像进内存。
 */
export async function submitCharacterRegister(
  person: PersonRecord, registry: CharacterRegistry, gate: CharacterGate, ref: string,
): Promise<SubmittedCharacter> {
  let baseRevision: number;
  try {
    baseRevision = await gate.readRevision();
  } catch (e) {
    return { ok: false, registry, status: 'rejected', reason: `readRevision failed: ${e instanceof Error ? e.message : String(e)}` };
  }
  const submitted = await submitCharacterBatch(buildCharacterRegisterBatch(person, gate, baseRevision, ref), gate);
  if (submitted.ok) return { ok: true, registry, status: submitted.status };
  // CONFLICT（含 IDEMPOTENCY_CONFLICT）时读槽核实：批号是内容的纯函数，
  // 同一内容换了 baseRevision 重提时门报的是幂等冲突而非 duplicate——
  // 槽里已是同一内容就是早已提交过，按已提交处理；否则失败闭合。
  if (submitted.reason?.includes('CONFLICT')) {
    const slotRegistry = await readSlotRegistry(gate.slotId).catch(() => null);
    if (slotRegistry?.people[person.id]) return { ok: true, registry, status: 'already-registered' };
  }
  return { ok: false, registry, status: 'rejected', reason: submitted.reason };
}

export interface SubmittedName extends SubmittedCharacter {
  readonly name?: NameRecord;
}

/**
 * 改名提交：名字记录先由纯函数 addName 算好（同号追加、旧记录保留），再提 character.addName 批。
 * 门落册后才返回新注册表供调用方镜像；门拒则返回旧注册表，内存一字不动。
 * 生产目前没有改名调用方（只有测试与领域函数）：以后的改名入口必须走这里，不许另开写口。
 */
export async function submitCharacterAddName(
  registry: CharacterRegistry, personId: CharacterId, input: AddNameInput,
  gate: CharacterGate, ref = 'addName',
): Promise<SubmittedName> {
  let next: CharacterRegistry;
  try {
    next = addName(registry, personId, input);
  } catch (e) {
    return { ok: false, registry, status: 'rejected', reason: `addName refused: ${e instanceof Error ? e.message : String(e)}` };
  }
  const person = next.people[personId];
  const name = person.names[person.names.length - 1];
  let baseRevision: number;
  try {
    baseRevision = await gate.readRevision();
  } catch (e) {
    return { ok: false, registry, status: 'rejected', reason: `readRevision failed: ${e instanceof Error ? e.message : String(e)}` };
  }
  const submitted = await submitCharacterBatch(buildCharacterAddNameBatch(personId, name, gate, baseRevision, ref), gate);
  if (submitted.ok) return { ok: true, registry: next, name, status: submitted.status };
  // CONFLICT（含 IDEMPOTENCY_CONFLICT）时读槽核实：批号是内容的纯函数，
  // 同一内容换了 baseRevision 重提时门报的是幂等冲突而非 duplicate——
  // 槽里已是同一内容就是早已提交过，按已提交处理；否则失败闭合。
  if (submitted.reason?.includes('CONFLICT')) {
    const slotRegistry = await readSlotRegistry(gate.slotId).catch(() => null);
    if (slotRegistry?.people[personId]?.names.some(n => n.id === name.id)) {
      return { ok: true, registry: next, name, status: 'already-registered' };
    }
  }
  return { ok: false, registry, status: 'rejected', reason: submitted.reason };
}

/**
 * 生死提交：整份 LifeState 由调用方经 characters/lifecycle.ts 的纯函数算好传进来
 * （死亡确认须死亡事件、存活确认须存活事件、死人不得复活——门内再核一道）；
 * 缝里只提 character.updateLife 批。门落册后才由纯函数 updateLife 算新注册表供镜像；
 * 门拒则内存一字不动。updateLife 本身是纯函数，不直接写内存。
 */
export async function submitCharacterUpdateLife(
  registry: CharacterRegistry, personId: CharacterId, life: LifeState,
  gate: CharacterGate, ref = 'updateLife',
): Promise<SubmittedCharacter> {
  let baseRevision: number;
  try {
    baseRevision = await gate.readRevision();
  } catch (e) {
    return { ok: false, registry, status: 'rejected', reason: `readRevision failed: ${e instanceof Error ? e.message : String(e)}` };
  }
  const submitted = await submitCharacterBatch(buildCharacterUpdateLifeBatch(personId, life, gate, baseRevision, ref), gate);
  if (submitted.ok) {
    try {
      return { ok: true, registry: updateLife(registry, personId, life), status: submitted.status };
    } catch (e) {
      return { ok: false, registry, status: 'rejected', reason: `updateLife refused: ${e instanceof Error ? e.message : String(e)}` };
    }
  }
  // CONFLICT（含 IDEMPOTENCY_CONFLICT）时读槽核实：批号是内容的纯函数，
  // 同一内容换了 baseRevision 重提时门报的是幂等冲突而非 duplicate——
  // 槽里已是同一内容就是早已提交过，按已提交处理；否则失败闭合。
  if (submitted.reason?.includes('CONFLICT')) {
    const slotRegistry = await readSlotRegistry(gate.slotId).catch(() => null);
    const slotLife = slotRegistry?.people[personId]?.life;
    if (slotLife && canonicalJson(slotLife) === canonicalJson(life)) {
      try {
        return { ok: true, registry: updateLife(registry, personId, life), status: 'already-registered' };
      } catch (e) {
        return { ok: false, registry, status: 'rejected', reason: `updateLife refused: ${e instanceof Error ? e.message : String(e)}` };
      }
    }
  }
  return { ok: false, registry, status: 'rejected', reason: submitted.reason };
}

/** 生图九项（本地版 imageEligibility.ts PERSON_IMAGE_DETAIL_LABELS 原样移植；仓库版同名常量未导出） */
export const PERSON_IMAGE_DETAIL_LABELS = [
  '性别', '年龄及外貌年龄', '脸型与五官', '发型与发色', '体态',
  '服饰', '随身配件', '人物气质', '当前伤势或特殊状态',
];

/** 按「标签：内容」抠标签值（本地版 entryRegistration.ts labeledDetails 原样移植） */
export function labeledDetails(text: string): Map<string, string> {
  const details = new Map<string, string>();
  for (const section of text.split(/[\n；;]/)) {
    const match = section.trim().match(/^([^：:]+)[：:]\s*(.+)$/);
    if (match) details.set(match[1].trim(), match[2].trim());
  }
  return details;
}

/** 创角定案时代码直接注册主角（不经过模型）。已注册则不动。返回是否新注册。
 * W-CHAR-GATE：注册先发号、再提批——发号（ensurePersonForName 的 registerPerson）
 * 与提批（submitCharacterRegister 的 character.register）之间不写内存；
 * 门落册（committed/duplicate/槽里已在册）后才把身份册镜像进内存、再落图鉴条目；
 * 门拒则一字不写，下轮提取重试。重试复用同一号（已有条目且已绑号时直接返回，
 * 不再发号）；旧条目未绑号时尝试按名精确绑定，歧义则保持未绑定、不猜、不发新号。 */
export async function registerProtagonist(state: GameState, gate: CharacterGate): Promise<boolean> {
  const character = readCharacter(state);
  const name = protagonistName(state);
  if (!name) return false;
  const existing = protagonistEntry(state);
  if (existing) {
    // 已绑号：重试复用同一号，不新发。未绑号的旧条目：精确绑定一次，歧义就留原样。
    if (existing.personId) return false;
    try {
      const reg = ensureTujian(state);
      const registry = ensureCharacterRegistry(reg);
      const resolved = await resolvePersonForRegistration(registry, name, { kind: 'registry', ref: 'character-creation' }, gate);
      if (resolved.kind === 'reuse') {
        // 槽里已落册：复用那张身份证，不新发号、不再提批，只镜像并绑条目。
        reg.characters = resolved.registry;
        linkEntryToPerson(reg, resolved.registry, existing.name, resolved.personId);
      } else if (resolved.kind === 'submit') {
        // 先过门：门落册（或核实已在册）后再绑条目；门拒则条目保持未绑定。
        const submitted = await submitCharacterRegister(resolved.person, resolved.registry, gate, 'registerProtagonist');
        if (!submitted.ok) return false;
        reg.characters = submitted.registry; // 先镜像身份册，再绑条目；绑失败下轮重试同一号，不发新号。
        linkEntryToPerson(reg, submitted.registry, existing.name, resolved.personId);
      }
      // 歧义/已故/槽读不到：不猜、不登场，条目保持未绑定，下轮再试。
    } catch { /* 绑定失败不拦定案；下轮提取时会再补一次 */ }
    return false;
  }
  const origin = typeof character.出身 === 'string' ? character.出身 : '';
  const extra = typeof character['补充设定'] === 'string' ? character['补充设定'] : '';
  const looks = typeof character.容貌 === 'string' ? character.容貌 : '';
  // 没细节不注册：出身/灵根/容貌/补充设定/性别/年龄全空时，
  // 注册出的条目只有一句”主角：名字”+ 九项”未记录”——
  // 创角没填完就被定案轮次的提取抢先落册（2026-12-01 职场局）。
  // 占位值也不算细节：”待定””待玩家确认”只是没填完的标记，
  // 2026-12-04 坊市局出身”坊市人家（待玩家确认）”骗过守卫落册。
  // 岗位这类不进介绍与属性表的字段不算细节。
  const realText = (v: unknown): string => typeof v === 'string' && v.trim() && !v.includes('待定') && !v.includes('待玩家确认') ? v.trim() : '';
  const hasDetail = [origin, character.灵根, extra, looks, character.性别, character.年龄]
    .some(v => !!realText(v));
  if (!hasDetail) return false;
  const realOrigin = realText(origin);
  const realLooks = realText(looks);
  const realExtra = realText(extra);
  const background = [
    realOrigin && `出身：${realOrigin}`,
    realText(character.灵根) && `灵根：${realText(character.灵根)}`,
  ].filter((value): value is string => !!value);
  const features = labeledDetails([looks, extra].join('\n'));
  const appearance: [string, string][] = PERSON_IMAGE_DETAIL_LABELS.map(label => [label,
    (label === '性别' ? (typeof character.性别 === 'string' ? character.性别 : undefined) : undefined)
    || features.get(label)
    || (label === '年龄及外貌年龄' ? (typeof character.年龄 === 'string' ? character.年龄 : undefined) : undefined)
    || '未记录',
  ]);
  const registry = ensureTujian(state);
  const grade = '凡品';
  if (!registry.ladders.人物?.some(entry => entry.name === grade)) {
    upsertLadder(registry, '人物', { name: grade, rank: 1, color: '#a9a59b' });
  }
  // W-CHAR-GATE：先发号（歧义不发新号、不注册无身份证的条目），再提批落册；
  // 号只在门落册后才写回身份册，门拒不留半条身份；条目落在镜像之后，条目失败不丢人。
  // W-CHAR-DOUBLE：内存不认得时发号前先问槽——槽里已落册就复用那张身份证，
  // 不新发号、不再提批，只镜像槽里那条人再落条目；歧义/已故/槽读不到不登场。
  const characters = ensureCharacterRegistry(registry);
  const resolved = await resolvePersonForRegistration(characters, name, { kind: 'registry', ref: 'character-creation' }, gate);
  if (resolved.kind !== 'reuse' && resolved.kind !== 'submit') return false;
  if (resolved.kind === 'reuse') {
    registry.characters = resolved.registry;
  } else {
    let submitted: SubmittedCharacter;
    try {
      submitted = await submitCharacterRegister(resolved.person, resolved.registry, gate, 'registerProtagonist');
    } catch {
      return false; // 提交失败不拦定案；下轮提取时会再补一次
    }
    if (!submitted.ok) return false;
    registry.characters = submitted.registry;
  }
  try {
    upsertEntry(registry, {
      name, kind: '人物', grade, createdTurn: state.messages.length, personId: resolved.personId,
      desc: [`主角：${name}`, realLooks && `长相：${realLooks}`, ...background].filter(Boolean).join('；'),
      stats: appearance,
      core: { known: {
        drive: [realOrigin && `出身：${realOrigin}`].filter((value): value is string => !!value),
        experiences: [...background, ...(realExtra ? [realExtra] : [])],
      } },
    });
  } catch {
    return false; // 条目落不下：身份已在门里，下轮提取会再补条目；不报注册成功。
  }
  return true;
}

/** 不当名字的泛称（出现在 [关系]/[卷宗] 里也不注册） */
export const GENERIC_NAMES = new Set(['主角', '玩家', '本人', '自己', '某人', '路人', '众人', '大家', '那人', '此人']);

/** 名字合法性：2–12 字，不含空白与分隔标点，不是不当泛称 */
export function registerableName(name: string): boolean {
  const n = name.trim();
  if (n.length < 2 || n.length > 12 || GENERIC_NAMES.has(n)) return false;
  // 原型安全：拒掉 Object.prototype 自有属性名（__proto__/constructor/prototype 等），
  // 与 ledger.ts registeredCurrencyNames 的 guard 同口径；否则 upsertEntry 的直接赋值会改写原型。
  if (Object.hasOwn(Object.prototype, n)) return false;
  return !/[\s，。；：、()（）[\]「」『』《》〈〉“”''·…—]/.test(n);
}

/** 创角定案时顺手登记已定亲友：[关系] 里的人逐个注册为人物·凡品。
    创角轮模型已按规则把家人写进 [关系]，这里只做程序侧落册，不经过模型。
    已在册的、主角本人、名字不合规的都跳过。返回新注册的名字。
    W-CHAR-GATE：每人先发号、再提批落册，门落册后才镜像身份册、落图鉴条目；
    门拒不落无身份证的条目。同名已在册两人时新来的不猜、不合并、不顶掉旧条目
    （图鉴仍按名 key，同名第二人暂无独立卡面，身份以身份册为准，见接线报告未解决清单）；
    旧条目未绑号时精确绑定一次。 */
export async function registerFamilyFromRelations(state: GameState, gate: CharacterGate): Promise<string[]> {
  const added: string[] = [];
  const registry = ensureTujian(state);
  const protagonist = protagonistName(state);
  for (const person of state.dash?.people ?? []) {
    const name = (person.name || '').trim();
    if (!registerableName(name) || name === protagonist) continue;
    const existing = registry.entries[name];
    if (existing) {
      // 已有条目：未绑号就精确绑定一次；已绑号或歧义都保持原样，不顶替。
      if (!existing.personId) {
        try {
          const characters = ensureCharacterRegistry(registry);
          const resolved = await resolvePersonForRegistration(characters, name, { kind: 'registry', ref: 'character-creation:family' }, gate);
          if (resolved.kind === 'reuse') {
            // 槽里已落册：复用那张身份证，不新发号、不再提批，只镜像并绑条目。
            registry.characters = resolved.registry;
            linkEntryToPerson(registry, resolved.registry, name, resolved.personId);
          } else if (resolved.kind === 'submit') {
            const submitted = await submitCharacterRegister(resolved.person, resolved.registry, gate, 'registerFamilyFromRelations');
            if (submitted.ok) {
              registry.characters = submitted.registry; // 先镜像，再绑条目；绑失败下轮重试同一号。
              linkEntryToPerson(registry, submitted.registry, name, resolved.personId);
            }
          }
          // 歧义/已故/槽读不到：不猜、不登场，条目保持未绑定。
        } catch { /* 绑定失败不拦定案 */ }
      }
      continue;
    }
    const desc = [person.role, person.note].filter(Boolean).join('；') || '创角时登场的人物';
    try {
      const characters = ensureCharacterRegistry(registry);
      const resolved = await resolvePersonForRegistration(characters, name, { kind: 'registry', ref: 'character-creation:family' }, gate);
      if (resolved.kind !== 'reuse' && resolved.kind !== 'submit') continue; // 歧义/已故/槽读不到不猜，不落无身份证的条目
      if (resolved.kind === 'reuse') {
        // 槽里已落册：复用那张身份证，不新发号、不再提批，只镜像再落条目。
        registry.characters = resolved.registry;
      } else {
        const submitted = await submitCharacterRegister(resolved.person, resolved.registry, gate, 'registerFamilyFromRelations');
        if (!submitted.ok) continue; // 门拒：不落无身份证的条目。
        registry.characters = submitted.registry;
      }
      upsertEntry(registry, {
        name, kind: '人物', grade: '凡品', createdTurn: state.messages.length, desc, personId: resolved.personId,
        stats: person.role ? [['身份', person.role]] : undefined,
      });
      added.push(name);
    } catch { /* 名字不合规就跳过，不拦定案 */ }
  }
  return added;
}
