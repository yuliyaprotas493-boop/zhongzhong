/**
 * StreamPartial · 流式局部渲染的观察层契约（U05-FAST，情报契约 §9 落地）。
 *
 * 硬规则：partial 只观察、不授权。
 * - 已闭合的节点/叶子先渲染；未闭合的尾巴只给骨架（skeletons）+ pendingPaths。
 * - 半截字符串/数字/字面量绝不猜值：叶子未被定界符确认就不进 value。
 *   （旧预览走 completeFenceJson tier-2 补闭合，半截文本会被当真值渲染——本模块取代它。）
 * - committed 只在整份信封严格 JSON.parse 成功且无尾随杂质时为 true；
 *   提交/回执/改世界事实只认 committed，canCommit 是唯一门。
 * - 截断（EOF）与损坏（unexpected char）分开：损坏标 invalid，调用方保留上一安全帧。
 *
 * 解析法：容错递归下降，只收已闭合成员。容器（对象/数组）可带已闭合子集进
 * value 并在 pendingPaths 留痕——JSON 顺序书写，未闭合路径恒为最右脊柱，
 * 所以骨架渲染在树尾即正确位置。纯字符串函数，无 I/O、不碰 DOM、零模型调用。
 */

export interface StreamSkeleton {
  /** 未闭合节点在信封中的路径，如 root.children[2]。 */
  path: string;
  /** type 已闭合时给出类型提示（骨架可按类型占位）；未知为 null。 */
  nodeType: string | null;
}

export interface StreamPartial<T> {
  /** 只含已闭合叶子 + 脊柱容器的观察值；尚无可用内容为 null。 */
  value: T | null;
  /** 未闭合路径（最右脊柱）；committed 时恒空。 */
  pendingPaths: string[];
  /** 整份信封严格解析成功才 true。false 的节点禁止交互提交/进回执。 */
  committed: boolean;
  /** 未闭合组合节点的骨架占位（至多一个，恒在树尾）。 */
  skeletons: StreamSkeleton[];
  /** 不是截断而是损坏（非法字符/结构错误）：调用方保留上一安全帧。 */
  invalid: boolean;
  /** 已完全闭合的组合节点数（带闭合 type 的闭合对象）；随流单调不减。 */
  closedNodeCount: number;
}

/** 提交门：只有完整信封能提交。partial 猜值不得残留、不得授权。 */
export function canCommit<T>(partial: StreamPartial<T>): boolean {
  return partial.committed && !partial.invalid && partial.pendingPaths.length === 0 && partial.value !== null;
}

const MAX_DEPTH = 64;

type Outcome =
  | { kind: 'closed'; value: unknown }
  | { kind: 'partial'; value: unknown } // 容器带已闭合子集，未闭合
  | { kind: 'pending' } // 叶子/空容器未闭合，无可用值
  | { kind: 'invalid' };

class PartialParser {
  private pos = 0;
  readonly pendingPaths: string[] = [];
  closedNodeCount = 0;
  deepestSkeleton: StreamSkeleton | null = null;

  constructor(private readonly text: string) {}

  private peek(): string | undefined { return this.text[this.pos]; }
  private skipWs(): void {
    while (this.pos < this.text.length) {
      const ch = this.text[this.pos]!;
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') this.pos++;
      else break;
    }
  }
  private atEof(): boolean { this.skipWs(); return this.pos >= this.text.length; }

  parseRoot(): Outcome {
    if (this.atEof()) return { kind: 'pending' };
    const out = this.parseValue('', 0);
    if (out.kind === 'closed' && !this.atEof()) return { kind: 'invalid' }; // 尾随杂质
    return out;
  }

  private parseValue(path: string, depth: number): Outcome {
    if (depth > MAX_DEPTH) return { kind: 'invalid' };
    this.skipWs();
    const ch = this.peek();
    if (ch === undefined) { this.pendingPaths.push(path || '$'); return { kind: 'pending' }; }
    if (ch === '{') return this.parseObject(path, depth);
    if (ch === '[') return this.parseArray(path, depth);
    if (ch === '"') {
      const s = this.parseString();
      if (s === 'pending') { this.pendingPaths.push(path || '$'); return { kind: 'pending' }; }
      if (s === 'invalid') return { kind: 'invalid' };
      return { kind: 'closed', value: s };
    }
    if (ch === '-' || (ch >= '0' && ch <= '9')) return this.parseNumber(path);
    if (ch === 't' || ch === 'f' || ch === 'n') return this.parseLiteral(path);
    return { kind: 'invalid' };
  }

