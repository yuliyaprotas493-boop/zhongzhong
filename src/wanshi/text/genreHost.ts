import { getGenre, type GenreId } from './genres';

export function creationRequest(genre?: GenreId) {
  const fields = getGenre(genre).fields.join('、');
  return `我想开始一段新的人生。请按创角一轮定案：先用两三行正文介绍世界，然后在同一轮一次性给出全部创角交互块（${fields}），轮末用 [定] 让我一次填完统一提交。`;
}

// 通用导演合同 v2.0（2026-12-02）：genreHost 薄版主持与 PROTOCOL 已删——31 题材共用
// corePrompt/coreRules，[货币]/[账] 格式见合同里的输出协议速查；本文件只留创角请求与世界逻辑书（v1.3.116：预设开关已拆，穿越/重生/系统改成平铺题材，presetBlock 与 presetLines 已删）。

export function genreWorldLogic(id: GenreId): Record<string, string> {
  const genre = getGenre(id);
  return {
    '本局世界规则': genre.rules,
    '人物与消息': '分别维护当事人、目击者、传话人与旁观者的所知，用具体消息来源解释知情与误解。',
    '时间、代价与退路': '比较伤势、准备、技艺或权限、同伴、地点、时间与对手目的，并保留未被解决的独立障碍。',
  };
}
