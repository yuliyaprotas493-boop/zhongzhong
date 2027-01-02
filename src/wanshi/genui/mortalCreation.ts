import type { CompositionSpec, CompositionNode } from './schema';
import { CREATION_INTENT, isPlaceholderValue } from './creationContract';
import { XIANXIA_CATEGORIES } from './host/categories';

// Normal starts use the host card. The same choices are valid in recovered GenUI panels.
export const spiritRoots = [
  ...XIANXIA_CATEGORIES.灵根属性.map(value => value + '灵根'),
  '双灵根', '三灵根', '四灵根', '五灵根',
  ...XIANXIA_CATEGORIES.灵根变异.map(value => '变异' + value + '灵根'),
];
export const innerNatures = ['无私','正直','仁善','中庸','狂邪','利己','邪恶'];
export const outerNatures = ['义气','护短','孤僻','天伦','爱家','名声','权力','睚眦','任我','情种','传承','忠贞'];
export function openingIdentity(draft: Record<string,string>, profile: Record<string,string>, mortal: boolean) {
  const basic = { 姓名: draft.姓名 ?? profile.姓名, 性别: draft.性别 ?? profile.性别 };
  return mortal ? { ...basic, 年龄: draft.年龄 ?? '', 灵根: draft.灵根 ?? '', 出身: draft.出身 ?? '', 内在性格: draft.内在性格 ?? '', 外在性格: draft.外在性格 ?? '' } : basic;
}

// The saved profile is rolled once, including for quick start. Retries never reroll it.
export function mortalAnswers(draft: Record<string,string>, profile: Record<string,string>) {
  const clean = (key: string) => {
    const value = draft[key]?.trim() || '';
    return isPlaceholderValue(value) ? '' : value;
  };
  return { 姓名: clean('姓名') || profile.姓名, 性别: clean('性别') || profile.性别,
    年龄: clean('年龄'), 灵根: clean('灵根'), 出身: clean('出身'), 内在性格: clean('内在性格'), 外在性格: clean('外在性格') };
}

export function mortalCreationCard(): CompositionSpec {
  const state = { 姓名: '', 年龄: '', 性别: '', 灵根: '', 出身: '', 内在性格: '', 外在性格: '' };
  const field = (name: keyof typeof state, choices?: string[]): CompositionNode => ({
    type: choices ? 'Select' : 'Input',
    props: { name, label: name, placeholder: '留空随机', ...(choices ? { options: choices.map(value => ({ label: value, value })) } : {}) },
    bind: { value: { state: name } },
  });
  return {
    schema: 'wanshi-composition', version: 1, state,
    root: { type: 'Column', children: [
      { type: 'Caption', props: { text: '留空即随机。出身可以只写一个地方，或一句家世。' } },
      field('姓名'), field('年龄'), field('性别'),
      field('灵根', spiritRoots),
      field('出身'),
      field('内在性格', innerNatures),
      field('外在性格', outerNatures),
      { type: 'Button', props: { label: '入世', action: { type: 'submitIntent', value: CREATION_INTENT } } },
    ] },
  };
}
