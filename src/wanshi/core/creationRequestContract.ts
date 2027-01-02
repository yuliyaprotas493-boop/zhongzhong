import { mortalCreationCard } from '../genui/mortalCreation';
import { creation as mortalCreation } from '../text/worlds/mortal';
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
  if (genre.id === 'xianxia') {
    return {
      contract: '创角仅使用宿主 wanshi-ui 卡片。讨论时按玩家的问题回答。需要创角时直接交付下面这张卡，不写前言、教程、提示词或后续菜单。',
      genreRules: genre.rules,
      adaptation: st.chronicle?.['适配表'] ?? '',
      creation: mortalCreation,
      genui: ['下方为唯一待交付的卡片，原样保留空值、绑定和提交动作。', '```wanshi-ui',
        JSON.stringify(mortalCreationCard()), '```'].join('\n'),
    };
  }
  const drawn = getIdentityPool(genre.id);
  return {
    contract: CREATION_PHASE_CONTRACT,
    genreRules: genre.rules,
    adaptation: st.chronicle?.['适配表'] ? '# 第一部分：题材适配表（既定世界事实与参考节奏，不覆盖本轮授权或实际交付）\n' + st.chronicle['适配表'] : '',
    creation: CREATION_RULES,
    // Only this envelope has a persisted, host-authorized character submit path.
    // A free HTML widget can send dialogue, not certify a character snapshot.
    genui: `${egiProtocolFor('character')}
当前题材既有字段参考：${creationKeys(genre.id).join('、')}。不是必填清单；只有问到同一件事时才沿用该键。${drawn ? `「${drawn.field}」是程序抽定的身份，不建控件或状态键。` : ''}
从第一场戏往回想：哪些只有当事人知道的事，会改变眼前的人怎样待我、我能怎样应对？按此自拟问题和选项。保留玩家已经说过的事实，不反复询问。可见选项与提交值含义一致，不用代号。字段各有独立绑定，长答案可换行，窄屏仍能看清并操作；提交按钮单独一行，不附条件。用一个以三反引号加 wanshi-ui 起始、三反引号结束的代码围栏，里面只写 JSON，不写 HTML、脚本或外部操作。确认后由宿主带着玩家的答案直接进入第一场戏。`,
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
  if (!content.includes(CREATION_INTENT) || !content.includes('wanshi-ui') ||
      (required.genui && !content.includes(required.genui))) {
    throw new Error('创角请求缺少宿主提交协议，未发送。');
  }
}
