/**
 * U05-FAST 存档信封自描述（SaveEnvelope）
 *
 * 盘上文档从裸 { slots, activeId } 升级为 { envelope, slots, activeId }：
 * - 加法式：envelope 是兄弟键，旧代码读新档仍能拿到 slots/activeId（向前兼容）；
 *   新代码读无 envelope 的旧档判 legacy，迁移后下一次落盘自动盖当前信封。
 * - saveVersion 是存档格式版本（与 appVersion 应用版本、protocolVersion
 *   GenUI 协议版本三者分开，互不冒充）。
 * - saveVersion 比当前新 = 未来版本写的档：绝不按旧格式硬读、绝不覆盖，
 *   由 storage 进损坏保护态保留原串（零静默存档损坏）。
 * - checksum 只盖元数据（版本三元组 + activeId + 每槽 id/savedAt/revision）：
 *   全量 payload 哈希每轮落盘约 10ms/80 万字，与 Q4 增量保存的性能取向冲突
 *   （storage.ts Q4 注释实测指纹 31ms），故不做；元数据校验和能发现信封
 *   被改/截断，payload 完整性仍靠 JSON 解析 + migrateStateDetailed 隔离。
 *   字段名就叫 checksum，覆盖范围在此写明，不冒充全量校验。
 * - 迁移后旧授权全过期不在本文件：storage 在 legacy 读入时对每槽跑
 *   migrateStateDetailed 剥除历史授权字段，CapabilityGrant 一律由
 *   buildHostContext 按当前世界版本现派生，历史回执永不授权。
 */
import { APP_VERSION } from '../text/appVersion';
import { SAVE_FORMAT_VERSION } from './saveVersion';

declare const __BUILD_ID__: string;
/** 构建号（vite define；node/单文件无此值时为空，信封不带 buildId）。 */
const BUILD_ID = typeof __BUILD_ID__ !== 'undefined' ? __BUILD_ID__ : '';

/** 当前存档格式版本（单源见 saveVersion.ts）。无 envelope 的旧档视为 0（legacy）。 */
export const SAVE_VERSION = SAVE_FORMAT_VERSION;
/** 当前 GenUI 协议版本（消息 protocol: 2 = GenUI 内核，与 types.ts 口径一致）。 */
export const PROTOCOL_VERSION = 2;

export interface SaveEnvelope {
  saveVersion: number;
  appVersion: string;
  protocolVersion: number;
  /** 写档构建号（旧档缺失判 legacy 语义，不拒读）。 */
  buildId?: string;
  /** 元数据校验和（覆盖范围见文件头），fnv1a 十六进制。 */
  checksum: string;
}

/** 信封校验需要的槽元数据（不读 state 内容）。 */
export interface EnvelopeSlotMeta {
  id: string;
  savedAt: string;
  revision?: number;
}

function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function metaText(env: Omit<SaveEnvelope, 'checksum'>, slots: readonly EnvelopeSlotMeta[], activeId: string | null): string {
  const slotPart = slots.map(s => `${s.id}@${s.savedAt}#${s.revision ?? ''}`).join('|');
  // buildId 段只在有值时拼：旧信封无此字段，校验和按旧口径验，不误判 invalid。
  const buildPart = env.buildId ? `${env.buildId}/` : '';
  return `${env.saveVersion}/${env.appVersion}/${env.protocolVersion}/${buildPart}${activeId ?? ''}/${slotPart}`;
}

/** 为一份即将落盘的文档盖当前信封。 */
/** 给任意版本三元组盖元数据校验和（迁移/测试构造未来档用）。 */
export function sealSaveEnvelope(
  base: Omit<SaveEnvelope, 'checksum'>, slots: readonly EnvelopeSlotMeta[], activeId: string | null,
): SaveEnvelope {
  return { ...base, checksum: fnv1a(metaText(base, slots, activeId)) };
}

export function currentSaveEnvelope(slots: readonly EnvelopeSlotMeta[], activeId: string | null): SaveEnvelope {
  return sealSaveEnvelope(
    { saveVersion: SAVE_VERSION, appVersion: APP_VERSION, protocolVersion: PROTOCOL_VERSION,
      ...(BUILD_ID ? { buildId: BUILD_ID } : {}) }, slots, activeId);
}

export type EnvelopeInspection =
  | { kind: 'current'; envelope: SaveEnvelope }
  | { kind: 'legacy'; detail: string }
  | { kind: 'newer'; envelope: SaveEnvelope; detail: string }
  | { kind: 'invalid'; detail: string };

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * 检查一份已解析存档文档的信封。
 * - 无 envelope 键 = legacy（旧格式，可迁移读入）；
 * - 形状非法 / 元数据校验和对不上 = invalid（不硬读，进保护态）；
 * - saveVersion > 当前 = newer（未来档，不硬读、不覆盖，进保护态）；
 * - saveVersion < 当前但有信封 = legacy（逐级迁移的入口，目前只有 0→1）。
 */
export function inspectSaveEnvelope(doc: unknown): EnvelopeInspection {
  if (!isPlainObject(doc)) return { kind: 'invalid', detail: '存档文档不是对象' };
  if (!('envelope' in doc) || doc.envelope === undefined) {
    return { kind: 'legacy', detail: '无信封旧档（saveVersion 0），迁移后盖当前信封' };
  }
  const env = doc.envelope;
  if (!isPlainObject(env)
    || !Number.isSafeInteger(env.saveVersion) || (env.saveVersion as number) < 0
    || typeof env.appVersion !== 'string' || !env.appVersion
    || !Number.isSafeInteger(env.protocolVersion) || (env.protocolVersion as number) < 0
    || (env.buildId !== undefined && typeof env.buildId !== 'string')
    || typeof env.checksum !== 'string' || !env.checksum) {
    return { kind: 'invalid', detail: '信封形状非法' };
  }
  const envelope = env as unknown as SaveEnvelope;
  const slots = Array.isArray(doc.slots) ? doc.slots : [];
  const meta: EnvelopeSlotMeta[] = slots.map(s => {
    const slot = isPlainObject(s) ? s : {};
    return {
      id: typeof slot.id === 'string' ? slot.id : '',
      savedAt: typeof slot.savedAt === 'string' ? slot.savedAt : '',
      revision: typeof slot.revision === 'number' ? slot.revision : undefined,
    };
  });
  const activeId = typeof doc.activeId === 'string' ? doc.activeId : null;
  if (fnv1a(metaText(envelope, meta, activeId)) !== envelope.checksum) {
    return { kind: 'invalid', detail: '信封元数据校验和不符（信封或槽元数据被改）' };
  }
  if (envelope.saveVersion > SAVE_VERSION) {
    return { kind: 'newer', envelope, detail: `存档格式 v${envelope.saveVersion} 比当前 v${SAVE_VERSION} 新` };
  }
  if (envelope.saveVersion < SAVE_VERSION) {
    return { kind: 'legacy', detail: `存档格式 v${envelope.saveVersion}，迁移到 v${SAVE_VERSION}` };
  }
  return { kind: 'current', envelope };
}
