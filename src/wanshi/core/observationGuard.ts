// v1.3.132 P0 自主权（绽定）：玩家沉默、观察、等待不构成对离场、交易、撒谎、承诺及重大行动的新增授权。
// 确定性判定，只看玩家本轮输入原文，不读正文：输入短、含沉默/观察/等待标记、且去掉标记后
// 不含行动动词时才触发；宁可漏判，不误判——任何带行动的输入都不会触发。
// 执行层拦才算拦（项目 AGENTS.md）：触发时提示词里加一段硬边界，不只靠合同里的一句规则。
const SILENCE_MARKERS = /没说话|不说话|沉默|一言不发|只看|看了一眼|望了一眼|观望|等着|等候|站着|坐着|愣住|发呆/;
const ACTION_VERBS = /去|走|跑|进|出|离开|回家|买|卖|给|拿|取|交|付|打|追|问|说|答|喊|叫|求|找|查|做|干|递|接|收|藏|躲|逃|砍|练|修|炼|闭关|突破|告诉|解释|商量|谈判/;

export const OBSERVATION_GUARD_TEXT = '本轮玩家输入只是观察、沉默或等待，未授权任何新行动：不写主角离场、交易、撒谎、承诺或重大行动；只写他看到的、听到的、想到的和当下的反应；可以呈现已有信息与可逆的局部观察，不得因此执行世界行动。';

export function isObservationOnlyInput(input: string): boolean {
  const text = (input ?? '').trim();
  if (!text || text.length > 80 || !SILENCE_MARKERS.test(text)) return false;
  const stripped = text.replace(/没说话|不说话|沉默|一言不发|只看|看了一眼|望了一眼|观望|等着|等候|站着|坐着|愣住|发呆/g, '');
  return !ACTION_VERBS.test(stripped);
}
