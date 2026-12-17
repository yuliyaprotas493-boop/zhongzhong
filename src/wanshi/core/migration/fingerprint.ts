// 同步 SHA-256（复用 C2 的 core/random/sha256.ts，与异步 SubtleCrypto 同算法同结果）。
import { sha256 } from '../random/sha256';

/** 文本的 SHA-256 十六进制摘要（来源指纹、批哈希共用此口径）。 */
export function sha256Hex(text: string): string {
  const digest = sha256(new TextEncoder().encode(text));
  return Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
}