  /** 闭合字符串才返回值；未闭合 pending；非法转义/控制字符 invalid。 */
  private parseString(): string | 'pending' | 'invalid' {
    const start = this.pos;
    this.pos++; // opening quote
    while (this.pos < this.text.length) {
      const ch = this.text[this.pos]!;
      if (ch === '\\') { this.pos += 2; continue; }
      if (ch === '"') {
        this.pos++;
        try { return JSON.parse(this.text.slice(start, this.pos)) as string; }
        catch { return 'invalid'; }
      }
      if (ch.charCodeAt(0) < 0x20) return 'invalid';
      this.pos++;
    }
    this.pos = start;
    return 'pending';
  }

  /** 数字必须被定界符确认才算闭合：EOF 处的 12 可能长成 123，绝不猜。 */
  private parseNumber(path: string): Outcome {
    const start = this.pos;
    const m = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(this.text.slice(start));
    if (!m) {
      // 只有 '-' 或 '-.' 这类前缀：可能是截断，也可能损坏；后续字符已到则损坏。
      const rest = this.text.slice(start);
      if (/^-?$/.test(rest) || /^-?\d+\.$/.test(rest) || /^-?\d+(?:\.\d+)?[eE][+-]?$/.test(rest)) {
        this.pendingPaths.push(path || '$');
        return { kind: 'pending' };
      }
      return { kind: 'invalid' };
    }
    const end = start + m[0].length;
    const next = this.text[end];
    if (next === undefined) { this.pendingPaths.push(path || '$'); return { kind: 'pending' }; }
    if (next === '.' || next === 'e' || next === 'E') {
      // 小数/指数部分还没写完（或写坏）：后面还有字符就按损坏处理由上层定界符检查兜底，
      // 这里只认「紧跟 EOF 的不完整尾巴」为 pending。
      const rest = this.text.slice(end);
      if (/^\.$/.test(rest) || /^[eE][+-]?$/.test(rest)) {
        this.pendingPaths.push(path || '$');
        return { kind: 'pending' };
      }
      return { kind: 'invalid' };
    }
    this.pos = end;
    return { kind: 'closed', value: Number(m[0]) };
  }

  private parseLiteral(path: string): Outcome {
    const rest = this.text.slice(this.pos);
    for (const [word, value] of [['true', true], ['false', false], ['null', null]] as const) {
      if (rest.startsWith(word)) {
        const next = rest[word.length];
        if (next === undefined) { this.pendingPaths.push(path || '$'); return { kind: 'pending' }; }
        if (/[A-Za-z0-9_$]/.test(next)) return { kind: 'invalid' };
        this.pos += word.length;
        return { kind: 'closed', value };
      }
      if (word.startsWith(rest)) { this.pendingPaths.push(path || '$'); return { kind: 'pending' }; }
    }
    return { kind: 'invalid' };
  }

  private parseObject(path: string, depth: number): Outcome {
    this.pos++; // {
    const obj: Record<string, unknown> = {};
    const pendingBefore = this.pendingPaths.length;
    let closed = false;
    let sawAny = false;
    for (;;) {
      this.skipWs();
      const ch = this.peek();
      if (ch === undefined) break;
      if (ch === '}') { this.pos++; closed = true; break; }
      if (sawAny) {
        if (ch !== ',') return { kind: 'invalid' };
        this.pos++;
        this.skipWs();
        if (this.peek() === undefined) break;
        if (this.peek() === '}') return { kind: 'invalid' }; // 尾随逗号是损坏不是截断
      }
      if (this.peek() !== '"') return { kind: 'invalid' };
      const key = this.parseString();
      if (key === 'pending') { this.pendingPaths.push(path || '$'); break; }
      if (key === 'invalid') return { kind: 'invalid' };
      this.skipWs();
      if (this.peek() === undefined) { this.pendingPaths.push(joinPath(path, key)); break; }
      if (this.peek() !== ':') return { kind: 'invalid' };
      this.pos++;
      const childPath = joinPath(path, key);
      const out = this.parseValue(childPath, depth + 1);
      if (out.kind === 'invalid') return out;
      sawAny = true;
      if (out.kind === 'closed' || out.kind === 'partial') setMember(obj, key, out.value);
      else delete obj[key]; // 重复键的后值未闭合：旧值也不得冒充现值
      if (out.kind !== 'closed') break; // 脊柱到此为止，后面还没写到
    }
    if (closed) {
      if (typeof obj.type === 'string') this.closedNodeCount++;
      return { kind: 'closed', value: obj };
    }
    if (this.pendingPaths.length === pendingBefore) this.pendingPaths.push(path || '$');
    // 组合节点骨架：路径在 root 之下、且是带 type（或 type 未到）的对象。
    if (path === 'root' || path.startsWith('root.') || path.startsWith('root[')) {
      const nodeType = typeof obj.type === 'string' ? obj.type : null;
      if (nodeType !== null || path.endsWith(']') || path === 'root') {
        if (!this.deepestSkeleton || path.length > this.deepestSkeleton.path.length) {
          this.deepestSkeleton = { path, nodeType };
        }
      }
    }
    return Object.keys(obj).length > 0 ? { kind: 'partial', value: obj } : { kind: 'pending' };
  }

