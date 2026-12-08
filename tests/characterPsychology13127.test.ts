import { describe, expect, test } from 'bun:test';
import { CORE_RULES } from '../src/wanshi/text/coreRules';
import { DIRECTOR_MANUAL } from '../src/wanshi/text/directorManual';
import { STORY_BOOK } from '../src/wanshi/text/storyBook';
import { STORY_PLOT } from '../src/wanshi/text/plotBook';
import { APP_VERSION } from '../src/wanshi/text/versionNotes';

describe('v1.3.127 人物心理八份全改写（绽亲手重写）', () => {
  test('版本号是 1.3.127', () => {
    expect(APP_VERSION).toBe('1.3.132');
  });
  test('CORE 三条原则：人物不是执行剧情的工具', () => {
    expect(CORE_RULES).toContain('人物不是执行剧情的工具');
    expect(CORE_RULES).toContain('若人物没有理由这样做，就改情节，不强改人物');
  });
  test('CORE 情绪可直接写，不强制外化', () => {
    expect(CORE_RULES).toContain('重要处让读者理解人物在乎什么及缘由');
    expect(CORE_RULES).toContain('可直写感受与判断，也可借行动、回忆、对话或细节呈现');
    expect(CORE_RULES).toContain('叙述者可以讲述、概括、评述，不限于镜头可见的东西');
    expect(CORE_RULES).not.toContain('不许用重复短句、断句硬造情绪重量');
  });
  test('CORE 回锚是简短核对已知结论', () => {
    expect(CORE_RULES).toContain('只用本轮输入、最近相关原文及实际提供的档案，恢复影响当前行动的最小事实锚');
    expect(CORE_RULES).toContain('未知留在内部锚或必要记录中，不猜');
    expect(CORE_RULES).not.toContain('新登场人物的关系、死伤人数当场算清、写清');
  });
  test('CORE 配角可爱护也可拒绝主角', () => {
    expect(CORE_RULES).toContain('能爱护、误解、偏袒或拒绝主角');
  });
  test('CORE 回锚是连续性保障不是心理公式', () => {
    expect(CORE_RULES).not.toContain('只核对与本轮有关的内容，不排演未来、不算未发生的账、不循环查规则，不输出思考块');
  });
  test('CORE [计]人物行是心事所求关系立场', () => {
    expect(CORE_RULES).not.toContain('人物记关键人物当下的心事与立场');
    expect(CORE_RULES).not.toContain('计划不是正文结构或行动清单');
    expect(CORE_RULES).not.toContain('关键人物此刻要什么、怕失去什么、信什么、会做什么');
  });
  test('CORE 情绪不规定先后', () => {
    expect(CORE_RULES).toContain('可直写感受与判断，也可借行动、回忆、对话或细节呈现，不规定顺序或固定技法');
  });
  test('MANUAL 人物可因亲情义气信念行动', () => {
    expect(DIRECTOR_MANUAL).toContain('人物不必时时算计得失，也可以因习惯、亲情、道义、好奇、冲动或一时糊涂行事。');
  });
  test('STORY 正文与人物：可直接进入内心', () => {
    expect(STORY_BOOK['正文与人物']).toContain('以长篇通俗小说而非行动记录的方式写人');
    expect(STORY_BOOK['正文与人物']).toContain('正文可以直接进入人物内心');
    expect(STORY_BOOK['正文与人物']).not.toContain('只写角色能知的内心');
  });
  test('STORY 内心与外在并重，心理因果不是固定流程', () => {
    expect(STORY_BOOK['正文与人物']).toContain('心理与表达随人物和场景选择');
    expect(STORY_BOOK['正文与人物']).toContain('不规定“刺激—理解—情绪—行动”步骤');
    expect(STORY_BOOK['正文与人物']).not.toContain('心理默认外化');
    expect(STORY_BOOK['正文与人物']).not.toContain('每轮走一遍心理因果');
  });
  test('STORY 余波长短由事件分量定', () => {
    expect(STORY_BOOK['正文与人物']).toContain('情绪与关系跨场景延续');
    expect(STORY_BOOK['写法']).toContain('一场持续的对话、行动或余波可以支撑一章');
    expect(STORY_BOOK['写法']).not.toContain('高压/高危后留300–500字余波再增压');
  });
  test('STORY 态度对照区分口头态度真实情感实际行为', () => {
    expect(STORY_BOOK['态度对照']).toContain('人物能力、身份、名声、利益和亲疏发生变化后');
    expect(STORY_BOOK['态度对照']).toContain('在既有状态记录中区分口头态度、真实情感和实际行为');
  });
  test('STORY 特化区心理口径已对齐新规矩', () => {
    expect(STORY_BOOK['设定特化区']).toContain('主角心理可直接写内心，也可借言行表现');
    expect(STORY_BOOK['设定特化区']).not.toContain('主角心理只写表达出的');
  });
  test('PLOT 动机七笔是后台资料，反派底线可摇摆', () => {
    expect(STORY_PLOT['人物驱动']).toContain('七笔是后台人物资料，不是正文格式');
    expect(STORY_PLOT['人物驱动']).toContain('反派账本五栏：保留他要什么');
    expect(STORY_PLOT['人物驱动']).toContain('暴君腐化链：若故事涉及权力腐化');
    expect(STORY_PLOT['人物驱动']).toContain('不强制安排「没有他，团队就散」的场景');
    expect(STORY_PLOT['人物驱动']).not.toContain('每用三次要有一次失手');
  });
});
