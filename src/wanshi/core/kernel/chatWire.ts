import type { StreamEvent } from './stream';

type Packet = Record<string, unknown>;
const record = (v: unknown): v is Packet => !!v && typeof v === 'object' && !Array.isArray(v);
const fail = (message: string): never => { throw new Error(`${message}，本轮未保存。`); };
const MAX_FRAME = 2 * 1024 * 1024;
// Full JSON is held before display. Use a tighter limit only for this new compatibility path.
const MAX_BUFFERED_RESPONSE = 1024 * 1024;
export type ChatFrame = { line: string | null; packet: Packet | null };

/** Chat Completions SSE + legacy one-JSON-per-line gateways. This is not a native vendor API adapter. */
export class ChatFrameCursor {
  private decoder = new TextDecoder('utf-8', { fatal: true });
  private tail = '';
  private pending = '';
  private fragments = 0;
  private skipLF = false;
  private closed = false;
  private framing: 'sse' | 'ndjson' | undefined;
  private responseKind: 'stream' | 'header' | 'object' | 'buffered';
  private bodyBytes = 0;
  private bodyParts: string[] = [];

  constructor(contentType = '') {
    if (/^text\/html\b/i.test(contentType.trim())) throw new TerminalChatError('接口返回了网页而非模型回复，请检查接口地址是否缺少 /v1。');
    this.responseKind = /^application\/json\s*(?:;|$)/i.test(contentType.trim()) ? 'header' : 'stream';
  }