  private parseArray(path: string, depth: number): Outcome {
    this.pos++; // [
    const arr: unknown[] = [];
    const pendingBefore = this.pendingPaths.length;
    let attempted = false;
    let closed = false;
    for (;;) {
      this.skipWs();
      const ch = this.peek();
      if (ch === undefined) break;
      if (ch === ']') { this.pos++; closed = true; break; }
      if (attempted) {
        if (ch !== ',') return { kind: 'invalid' };
        this.pos++;
        this.skipWs();
        if (this.peek() === undefined) break;
        if (this.peek() === ']') return { kind: 'invalid' };
      }
      const idx = arr.length;
      const out = this.parseValue(`${path}[${idx}]`, depth + 1);
      if (out.kind === 'invalid') return out;
      attempted = true;
      if (out.kind === 'closed' || out.kind === 'partial') arr.push(out.value);
      if (out.kind !== 'closed') break;
    }
    if (closed) return { kind: 'closed', value: arr };
    if (this.pendingPaths.length === pendingBefore) this.pendingPaths.push(path || '$');
    return arr.length > 0 ? { kind: 'partial', value: arr } : { kind: 'pending' };
  }
}

function joinPath(path: string, key: string): string {
  return path ? `${path}.${key}` : key;
}

function setMember(obj: Record<string, unknown>, key: string, value: unknown): void {
  if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
    Object.defineProperty(obj, key, { value, enumerable: true, writable: true, configurable: true });
  } else {
    obj[key] = value;
  }
}

/**
 * 解析一份（可能未写完的）围栏信封体。
 * committed 时 value 与严格 JSON.parse 逐字等价；未 committed 时 value 只含已闭合部分。
 */
export function parseStreamPartialEnvelope(body: string): StreamPartial<Record<string, unknown>> {
  const text = body.replace(/^\uFEFF/, '');
  // 终局严格复核：整份能严格解析才 committed，partial 猜值不残留。
  try {
    const value: unknown = JSON.parse(text);
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const counter = new PartialParser(text);
      counter.parseRoot();
      return {
        value: value as Record<string, unknown>,
        pendingPaths: [],
        committed: true,
        skeletons: [],
        invalid: false,
        closedNodeCount: counter.closedNodeCount,
      };
    }
    return { value: null, pendingPaths: [], committed: false, skeletons: [], invalid: true, closedNodeCount: 0 };
  } catch { /* 未闭合或损坏，走容错扫描分开判定 */ }
  const parser = new PartialParser(text);
  const out = parser.parseRoot();
  if (out.kind === 'invalid') {
    return { value: null, pendingPaths: [], committed: false, skeletons: [], invalid: true, closedNodeCount: parser.closedNodeCount };
  }
  const value = (out.kind === 'closed' || out.kind === 'partial') && out.value && typeof out.value === 'object' && !Array.isArray(out.value)
    ? out.value as Record<string, unknown>
    : null;
  return {
    value,
    pendingPaths: [...new Set(parser.pendingPaths)],
    committed: false,
    skeletons: parser.deepestSkeleton ? [parser.deepestSkeleton] : [],
    invalid: false,
    closedNodeCount: parser.closedNodeCount,
  };
}

/**
 * 增量入口：chunk 逐段喂入，snapshot 记忆化——同一长度不重解析；
 * 观察值签名不变时返回同一对象，调用方据此跳过重渲染（已闭合前缀冻结）。
 */
export class FenceStreamPartial {
  private body = '';
  private cached: StreamPartial<Record<string, unknown>> | null = null;
  private cachedSignature = '';

  push(chunk: string): StreamPartial<Record<string, unknown>> {
    if (chunk) { this.body += chunk; this.cached = null; }
    return this.snapshot();
  }

  snapshot(): StreamPartial<Record<string, unknown>> {
    if (this.cached) return this.cached;
    const next = parseStreamPartialEnvelope(this.body);
    const signature = JSON.stringify([next.value, next.pendingPaths, next.committed, next.skeletons, next.invalid]);
    if (this.previous && signature === this.cachedSignature) {
      this.cached = this.previous;
      return this.cached;
    }
    this.cachedSignature = signature;
    this.previous = next;
    this.cached = next;
    return next;
  }
  private previous: StreamPartial<Record<string, unknown>> | null = null;

  reset(): void {
    this.body = '';
    this.cached = null;
    this.previous = null;
    this.cachedSignature = '';
  }
}
