/**
 * 标签规范化 - 长标签在标点处截断，保留完整信息
 * 防止长选项标签在窄屏撑破按钮
 */

export interface NormalizedLabel {
  buttonLabel: string; // 按钮上的短标签（动作部分）
  description?: string; // 按钮外的说明文字（条件/后果部分）
}

const MAX_BUTTON_LABEL_LENGTH = 20; // 按钮标签最大长度
const MIN_SPLIT_LENGTH = 10; // 太短不截断

/**
 * 规范化选项标签
 * 优先在标点处截断；无标点且过长时硬截断；短标签原样保留
 */
export function normalizeChoiceLabel(rawLabel: string): NormalizedLabel {
  const raw = rawLabel.trim();

  // 很短，直接返回
  if (raw.length <= MIN_SPLIT_LENGTH) {
    return { buttonLabel: raw };
  }

  // 在第一个分句标点处拆：动作是第一分句，条件/后果是其余。
  // 总长不超限时只拆括号/冒号式条件（普通逗号句保留完整按钮文案）。
  const punctuation = ['，', '。', '；', '、', '：', '（', '—', ',', '.', ';', ':', '('];
  const conditionMarks = ['：', '（', ':', '('];
  for (let i = 4; i <= Math.min(MAX_BUTTON_LABEL_LENGTH, raw.length - 1); i++) {
    if (!punctuation.includes(raw[i])) continue;
    if (raw.length <= MAX_BUTTON_LABEL_LENGTH && !conditionMarks.includes(raw[i])) continue;
    let description = raw.substring(i + 1).trim();
    if (raw[i] === '（' || raw[i] === '(') description = description.replace(/[）)]$/, '').trim();
    if (description) return { buttonLabel: raw.substring(0, i), description };
  }

  // 无标点且不超长，返回完整
  if (raw.length <= MAX_BUTTON_LABEL_LENGTH) {
    return { buttonLabel: raw };
  }

  // 无标点且超长，硬截断
  return {
    buttonLabel: raw.substring(0, MAX_BUTTON_LABEL_LENGTH),
    description: raw.substring(MAX_BUTTON_LABEL_LENGTH).trim(),
  };
}
