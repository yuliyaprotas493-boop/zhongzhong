import type { GameState } from '../types';
import { getGenre } from '../text/genres';
import { egiProtocolFor } from '../text/egiProtocol';
import { CREATION_RULES } from '../text/creationRules';
import { CREATION_PHASE_CONTRACT } from '../text/creationRequest';
import { getIdentityPool } from '../text/identityPools';
import { CREATION_INTENT, creationKeys } from '../genui/creationContract';

/** 创角是业务阶段，不是 E13 等人生创作预设。保持同一份配置，仅选择正确的请求契约。 */
export function creationRequestContract(st: Pick<GameState, 'genre' | 'identityDraw'> & Partial<Pick<GameState, 'openingDraws' | 'chronicle'>>): Record<string, string> {
  const genre = getGenre(st.genre);
  const drawn = getIdentityPool(genre.id);
  return {
    contract: CREATION_PHASE_CONTRACT,
    genreRules: genre.rules,
    adaptation: st.chronicle?.['适配表'] ? '# 第一部分：题材适配表（既定世界事实与参考节奏，不覆盖本轮授权或实际交付）\n' + st.chronicle['适配表'] : '',
    creation: CREATION_RULES,
    genui: egiProtocolFor('character') + '\n当前题材既有字段参考：' + creationKeys(genre.id).join('、') + '。不是必填清单，也不是自拟字段的白名单；可自拟合法字段键，实际绑定、题材分类和提交均须通过宿主校验。自行选择问题、文案与编排。' + (drawn ? `「${drawn.field}」由程序抽定，不是创角输入字段；不要为其生成控件或改写它。可以据已知身份询问其他经历、偏好。` : ''),
  };
}

/** 检查最终序列化后的 system 消息。独立重建必要契约，不依赖被预算器或重试器修改的对象。 */
export function assertCreationPayload(body: string, required: Readonly<Record<string, string>>): void {
  const parsed = JSON.parse(body) as { messages?: { role?: string; content?: unknown }[] };
  const system = parsed?.messages?.[0];
  if (system?.role !== 'system' || typeof system.content !== 'string') throw new Error('创角请求缺少 system 消息');
  const content = system.content;
  // 只强制 must 段：genreRules/adaptation 在预算降级时可截断/未列（已明说），
  // 不能因降级把创角整轮打死（ARCH-PHASE-001：必需能力在，次要段让位）。
  for (const key of ['contract', 'creation', 'genui']) {
    const text = required[key];
    if (text && !content.includes(text)) throw new Error(`创角请求丢失必需段：${key}`);
  }
  if (!content.includes(CREATION_INTENT)) throw new Error('创角请求缺少宿主提交意图');
}
