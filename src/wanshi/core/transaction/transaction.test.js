import { describe, expect, test } from 'bun:test';
import { execute } from './index';

const batch = () => ({ schemaVersion: 1, rulesVersion: '1', storeId: 'store', slotId: 'slot', branchId: 'branch', baseRevision: 0, batchId: 'batch', actor: 'host', cause: 'test', commands: [{ kind: 'pending.open', commandId: 'one', payload: {} }] });
describe('transaction gate fails closed', () => {
  test('does not publish while legacy writers are active', async () => {
    expect((await execute(batch())).code).toBe('UNSUPPORTED_LEGACY');
  });
  test('rejects duplicate IDs and invalid revision', async () => {
    const b = batch(); b.commands.push({ ...b.commands[0] });
    expect((await execute(b)).code).toBe('INVALID_SCHEMA');
    b.commands.pop(); b.baseRevision = -1;
    expect((await execute(b)).code).toBe('INVALID_SCHEMA');
  });
  test('rejects missing and cyclic dependencies', async () => {
    const b = batch(); b.commands[0].dependsOn = ['missing'];
    expect((await execute(b)).code).toBe('UNRESOLVED_DEPENDENCY');
    b.commands.push({ kind: 'pending.open', commandId: 'two', payload: {}, dependsOn: ['one'] });
    b.commands[0].dependsOn = ['two'];
    expect((await execute(b)).code).toBe('UNRESOLVED_DEPENDENCY');
  });
});


test('rejects malformed and duplicate dependency entries', async () => {
  const b = batch();
  b.commands[0].dependsOn = new Array(1);
  expect((await execute(b)).code).toBe('INVALID_SCHEMA');
  b.commands[0].dependsOn = ['one', 'one'];
  expect((await execute(b)).code).toBe('INVALID_SCHEMA');
});

test('rejects unknown commands without touching their payload', async () => {
  const payload = Object.freeze({ value: 1 });
  const b = batch();
  b.commands[0] = { kind: 'unknown.write', commandId: 'one', payload };
  expect((await execute(b)).code).toBe('UNSUPPORTED_LEGACY');
  expect(payload.value).toBe(1);
});
