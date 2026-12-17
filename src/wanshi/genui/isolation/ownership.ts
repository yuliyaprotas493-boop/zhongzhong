// C15 · S4 所有权解析：绑定/表达式/动作只能沿祖先链向上解析。
// 纯函数，不抛异常；越级访问返回明确原因（后代 / 旁支 / 未知）。
import type { CompositionIndex } from '../state/scope';

export type OwnershipReason = 'self' | 'ancestor' | 'descendant' | 'sibling' | 'unknown-room' | 'unknown-key';

export interface OwnershipResolution {
  ok: boolean;
  addr: string;
  key: string;
  owner?: string;
  reason: OwnershipReason;
  /** 整棵树里声明了该键的所有房间（先序）。 */
  declaredIn: string[];
  /** 除 owner 之外的声明房间，供诊断“同名但不同房”。 */
  alsoDeclaredIn: string[];
}

/** 从根到 addr 的祖先链（含 addr 自身）；未知地址返回空数组。 */
export function ancestorsOf(index: CompositionIndex, addr: string): string[] {
  if (!index.byAddr.has(addr)) return [];
  const chain: string[] = [];
  let current: string | null = addr;
  while (current !== null) {
    chain.unshift(current);
    current = index.byAddr.get(current)?.parent ?? null;
  }
  return chain;
}

/** ancestor 是否在 addr 的祖先链上（含自身）。 */
export function isWithin(index: CompositionIndex, ancestor: string, addr: string): boolean {
  return ancestorsOf(index, addr).includes(ancestor);
}

/** 严格祖先：不含自身。 */
export function isAncestor(index: CompositionIndex, ancestor: string, addr: string): boolean {
  return ancestor !== addr && isWithin(index, ancestor, addr);
}

/** 最近一个声明了 key 的祖先（含自身）；只向上找，绝不看后代与旁支。 */
export function resolveOwner(index: CompositionIndex, addr: string, key: string): string | undefined {
  for (const candidate of ancestorsOf(index, addr).reverse()) {
    const room = index.byAddr.get(candidate);
    if (room?.keys.has(key)) return candidate;
  }
  return undefined;
}

export function explainOwnership(index: CompositionIndex, addr: string, key: string): OwnershipResolution {
  const declaredIn = index.rooms.filter(room => room.keys.has(key)).map(room => room.addr);
  if (!index.byAddr.has(addr)) {
    return { ok: false, addr, key, reason: 'unknown-room', declaredIn, alsoDeclaredIn: [] };
  }
  const owner = resolveOwner(index, addr, key);
  if (owner !== undefined) {
    return {
      ok: true,
      addr,
      key,
      owner,
      reason: owner === addr ? 'self' : 'ancestor',
      declaredIn,
      alsoDeclaredIn: declaredIn.filter(candidate => candidate !== owner),
    };
  }
  if (declaredIn.length === 0) {
    return { ok: false, addr, key, reason: 'unknown-key', declaredIn, alsoDeclaredIn: [] };
  }
  if (declaredIn.some(candidate => isAncestor(index, addr, candidate))) {
    return { ok: false, addr, key, reason: 'descendant', declaredIn, alsoDeclaredIn: declaredIn };
  }
  return { ok: false, addr, key, reason: 'sibling', declaredIn, alsoDeclaredIn: declaredIn };
}

export type ActionReason = 'action' | 'unknown-action' | 'unknown-room' | 'unknown-key';

export interface ActionOwnership {
  ok: boolean;
  owner?: string;
  reason: ActionReason;
  key?: string;
}

/** 动作归属它引用的键所在房间；动作对象没有登记过就是未知动作。 */
export function explainAction(index: CompositionIndex, action: unknown): ActionOwnership {
  if (action === null || typeof action !== 'object') return { ok: false, reason: 'unknown-action' };
  const owners = index.actionOwner.get(action as object);
  if (owners === undefined || !owners.length) return { ok: false, reason: 'unknown-action' };
  const record = action as Record<string, unknown>;
  const key = typeof record.key === 'string' ? record.key : undefined;
  const owner = owners[0];
  if (owners.some(o => !index.byAddr.has(o))) return { ok: false, owner, reason: 'unknown-room', key };
  if (key !== undefined && !index.byAddr.get(owner)!.keys.has(key)) return { ok: false, owner, reason: 'unknown-key', key };
  return { ok: true, owner, reason: 'action', key };
}
