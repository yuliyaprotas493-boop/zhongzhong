import { ChatFrameCursor, decodeChatPacket, TerminalChatError } from './chatWire'

// The settings probe asks for one token. A length stop (even with only
// reasoning tokens) is legitimate. A 200 login page or an error envelope is not.
// Return controlled diagnostics, never a proxy response that may echo a key.
export async function chatProbeIssue(response: Response): Promise<string> {
  const reader = response.body?.getReader()
  let complete = false
  try {
    if (!response.ok) return `HTTP ${response.status}`
    if (!reader) return '接口没有返回内容。'
    const cursor = new ChatFrameCursor(response.headers.get('content-type') || 'application/json')
    let finished = false
    for (;;) {
      const { done, value } = await reader.read()
      complete = done
      for (const frame of cursor.push(value, done)) {
        if (!frame.packet) continue
        const { finishReason } = decodeChatPacket(frame.packet)
        if (finishReason === 'stop' || finishReason === 'length') finished = true
      }
      if (done) return finished ? '' : '未收到完整的模型回复，请检查接口地址与协议。'
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') throw err
    return err instanceof TerminalChatError
      ? err.message.replace('，本轮未保存。', '。')
      : '无法识别模型回复，请检查接口地址与协议。'
  } finally {
    if (reader && !complete) await reader.cancel().catch(() => {})
    reader?.releaseLock()
  }
}
