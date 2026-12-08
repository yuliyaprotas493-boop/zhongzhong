// 技能隐式触发 + 去重（v1.3.94，第 12 项）：按 Codex skills/selection.rs +
// invocation.rs 的机制搬。
//
// Codex 那边：selection.rs 先认结构化 Skill 输入，再扫文本里的 $技能名，
// 平名只在无歧义时认，seen_names/seen_paths 去重；invocation.rs 按命令
// 隐式触发技能——命令里跑了某技能的脚本、或读了某技能的文档，就算该技能
// 被隐式调用；同一技能每会话只隐式触发记一次。
//
// 这里没有文件系统、没有 shell 命令，命令就是玩家本轮的输入（自由输入 +
// 选中的选项），场景就是本轮的输入 + 上轮正文：
// - 触发：场景文本里出现某技能的名、或它的任一场景词，该技能就被选中
// （selection.rs「结构化先认、再扫文本提及」的游戏版；这里没有结构化
// 输入，所以一遍按 SKILLS 的发现顺序扫，名与场景词同轮）；
// - 提醒：触发只做「提醒模型有这个技能可用」——一句话提示进请求，
// 正文不进提示词（仍走 read_skill 按需读）；用不用由模型决定，
// 不替模型决定；
// - 去重：同一技能每会话只隐式触发记一次（invocation.rs 的口径）；
// 去重记在内存里（跟引擎走 = 按会话记），键里带存档槽，不跨存档、不进存档。
// - 交付确认：提示只有真正进了本次请求才算触发（与预算提醒同一口径），
// 没进去下轮再给，进去了才记去重——调用方先 detect、再 markTriggered。
//
// 纯逻辑，不碰浏览器 API。

import { SKILLS, type SkillDefinition} from './skills';

/** 隐式触发看的场景：本轮玩家输入 + 选中的选项标题 + 上轮正文。 */
export interface SkillTriggerScene {
playerText: string;
choiceTitles?: readonly string[];
priorProse?: string;
}

/** 场景词匹配：技能名出现，或任一场景词出现。 */
function matchesScene(skill: SkillDefinition, sceneText: string): boolean {
if (!sceneText) return false;
if (sceneText.includes(skill.name)) return true;
return skill.triggers.some(trigger => trigger!== '' && sceneText.includes(trigger));
}

export class ImplicitSkillTrigger {
/** 已隐式触发的技能，键 = 存档槽:: 技能名（按会话记，不跨存档）。 */
private triggered = new Set<string>();

private key(name: string, slotId: string): string {
return slotId + '::' + name;
}

/** 该技能在本存档槽、本会话里是否已隐式触发过。 */
hasTriggered(name: string, slotId: string): boolean {
return this.triggered.has(this.key(name, slotId));
}

/** 本存档槽、本会话里已隐式触发过的技能名（按触发顺序）。 */
triggeredNames(slotId: string): string[] {
const prefix = slotId + '::';
const names: string[] = [];
for (const key of this.triggered) {
if (key.startsWith(prefix)) names.push(key.slice(prefix.length));
}
return names;
}

/**
* 按场景挑出该触发的技能：SKILLS 的发现顺序，未触发过的才返回。
* 只挑、不记——调用方确认提示进了请求后，再调 markTriggered 记去重。
*/
detectImplicitSkills(scene: SkillTriggerScene, slotId: string): SkillDefinition[] {
const sceneText = [scene.playerText,...(scene.choiceTitles?? []), scene.priorProse?? ''].join('\n');
const selected: SkillDefinition[] = [];
for (const skill of SKILLS) {
if (this.hasTriggered(skill.name, slotId)) continue;
if (matchesScene(skill, sceneText)) selected.push(skill);
}
return selected;
}

/** 记去重：这些技能在本存档槽、本会话里已隐式触发过，下轮不再提醒。 */
markTriggered(names: readonly string[], slotId: string): void {
for (const name of names) this.triggered.add(this.key(name, slotId));
}
}

/**
* 隐式触发的提示（一句话，只含技能名，不含正文）：
* 提醒模型有这个技能可用，用不用由它决定。
*/
export function renderSkillHint(skills: readonly SkillDefinition[]): string {
if (skills.length === 0) return '';
const names = skills.map(skill => '「' + skill.name + '」').join('');
return '本轮场景适合' + names + '：需要时用 read_skill 按名读正文，照着写；用不用由你决定。';
}
