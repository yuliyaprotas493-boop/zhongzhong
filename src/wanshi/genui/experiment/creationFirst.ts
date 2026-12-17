// [实验] 第二阶段最小架构实验：绽 README §1 的创角前置分支，只存在于实验目录。
// 按她的源码原样接入：在 requestContext 所有实验分支之前，phase 为 character 时
// 直接返回 creationRequired(...) 的 required，不走 E13 早返、不走完整合同组装。
// 本文件不改生产 requestContext；它只证明“这个插入点在现有结构里是否成立”。
import { ABLATION_DEFAULT } from '../../core/ablationConfig';
import { requestContext } from '../../core/prompt';
import { CREATION_RULES } from '../../text/creationRules';
import { getGenre } from '../../text/genres';
import { getIdentityPool } from '../../text/identityPools';
import { creationRequired } from './creationCore';

export function requestContextWithCreationFirst(
  ...args: Parameters<typeof requestContext>
): ReturnType<typeof requestContext> {
  const [st, , , , , , , , , , , ablation] = args;
  if (st.phase === 'character') {
    const genre = getGenre(st.genre);
    const identity = getIdentityPool(st.genre);
    const required = creationRequired({
      fields: genre.fields,
      genreRules: genre.rules,
      protocol: CREATION_RULES,
      identityField: identity?.field,
      identityDraw: st.identityDraw,
      openingDraws: st.openingDraws,
    });
    return {
      priorityCount: 0,
      styleDebug: { sampleIds: [], chars: 0 },
      ablation: ablation ?? ABLATION_DEFAULT,
      txSignalHit: false,
      riskSignalHit: false,
      airpSignalHit: false,
      strategySignalHit: false,
      required,
      tiers: [],
    };
  }
  return requestContext(...args);
}

/** 实验用组装：把 required 各段按生产组装顺序拼成一条 system 文本（仅用于断言对照）。 */
export function assembleSystemText(required: Readonly<Record<string, string>>): string {
  return Object.values(required).filter(Boolean).join('\n\n');
}
