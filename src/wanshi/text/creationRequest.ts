import type { GenreId } from './genreMeta';

// The creation phase owns delivery, not the player's artistic choices. Keep
// the initial/recovery request and system contract aligned with the host gate.
export const CREATION_PHASE_CONTRACT = '创角阶段由你决定人物问题、选项内容与视觉编排，不套固定表单。首次进入创角或玩家要求重建界面时，把有效、可填写且可提交的单个 wanshi-ui 信封作为首个交付；开篇氛围可随后附，不先写小说、计划或分析。讨论设定时可先交流，但真正开始人生前必须由玩家确认。不要替玩家预填答案或决定重大事项。';
export function creationRequest(_genre?: GenreId) {
  return '我想从这里开始。请按这个世界为我呈现可以填写、选择并最后确认的人物界面。直接先给可操作界面，具体问题、选项、视觉编排与之后可附的氛围由你决定，不套固定模板；我确认后再开始人生。';
}
