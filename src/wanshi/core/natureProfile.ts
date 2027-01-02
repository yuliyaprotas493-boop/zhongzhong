import { z } from 'zod';
import { askHelper, providers } from './seedServices';

/** 外在性格最多可选个数（与《鬼谷八荒》双层性格结构对齐） */
export const OUTER_NATURE_MAX = 2;

export const INNER_NATURE_MEANINGS: Readonly<Record<string, string>> = Object.freeze({
  无私: '宁可自己吃亏，也先护众人与道义',
  正直: '重规矩与是非，不屑阴私算计',
  仁善: '心软惜命，待人留三分善意与退路',
  中庸: '不站死队，顺势权衡，谁也不轻易得罪死',
  狂邪: '目无清规，我行我素，敢迎着规矩掀桌子',
  利己: '先算得失再谈交情，绝不做亏本买卖',
  邪恶: '毫无顾忌，弱肉强食，挡路者皆可除',
});

export const OUTER_NATURE_MEANINGS: Readonly<Record<string, string>> = Object.freeze({
  义气: '认定了同道就肯两肋插刀',
  护短: '自己人哪怕有错也先偏着，外人动一下就翻脸',
  孤僻: '厌烦寒暄结党，信不过外人，凡事独来独往',
  天伦: '极重血脉亲长，骨肉安危压过虚名',
  爱家: '只想护住一处安身小窝与身边人',
  名声: '极在意体面、声望与旁人眼光',
  权力: '盯紧话语权与位置，不甘久居人下',
  睚眦: '有仇必记，吃了半点暗亏早晚连本讨回',
  任我: '随心而动，讨厌被谁拿规矩和恩情绑住',
  情种: '重情执着，易为一人一时乱了章法',
  传承: '看重衣钵法脉与后来者',
  忠贞: '认准一个人便从一而终，绝不朝三暮四',
});

function splitOuter(raw: string | string[] | undefined): string[] {
  if (Array.isArray(raw)) return raw.map(v => v.trim()).filter(Boolean).slice(0, OUTER_NATURE_MAX);
  if (typeof raw !== 'string') return [];
  return raw.split(/[、，,\s/]+/).map(v => v.trim()).filter(Boolean).slice(0, OUTER_NATURE_MAX);
}

/** 根据玩家所选（含自定义词）即时生成一句「你大概是这样的人」预览文案 */
export function synthesizeNaturePreview(innerRaw: unknown, outerRaw: unknown): string {
  const inner = typeof innerRaw === 'string' ? innerRaw.trim() : '';
  const outer = splitOuter(typeof outerRaw === 'string' || Array.isArray(outerRaw) ? outerRaw : undefined);
  if (!inner && !outer.length) return '';

  const parts: string[] = [];
  if (inner) parts.push(INNER_NATURE_MEANINGS[inner] ?? `底色偏向「${inner}」`);
  for (const tag of outer) {
    parts.push(OUTER_NATURE_MEANINGS[tag] ?? `处事最重「${tag}」`);
  }
  return `你大概是这样的人：${parts.join('；')}。`;
}

const auditSchema = z.object({
  drift: z.boolean(),
  nudge: z.string().trim().max(80).default(''),
  reputation: z.string().trim().max(40).default(''),
});

export type NatureAuditResult = z.infer<typeof auditSchema>;

const NATURE_AUDIT_SYSTEM = `你是互动小说的后台一致性巡检员。只输出合法 JSON，不输出解释、代码块或思考过程。
格式：{"drift":boolean,"nudge":"...","reputation":"..."}
任务：对照主角已定性格与这一幕正文（含主角念头、对白、行为与选项），极短地判断两件事：
1. drift/nudge：这一幕有没有明显跑偏（例如定了狂邪/睚眦/利己却写得温吞客气、只会拱手忍让，或没写清主角当下有什么底牌/短板）？有就设 drift=true，用 1 句不超过 45 字的直白指令写进 nudge，告诉下一幕怎么拉回；没偏就 drift=false、nudge=""。
2. reputation：这一幕主角的实际所作所为有没有在江湖/周围人里形成新的风评或正邪反差（例如“嘴上正直却暗算劫货”“当众护短震住众人”）？有就用 1 句不超过 24 字写进 reputation；没有真实新变化就填 ""。`;

/** 后台静默调用辅助模型做性格一致性巡检 + 动态风评更新；失败静默忽略，绝不阻塞主流程 */
export async function runHelperNatureAudit(input: {
  inner: string;
  outer: string;
  voice: string;
  priorReputation: string;
  playerAction: string;
  prose: string;
  signal: AbortSignal;
}): Promise<NatureAuditResult | null> {
  if (!input.inner && !input.outer && !input.voice) return null;
  if (!input.prose.trim() || input.prose.trim().length < 60) return null;
  const svc = providers();
  if (!svc?.helper) return null;
  try {
    const raw = await askHelper(
      svc.helper,
      NATURE_AUDIT_SYSTEM,
      {
        内在性格: input.inner,
        外在性格: input.outer,
        声口: input.voice,
        原有风评: input.priorReputation,
        玩家行动: input.playerAction.slice(0, 200),
        本幕正文节选: input.prose.slice(0, 2400),
      },
      input.signal,
      { maxTokens: 260, maxChars: 600 },
    );
    const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    const parsed = auditSchema.safeParse(JSON.parse(cleaned));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
