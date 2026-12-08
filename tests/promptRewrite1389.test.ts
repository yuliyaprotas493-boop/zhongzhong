// v1.3.125：绽亲手把合同压成核心短版（2026-12-06）。
// v1.3.89 输入不符条款与 v1.3.111 性别身份冲突默认值逐句写法已改成短版措辞，意思还在。
// 只测提示词文本本身在不在、对不对，不测模型会不会照做。
import { expect, test} from 'bun:test';
import { CORE_RULES} from '../src/wanshi/text/coreRules';
import { STORY_BOOK} from '../src/wanshi/text/storyBook';
import { STORY_PLOT} from '../src/wanshi/text/plotBook';
import { DIRECTOR_MANUAL} from '../src/wanshi/text/directorManual';

const chapter = (name: keyof typeof STORY_BOOK) => STORY_BOOK[name]?? '';
const plot = (name: keyof typeof STORY_PLOT) => STORY_PLOT[name]?? '';

// 输入不符条款在：四处文件都有，一句话带过，不许反复权衡（短版措辞）
test('v1.3.125 短版：输入不符条款在（一句话带过，不许反复权衡）', () => {
// 合同（玩家决定权）：输入与场景不符，一句话说明缺少条件或眼前阻碍，随即回到当前场景。
expect(CORE_RULES).toContain('输入与场景不符：一句话说明缺少条件或眼前阻碍，随即回到当前场景；不硬执行、不展开权衡、不产生新局面、钩子或结算');
// 故事书（授权与暂停）：当场缺功法/钱/地点/时间，或官差、期限等局面阻拦。
expect(chapter('授权与暂停')).toContain('当场缺功法/钱/地点/时间，或官差、期限等局面阻拦：一句话说缺项/阻碍，回到正在发生的场景；不反复权衡、不替玩家决定、不硬执行');
// 情节书（自动办理边界）：输入不符及性别/身份或自选冲突按①②③对应条款办理，本册不重复格式细则。
expect(plot('自动办理边界')).toContain('输入不符' + '【输入不符时 · 一句话带过】' + '及性别/身份或自选冲突按①②③对应条款办理；本册不重复其格式细则');
// 手册（授权与行动）：R13 手册不再重复输入不符细则，只剩指回 CORE_RULES 的一句话。
expect(DIRECTOR_MANUAL).toContain('玩家自主权、沉默不授权、限知及输入不符处理依 CORE_RULES；明确授权范围内继续执行，新增义务、风险或重大决定须暂停受影响部分。');
// 旧逐句写法已不在。
for (const text of [CORE_RULES, chapter('授权与暂停'), plot('自动办理边界'), DIRECTOR_MANUAL]) {
expect(text).not.toContain('输入不符 · 一句话带过');
expect(text).not.toContain('玩家输入与当前场景对不上时，一句话写明为什么不行，回到当前场景继续写');
expect(text).not.toContain('不许在思考里反复权衡、不许替玩家决定、不许把不符的输入硬执行');
}
});

// v1.3.111：性别身份冲突给默认值——短版措辞，不许逐一掂量
test('v1.3.125 短版：性别身份冲突给默认值，不许逐一掂量', () => {
expect(CORE_RULES).toContain('性别与身份冲突以性别为准，将身份改为最近的同性可用项并简述；玩家自选互相冲突时，直接定最接近的可用版本并继续');
expect(chapter('授权与暂停')).toContain('性别与身份冲突，以性别为准，就近改同性可用身份，说明改了什么，不编来路/误录/顶替。数项自选互冲，直接定最接近可用版本并说明，继续正文');
expect(DIRECTOR_MANUAL).toContain('玩家自主权、沉默不授权、限知及输入不符处理依 CORE_RULES；明确授权范围内继续执行，新增义务、风险或重大决定须暂停受影响部分。');
expect(plot('自动办理边界')).toContain('性别/身份或自选冲突按①②③对应条款办理');
for (const text of [CORE_RULES, chapter('授权与暂停'), plot('自动办理边界'), DIRECTOR_MANUAL]) {
expect(text).not.toContain('性别与身份冲突时，以性别为准，身份就近改成同性可用的那一个，一句话写明改了什么，不编来路、不编误录、不编顶替');
expect(text).not.toContain('玩家几项自选互相冲突时，不许逐一掂量哪个改法好：一句话定下最接近的可用版本，改完直接写正文，不许再绕回来想');
}
});

// 不符的输入不产生新局面，不触发新钩子，不进结算（短版措辞）
test('v1.3.125 短版：不符的输入不产生新局面、不触发新钩子、不进结算', () => {
expect(CORE_RULES).toContain('不产生新局面、钩子或结算');
expect(chapter('授权与暂停')).toContain('此类输入不生新局面、钩子或结算');
expect(DIRECTOR_MANUAL).toContain('玩家自主权、沉默不授权、限知及输入不符处理依 CORE_RULES；明确授权范围内继续执行，新增义务、风险或重大决定须暂停受影响部分。');
expect(CORE_RULES).not.toContain('不符的输入不产生新局面，不触发新钩子，不进结算');
// 故事书那句还在：五步回锚只在心里做，此条只处理输入不符。
expect(chapter('授权与暂停')).toContain('五步回锚只在心里做，此条只处理输入不符');
expect(plot('自动办理边界')).not.toContain('思考块仍是五行锁死');
});

// 旧句已不在：无条件的“明确行动即执行”全清，只剩“当场可执行”的限定句
test('旧句已不在：无条件“明确行动即执行”全清', () => {
for (const text of [CORE_RULES, chapter('授权与暂停'), chapter('每轮流程'), plot('自动办理边界'), DIRECTOR_MANUAL]) {
expect(text).not.toContain('明确行动即执行');
}
expect(CORE_RULES).toContain('明确授权范围内的行动、必要的日常对白、客观感官、非自主反应');
expect(chapter('授权与暂停')).toContain('明确且当场可做的行动可执行');
expect(DIRECTOR_MANUAL).toContain('明确授权范围内继续执行，新增义务、风险或重大决定须暂停受影响部分。');
});

// 指针在：每轮流程指向授权与暂停，情节书指回①②③
test('v1.3.125 短版：指针在（每轮流程指向授权与暂停，情节书指回①②③）', () => {
expect(chapter('授权与暂停')).toContain('【输入不符·一句话带过】当场缺功法/钱/地点/时间，或官差、期限等局面阻拦：一句话说缺项/阻碍，回到正在发生的场景；不反复权衡、不替玩家决定、不硬执行。性别与身份冲突，以性别为准，就近改同性可用身份，说明改了什么，不编来路/误录/顶替。数项自选互冲，直接定最接近可用版本并说明，继续正文。此类输入不生新局面、钩子或结算。五步回锚只在心里做，此条只处理输入不符。');
expect(plot('自动办理边界')).toContain('按①②③对应条款办理');
expect(CORE_RULES).not.toContain('输入与当前场景对不上时，按处理（见玩家边界）');
expect(chapter('每轮流程')).not.toContain('输入与当前场景对不上时，按处理（见授权与暂停）');
expect(DIRECTOR_MANUAL).not.toContain('输入与当前场景对不上时，按处理（见玩家与世界）');
});