  *push(bytes?: Uint8Array, eof = false): Generator<ChatFrame> {
    if (this.closed) fail('接口流已关闭');
    let text: string;
    try { text = eof ? this.decoder.decode(bytes) : this.decoder.decode(bytes, { stream: true }); }
    catch (err) {
      if (this.responseKind !== 'stream') throw new TerminalChatError('接口的非流式回复无法按 UTF-8 读取。');
      throw err;
    }
    // Some compatible endpoints honor the request but return one complete Chat Completion.
    // Only try this when explicitly labeled JSON; real SSE/NDJSON keeps its existing decoder.
    if (this.responseKind !== 'stream') {
      this.bodyBytes += bytes?.byteLength ?? 0;
      this.bodyParts.push(text);
      const head = this.responseKind === 'header' ? text.trimStart() : text;
      if (this.responseKind === 'header' && head) this.responseKind = /^[{\[]/.test(head) ? 'object' : 'stream';
      if (this.responseKind === 'object' && (eof || /[\r\n]/.test(head))) {
        const firstLine = this.bodyParts.join('').trimStart().split(/[\r\n]/, 1)[0];
        this.responseKind = isLegacyJsonLine(firstLine) ? 'stream' : 'buffered';
      }
      if (this.responseKind === 'stream') {
        text = this.bodyParts.join('');
        this.bodyParts = [];
      } else {
        if (this.bodyBytes > MAX_BUFFERED_RESPONSE) throw new TerminalChatError('接口的非流式回复超出安全读取上限。');
        if (eof) {
          this.closed = true;
          const body = this.bodyParts.join('');
          this.bodyParts = [];
          // One actual buffered receipt. Never generate a faux SSE line or a [DONE] marker.
          yield { line: null, packet: readBufferedChatCompletion(body) };
        }
        return;
      }
    }
    let start = 0;
    if (this.skipLF && text.length) { if (text[0] === '\n') start = 1; this.skipLF = false; }
    for (let i = start; i < text.length; i++) {
      const c = text[i];
      if (c !== '\r' && c !== '\n') continue;
      const line = this.tail + text.slice(start, i);
      this.tail = '';
      if (c === '\r') {
        if (text[i + 1] === '\n') i++;
        else if (i + 1 === text.length) this.skipLF = true;
      }
      start = i + 1;
      yield* this.line(line);
    }
    this.tail += text.slice(start);
    if (this.tail.length + this.pending.length > MAX_FRAME) fail('接口流数据帧超限');
    if (eof) {
      this.closed = true;
      // An unterminated line is not a complete SSE frame. Never manufacture a finish signal.
      if (this.tail.trim() || this.pending) fail('接口流包含未结束的数据帧');
    }
  }

  private *line(line: string): Generator<ChatFrame> {
    if (line.length + this.pending.length > MAX_FRAME) fail('接口流数据帧超限');
    if (!line) {
      if (this.pending) fail('接口流包含不完整的数据帧');
      return;
    }
    // Recognize the wire framing once. Do not silently lose bare JSON chunks
    // or switch protocols midway through a response. Record both as R0 data lines.
    const sse = line.startsWith('data:');
    const trimmed = line.trim();
    if (!trimmed) return;
    const bare = trimmed.startsWith('{') || trimmed === '[DONE]' || trimmed.startsWith('[');
    if (!sse && !bare) {
      if (this.framing === 'ndjson') fail('逐行 JSON 接口流包含非 JSON 数据');
      // SSE comments and standard metadata; other SSE fields are ignored per SSE.
      return;
    }
    const framing = sse ? 'sse' : 'ndjson';
    if (this.framing && this.framing !== framing) fail('接口流中途变更数据帧格式');
    this.framing = framing;
    const data = sse ? line.slice(5).replace(/^ /, '') : trimmed;
    if (!this.pending && !data.trim()) return;
    if (data.trim() === '[DONE]') {
      if (this.pending) fail('结束帧之前存在不完整的数据帧');
      yield { line: 'data: [DONE]', packet: null }; return;
    }
    const joined = this.pending ? this.pending + '\n' + data : data;
    let value: unknown;
    try { value = JSON.parse(joined); }
    catch { if (framing === 'ndjson') fail('逐行 JSON 接口流包含不完整的数据帧'); if (++this.fragments > 128) fail('接口流数据帧分行超限'); this.pending = joined; return; }
    if (!record(value)) fail('接口流数据帧不是对象');
    // R0 remains one logical data frame per entry. Fold multiline JSON losslessly.
    const wire = this.pending || framing === 'ndjson' ? 'data: ' + JSON.stringify(value) : line;
    this.pending = '';
    this.fragments = 0;
    yield { line: wire, packet: value as Packet };
  }
}

function filtered(results: unknown): boolean {
  return !!results && typeof results === 'object' && Object.values(results).some(v => record(v) && v.filtered === true);
}
function stringField(value: unknown): string | undefined {
  if (value === null || value === undefined) return;
  if (typeof value !== 'string') fail('接口流字段类型不受支持');
  return value as string;
}
function textContent(value: unknown): string {
  if (!Array.isArray(value)) return stringField(value) ?? '';
  // Only explicit textual parts. Never turn reasoning, refusal or tool data into prose.
  return value.map(part => {
    if (!record(part) || (part.type !== 'text' && part.type !== 'output_text') || typeof part.text !== 'string') return fail('接口流包含不受支持的正文片段');
    return part.text;
  }).join('');
}

// 有明确错误或拒绝信号；不要当作丢包自动重放整轮。
export class TerminalChatError extends Error {}

function isLegacyJsonLine(head: string): boolean {
  if (head.trim() === '[DONE]') return true;
  try {
    const packet: unknown = JSON.parse(head);
    if (!record(packet)) return false;
    if (packet.object === 'chat.completion.chunk') return true;
    return Array.isArray(packet.choices) &&
      (packet.choices.some(choice => record(choice) && choice.delta != null && choice.message == null) ||
       packet.choices.length === 0 && packet.usage != null && packet.object !== 'chat.completion');
  } catch { return false; }
}

/** A buffered answer can deliver text, not acquire new execution authority. */
function readBufferedChatCompletion(body: string): Packet {
  const reject = (text: string): never => { throw new TerminalChatError(text); };
  let result: unknown;
  try { result = JSON.parse(body); }
  catch { return reject('接口返回的非流式回复不完整，本轮未保存。'); }
  if (!record(result)) return reject('无法识别接口的非流式回复，本轮未保存。');
  // The normal packet decoder reports controlled status only, never arbitrary upstream errors.
  if (result.error || result.type === 'error' || result.type === 'response.failed' || result.type === 'response.incomplete') return result;
  const choices = result.choices;
  if (!Array.isArray(choices) || choices.length !== 1 || !record(choices[0])) return reject('接口未返回唯一的非流式正文，本轮未保存。');
  const choice = choices[0];
  const message = choice.message;
  if (!record(message) || choice.delta != null || (choice.index != null && choice.index !== 0) ||
      (message.role != null && message.role !== 'assistant') ||
      (result.object != null && result.object !== 'chat.completion')) return reject('无法识别接口的非流式回复，本轮未保存。');
  const reason = choice.finish_reason;
  if (message.refusal || reason === 'content_filter' || filtered(choice.content_filter_results)) return reject('输出被接口拒绝或过滤。');
  const requestedTools = message.tool_calls != null && (!Array.isArray(message.tool_calls) || message.tool_calls.length > 0);
  if (message.function_call != null || requestedTools || reason === 'tool_calls') {
    return reject('接口的非流式回复请求了工具，本轮没有执行；请检查接口的流式工具支持。');
  }
  if (reason !== 'stop' && reason !== 'length') return reject('接口的非流式回复缺少明确结束状态，本轮未保存。');
  let text: string;
  try { text = textContent(message.content); }
  catch { return reject('接口的非流式回复中含不支持的正文格式，本轮未保存。'); }
  if (reason === 'stop' && !text.trim()) return reject('接口已返回完整回复，但未提供可用正文。');
  // Carry only original text, usage and supported finish into the normal turn.
  return {
    choices: [{ index: 0, delta: { content: text }, finish_reason: reason }],
    usage: result.usage,
    prompt_filter_results: result.prompt_filter_results,
  };
}

export type ChatPacket = { events: StreamEvent[]; finishReason: string | null };
/** Shared by live dispatch and R0 replay. No model-family guesses or tool authorization. */
export function decodeChatPacket(packet: Packet): ChatPacket {
  if (packet.error || packet.type === 'error' || packet.type === 'response.failed' || packet.type === 'response.incomplete') {
    // 网关可在 HTTP 200 之后发错误帧。只接纳数值状态，不把上游诊断或凭据展示给玩家。
    const error = record(packet.error) ? packet.error : packet;
    const status = [error.status, error.status_code, error.code, packet.status]
      .find(v => (typeof v === 'number' || typeof v === 'string') && /^[45][0-9]{2}$/.test(String(v)));
    throw new TerminalChatError(status ? '接口返回 ' + status : '接口流返回错误。');
  }
  if (Array.isArray(packet.prompt_filter_results) && packet.prompt_filter_results.some(v => record(v) && filtered(v.content_filter_results))) throw new TerminalChatError('输出被接口拒绝或过滤。');
  const choices = packet.choices;
  if (choices == null || Array.isArray(choices) && choices.length === 0) return { events: [], finishReason: null };
  if (!Array.isArray(choices) || choices.some(v => !record(v))) return fail('接口流 choices 格式异常');
  const zero = choices.filter(c => c.index === 0);
  if (zero.length > 1 || (!zero.length && (choices.length !== 1 || choices[0].index != null))) return fail('接口流无法确定唯一正文候选');
  const choice = zero[0] ?? choices[0];
  const delta = choice.delta;
  if (choice.message != null) fail('接口流返回非增量消息');
  if (delta != null && !record(delta)) return fail('接口流 delta 格式异常');
  if (delta?.refusal || choice.finish_reason === 'content_filter' || filtered(choice.content_filter_results)) throw new TerminalChatError('输出被接口拒绝或过滤。');
  const finishReason = stringField(choice.finish_reason) || null;
  if (finishReason && !['stop', 'length', 'tool_calls'].includes(finishReason)) return fail('接口流返回未知结束状态');
  const events: StreamEvent[] = [];
  if (delta) {
    const primary = stringField(delta.reasoning_content);
    const alternate = primary == null ? stringField(delta.reasoning) : undefined;
    const reasoning = primary ?? alternate;
    if (reasoning) events.push({ kind: 'reasoning-delta', text: reasoning });
    const text = textContent(delta.content);
    if (text) events.push({ kind: 'text-delta', text });
    if (delta.function_call != null) fail('接口流返回未支持的旧工具调用');
    if (delta.tool_calls != null) {
      if (!Array.isArray(delta.tool_calls)) return fail('接口流工具列表格式异常');
      for (const tc of delta.tool_calls) {
        if (!record(tc) || (tc.type != null && tc.type !== 'function') || (tc.function != null && !record(tc.function))) return fail('接口流工具格式异常');
        const index = tc.index ?? (delta.tool_calls.length === 1 ? 0 : -1);
        if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0) return fail('接口流工具序号异常');
        events.push({ kind: 'tool-arg-delta', index, id: stringField(tc.id), name: stringField(tc.function?.name), args: stringField(tc.function?.arguments) });
      }
    }
  }
  return { events, finishReason };
}

/** Terminal policy is independent of framing; usage packets may follow finish. */
export function checkChatCompletion(reason: string, done: boolean, hasTools: boolean): void {
  if (reason && !['stop', 'length', 'tool_calls'].includes(reason)) fail('接口流返回未知结束状态');
  if (reason === 'length') fail('输出达到长度上限');
  if (!done && !reason) fail('连接已结束，但未收到结束帧');
  if (hasTools && reason !== 'tool_calls' && reason !== 'stop') fail('工具调用缺少明确结束状态');
  if (!hasTools && reason === 'tool_calls') fail('接口流结束状态与工具调用不符');
}
