// v1.3.94 第 12 项：技能隐式触发 + 去重（Codex skills selection.rs / invocation.rs 的移植）。
// 验收：场景到了自动触发（打斗/对话/悬念各走各的技能）、同一技能每会话只记一次、
// 不同场景分别触发、不同存档槽可再触发、技能名直接提及也触发、
// 提示只含名不含正文（用不用由模型决定）。
import { expect, test } from 'bun:test';
import { ImplicitSkillTrigger, renderSkillHint } from '../src/wanshi/core/kernel/skillTrigger';

test('打斗场景自动触发写打斗', () => {
  const trigger = new ImplicitSkillTrigger();
  const found = trigger.detectImplicitSkills({ playerText: '冲上去跟他打斗，抢门口的位置' }, 'default');
  expect(found.map(skill => skill.name)).toEqual(['写打斗']);
});

test('对话场景自动触发写对话', () => {
  const trigger = new ImplicitSkillTrigger();
  const found = trigger.detectImplicitSkills({ playerText: '先跟掌柜谈判，套他的话' }, 'default');
  expect(found.map(skill => skill.name)).toEqual(['写对话']);
});

test('悬念场景从上轮正文里触发写悬念', () => {
  const trigger = new ImplicitSkillTrigger();
  const found = trigger.detectImplicitSkills({
    playerText: '推门进去看看',
    priorProse: '门后藏着一个秘密，钩子已经立起来了。',
  }, 'default');
  expect(found.map(skill => skill.name)).toEqual(['写悬念']);
});

test('同一技能每会话只记一次：记过去重后，同场景不再触发', () => {
  const trigger = new ImplicitSkillTrigger();
  const scene = { playerText: '拔剑交手' };
  expect(trigger.detectImplicitSkills(scene, 'default').map(skill => skill.name)).toEqual(['写打斗']);
  trigger.markTriggered(['写打斗'], 'default');
  expect(trigger.hasTriggered('写打斗', 'default')).toBe(true);
  expect(trigger.detectImplicitSkills(scene, 'default')).toEqual([]);
  expect(trigger.triggeredNames('default')).toEqual(['写打斗']);
});

test('不同场景分别触发：打斗记过之后，对话场景还能触发写对话', () => {
  const trigger = new ImplicitSkillTrigger();
  trigger.markTriggered(['写打斗'], 'default');
  const found = trigger.detectImplicitSkills({ playerText: '坐下来跟他谈判' }, 'default');
  expect(found.map(skill => skill.name)).toEqual(['写对话']);
});

test('不跨存档：同一技能在另一个存档槽里能再触发', () => {
  const trigger = new ImplicitSkillTrigger();
  trigger.markTriggered(['写打斗'], 'slot-a');
  expect(trigger.detectImplicitSkills({ playerText: '拔剑交手' }, 'slot-b').map(skill => skill.name)).toEqual(['写打斗']);
  expect(trigger.detectImplicitSkills({ playerText: '拔剑交手' }, 'slot-a')).toEqual([]);
});

test('技能名直接提及也触发（selection.rs 扫文本提及的口径）', () => {
  const trigger = new ImplicitSkillTrigger();
  const found = trigger.detectImplicitSkills({ playerText: '这段用写打斗的写法' }, 'default');
  expect(found.map(skill => skill.name)).toEqual(['写打斗']);
});

test('多技能同轮：按 SKILLS 的发现顺序返回，不乱序', () => {
  const trigger = new ImplicitSkillTrigger();
  const found = trigger.detectImplicitSkills({ playerText: '一边谈判一边准备动手，门后还有个秘密' }, 'default');
  expect(found.map(skill => skill.name)).toEqual(['写打斗', '写对话', '写悬念']);
});

test('无场景不触发', () => {
  const trigger = new ImplicitSkillTrigger();
  expect(trigger.detectImplicitSkills({ playerText: '今天天气不错，先歇一歇' }, 'default')).toEqual([]);
  expect(trigger.detectImplicitSkills({ playerText: '' }, 'default')).toEqual([]);
});

test('提示只含技能名、不含正文：提醒有技能可用，不替模型决定用不用', () => {
  const trigger = new ImplicitSkillTrigger();
  const found = trigger.detectImplicitSkills({ playerText: '拔剑交手' }, 'default');
  const hint = renderSkillHint(found);
  expect(hint).toContain('写打斗');
  expect(hint).toContain('read_skill');
  expect(hint).not.toContain('先在心里理清位置');
  expect(hint).not.toContain('发力点');
  expect(renderSkillHint([])).toBe('');
});
