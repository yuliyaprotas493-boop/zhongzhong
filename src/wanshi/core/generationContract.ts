// Same mandatory sections at budget and actual serialized dispatch boundary.
export const GENERATION_REQUIRED_KEYS = ['contract', 'contractFinal', 'creation', 'genui', 'ruling', 'authGuard', 'settlement'] as const;
export function assertGenerationPayload(body: string, required: Readonly<Record<string,string>>): void {
  const parsed = JSON.parse(body) as {messages?: {role?: string;content?: unknown}[]};
  const system = parsed.messages?.[0];
  if (system?.role !== 'system' || typeof system.content !== 'string') throw new Error('本轮请求缺少 system 消息，未发送。');
  for (const key of GENERATION_REQUIRED_KEYS) {
    const text = required[key];
    if (text && !system.content.includes(text)) throw new Error(`本轮请求丢失必需段：${key}，未发送。`);
  }
}
