import { expect, test } from 'bun:test';
import { auditDirectorTurn, readDirectorAuditOverview } from '../src/wanshi/core/directorLog';
import { DIRECTOR_AUDIT_MODE_KEY, DIRECTOR_LOG_KEY } from '../src/wanshi/text/storageKeys';
import { readDirectorAuditMode, writeDirectorAuditMode } from '../src/wanshi/ui/directorAuditSettings';

function createStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
}

test('设置默认观察，写入现有模式键后立即暂停或恢复记录', () => {
  const storage = createStorage();
  const turn = { turnId: 'turn', raw: '', blocks: null };
  expect(readDirectorAuditMode(storage)).toBe('observe');

  expect(writeDirectorAuditMode('off', storage)).toBe(true);
  expect(storage.getItem(DIRECTOR_AUDIT_MODE_KEY)).toBe('off');
  expect(readDirectorAuditMode(storage)).toBe('off');
  auditDirectorTurn(turn, storage);
  expect(storage.getItem(DIRECTOR_LOG_KEY)).toBeNull();

  expect(writeDirectorAuditMode('observe', storage)).toBe(true);
  expect(storage.getItem(DIRECTOR_AUDIT_MODE_KEY)).toBe('observe');
  auditDirectorTurn(turn, storage);
  expect(readDirectorAuditOverview(storage).total).toBe(1);
});

test('设置页面保留唯一的日志查看入口', async () => {
  const [drawer, more, app] = await Promise.all([
    Bun.file(new URL('../src/wanshi/ui/SettingsPage.vue', import.meta.url)).text(),
    Bun.file(new URL('../src/wanshi/ui/pages/MorePage.vue', import.meta.url)).text(),
    Bun.file(new URL('../src/wanshi/App.vue', import.meta.url)).text(),
  ]);
  expect(drawer).toContain("{ page: 'director-audit', title: '导演审计'");
  expect(drawer).toMatch(/page === 'director-audit'">(?:(?!<\/template>)[\s\S])*?@click="push\('director-log'\)"/);
  expect(drawer.match(/<DirectorLogPage\b/g)).toHaveLength(1);
  expect(drawer).toContain(`<DirectorLogPage v-else-if="page === 'director-log'"`);
  expect(drawer).toContain('@click="toggleAuditMode"');
  expect(drawer).toContain('writeDirectorAuditMode(next)');
  expect(more).not.toMatch(/director-log|导演审计日志/);
  expect(app).not.toMatch(/director-log|DirectorLogPage/);
});

test('关闭审计后仍能读取早期无 wouldBlock 字段的日志记录', () => {
  const storage = createStorage();
  const previous = JSON.stringify([{
    time: '2026-11-25T12:00:00.000Z',
    turnId: 'legacy',
    checks: [{ id: 'options', name: '选项数量', reason: '选项不足', status: 'failed' }],
  }]);
  storage.setItem(DIRECTOR_LOG_KEY, previous);
  writeDirectorAuditMode('off', storage);

  expect(readDirectorAuditOverview(storage)).toMatchObject({
    total: 1, passed: 0, wouldBlockCount: 1,
    issues: [{ turnId: 'legacy', status: '违规', wouldBlock: true }],
  });
  expect(storage.getItem(DIRECTOR_LOG_KEY)).toBe(previous);
});
