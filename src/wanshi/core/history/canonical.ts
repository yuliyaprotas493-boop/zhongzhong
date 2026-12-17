// 规范化序列化与内容指纹：同一内容总得到同一字符串/同一 SHA-256。
// 用于事件内容校验（同 ID 同版本异内容拒绝、归档完整性核验），不是签名，也不证明事实为真。

/** 稳定 JSON：对象键递归排序，数组保持顺序，undefined 字段省略（与 JSON 持久化口径一致）。 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalValue(value));
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (value && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      const entry = source[key];
      if (entry !== undefined) out[key] = canonicalValue(entry);
    }
    return out;
  }
  return value;
}

import { sha256 } from '../random/sha256';

/** 同步纯 TS SHA-256（与 SubtleCrypto 同算法同结果）：非安全上下文无 subtle 也能算指纹。 */
export async function sha256Hex(text: string): Promise<string> {
  const bytes: Uint8Array<ArrayBuffer> = new TextEncoder().encode(text);
  // 大输入（整份快照/备份）优先 SubtleCrypto 不卡主线程；非安全上下文回退同步版，同结果。
  try {
    if (globalThis.crypto?.subtle) {
      const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    }
  } catch { /* fall through to sync */ }
  return Array.from(sha256(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

/** 带域分隔的内容指纹，避免不同记录类型之间指纹串用。 */
export async function contentFingerprint(domain: string, value: unknown): Promise<string> {
  if (!domain.trim()) throw new Error('fingerprint domain required');
  return sha256Hex(domain + '\n' + canonicalJson(value));
}
