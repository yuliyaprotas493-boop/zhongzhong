/**
* 技能系统（v1.3.71）：按 DSH skill 包的形状搬——名与描述常驻、正文按需加载。
*
* DSH 那边技能是一个目录，每条技能只给名和一句话描述，正文要用了才加载；
* 这里没有文件系统，技能直接注册在表里。技能不常驻提示词、不占每轮字数，
* 模型用 read_skill 按名读正文，读到的正文随工具回执进当轮请求，当轮有效。
*
* 与 storyBook 同口径：只给当前场面可用的判断方法。别把作者
* 理清场面的功课写成玩家要读的清单，也不给反复套用的道具。
*/

/** 提示词里常驻的一行：名 + 一句话描述（DSH SkillSummary 的形状）。 */
export interface SkillSummary {
readonly name: string;
readonly description: string;
}

/** 一条技能：常驻的摘要 + 按需加载的正文 + 隐式触发的场景词。 */
export interface SkillDefinition extends SkillSummary {
readonly body: string;
/**
 * v1.3.94 第 12 项：隐式触发的场景词——场景文本里出现任一词，技能就跳出来提醒。
 * 词取自各技能自己的正文/描述（打斗取「写打斗、追逃、潜入、搜查、多人对峙」、
 * 对话取「谈判、质问、套话、审讯」、悬念取「钩子、反转、伏笔」），不新编；
 * 每个词只属于一个技能，不跨技能共用。
 */
readonly triggers: readonly string[];
}

export const SKILLS: readonly SkillDefinition[] = [
{
name: '写打斗',
description: '写打斗、追逃、多人对峙：讲清行动的限制与后果。',
triggers: ['打斗', '交手', '对峙', '追逃', '追杀', '厮杀', '动手', '潜入', '搜查'],
body: [
'先在心里理清位置、距离、视线和退路。只有改变下一步行动的条件才值得写，别按顺序介绍环境。搜查时直接写从这个角度能发现什么。',
'打斗写发力点、重心和后果。一拳打空，人会前冲半步；下一招必须接得上这次失手。写出选择的代价，比加一串感官描写更有用。',
'追逃和对峙里，人会利用现成的条件，不会等主角想完。回到旧现场，熟悉的布置一句带过；变化要有原因。彻底搜过而没有变化的地方可以直接给结果。',
].join('\n'),
},
{
name: '写对话',
description: '写对话：让不同的人按自己的处境回应。',
triggers: ['对话', '谈判', '质问', '套话', '交涉', '审讯', '商量'],
body: [
'有冲突时潜台词优先。想清对方要什么、知道多少、愿意说到哪里。真正为难人的常是关系，不必人人都在设局。普通问题可以直答。',
'谁会先认错，谁只肯承认一半，谁连这件事的叫法都和别人不同？从取舍、句长、称呼里写出区别，不给人物分配固定小动作。',
'有理由回避时，问了 A 答 B 也能透露他在保护谁。玩家换了问法，回应应该有进展。别把旧话改写一遍当新消息。',
'对话接得上就让人直接说。动作只有改变了话意、局面或听者的判断才写。能听懂的言外之意，不补旁白。留出玩家接话的位置。',
].join('\n'),
},
{
name: '写悬念',
description: '写悬念与钩子：埋下可验证的疑点，兑现先前的承诺。',
triggers: ['悬念', '钩子', '反转', '伏笔', '秘密'],
body: [
'先兑现玩家刚才的查问。悬念来自这次发现对原判断造成的影响，不是把眼前就能看清的东西继续藏起来。',
'反转靠回收。读者回想前文能明白为什么会看错。旧物件再出现，需要改变它的意义、归属或后果，否则省掉重描。',
'伏笔有时效，只埋不收就是欠债。能从已出现的人和事情里找到来路，就别再添一件神秘物品或一串编号。',
'玩家已有选择就停。日常也能平静收尾，不为每一幕制造反转，不替玩家说出谜面。',
].join('\n'),
},
];

/** 常驻提示词的技能名录：只含名与描述，不含正文。 */
export function listSkillSummaries(): SkillSummary[] {
return SKILLS.map(({ name, description}) => ({ name, description}));
}

/** 按名取一条技能；没有返回 undefined（调用方回「技能不存在」）。 */
export function getSkill(name: string): SkillDefinition | undefined {
return SKILLS.find(skill => skill.name === name);
}

/** 可用技能名（「技能不存在」回执里列出）。 */
export function skillNames(): string[] {
return SKILLS.map(skill => skill.name);
}

/** 读技能的工具回执：标题 + 正文 + 当轮有效说明。 */
export function renderSkillBody(skill: SkillDefinition): string {
return `\n${skill.body}\n（本技能当轮有效，写正文时照着用。）`;
}
