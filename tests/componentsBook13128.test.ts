import { describe, expect, test } from 'bun:test';
import { COMPONENTS_BOOK } from '../src/wanshi/text/componentsBook';
import { APP_VERSION } from '../src/wanshi/text/versionNotes';

describe('v1.3.128 组件书第五份写回', () => {
  test('版本号是 1.3.128', () => {
    expect(APP_VERSION).toBe('1.3.132');
  });
  test('四键都在', () => {
    expect(Object.keys(COMPONENTS_BOOK)).toEqual(['导演合同参考手册', '图鉴注册', '输出协议', '界面适配']);
  });
  test('手册是绽第五份新写的文本', () => {
    expect(COMPONENTS_BOOK['导演合同参考手册']).toContain('本手册补充导演职责和专题规则');
    expect(COMPONENTS_BOOK['导演合同参考手册']).toContain('场景中已由言行或行动后果呈现的关系变化，不追加同义结论');
    expect(COMPONENTS_BOOK['导演合同参考手册']).toContain('叙述者有文学表达权');
  });
  test('输出协议文学叙事部分已统一', () => {
    expect(COMPONENTS_BOOK['输出协议']).toContain('仅按实际影响结算，不为凑结算而编造得失');
    expect(COMPONENTS_BOOK['输出协议']).toContain('不得视为同意、替玩家作答或代选重大行动');
    expect(COMPONENTS_BOOK['输出协议']).toContain('不按设施、流程和后台账目逐项记录');
  });
  test('图鉴注册与界面适配在', () => {
    expect(COMPONENTS_BOOK['图鉴注册']).toContain('仅注册重要且会再登场的对象');
    expect(COMPONENTS_BOOK['界面适配']).toContain('本界面无独立档案工具与资料文件');
  });
});
