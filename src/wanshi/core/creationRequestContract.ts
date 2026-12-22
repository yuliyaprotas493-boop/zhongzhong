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
    genui: `# 创角自由流式交互组件（落笔定命）
直接用以下围栏包裹一个精美的自包含 HTML/CSS/JS 创角表单（无需 <html> 外壳，边生成边流式渲染）：
<<<widget title="人物志 · 创角">>>
...你的 HTML / CSS / JS 表单 ...
<<<end>>>
- 提交按钮文案可含「落笔定命」，点击时把玩家填写的全部信息拼成一句自然中文，调用 \`window.zzSend("...")\` 提交。
- 当前题材参考字段：${creationKeys(genre.id).join('、')}（可自由增减与排版）。${drawn ? `「${drawn.field}」已由程序抽定，仅供展示不需重选。` : ''}
- 审美要求（Lovable × ChatGPT 安静克制质感）：用 \`var(--ink)\` 表达主操作与选中态，禁止蓝色、渐变、光晕、框套框与超长竖表单；按钮 10px 圆角，用 \`.zz-grid\` 横向 2 列紧凑排版、\`.zz-segment\` 分段切换与主按钮 \`.zz-btn-primary\`，直接复用宿主已精调的原生控件。`,
  };
}

/** 检查最终序列化后的 system 消息。独立重建必要契约，不依赖被预算器或重试器修改的对象。 */
export function assertCreationPayload(body: string, required: Readonly<Record<string, string>>): void {
  const parsed = JSON.parse(body) as { messages?: { role?: string; content?: unknown }[] };
  const system = parsed?.messages?.[0];
  if (system?.role !== 'system' || typeof system.content !== 'string' || !system.content.trim()) {
    throw new Error('创角请求缺少 system 消息');
  }
  const content = system.content;
  if (required.contract && !content.includes(required.contract)) {
    throw new Error('创角请求丢失必需段：contract');
  }
  if (!content.includes(CREATION_INTENT) && !content.includes('<<<widget')) {
    throw new Error('创角请求缺少宿主提交意图或自由组件协议');
  }
}
