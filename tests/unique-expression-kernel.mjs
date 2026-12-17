// 唯一表达内核：创角/人生/瘦身同源，旧平行供给与模式开关不得回潮。
import assert from 'node:assert';
import { readFileSync, existsSync } from 'node:fs';
import { egiProtocolFor, egiSlimProtocolFor, CREATION_SUPPLY_TYPES, SLIM_SUPPLY_TYPES } from '../src/wanshi/text/egiProtocol.ts';
import { ISOLATED_LEGACY_TYPES } from '../src/wanshi/genui/schema/catalog.ts';
import { COMPONENT_REGISTRY } from '../src/wanshi/genui/schema/registry.ts';
import { structuralDrift } from '../src/wanshi/genui/schema/structuralDetail.ts';
import { creationRequestContract } from '../src/wanshi/core/creationRequestContract.ts';
import { newGameState } from '../src/wanshi/types.ts';

const life = egiProtocolFor('life');
const character = egiProtocolFor('character');
const slim = egiSlimProtocolFor();
for (const text of [life, character, slim]) {
  assert.ok(text.includes('## 组合界面（wanshi-ui'));
  assert.ok(text.includes('canonical JSON'));
  assert.ok(text.includes('Button'));
  assert.ok(!text.includes('组件表（type｜'));
}
assert.ok(life.includes('FChart') && life.includes('Scene') && life.includes('表达创作参考'));
assert.ok(character.includes('落笔定命') && !character.includes('表达创作参考'));
assert.ok(slim.includes('瘦身供给') && slim.length < life.length / 2);
const st = newGameState('xianxia');
assert.ok(creationRequestContract(st).genui.startsWith(character + '\n当前题材既有字段参考：'));
assert.equal(existsSync(new URL('../src/wanshi/text/genuiProtocol.ts', import.meta.url)), false);
assert.equal(existsSync(new URL('../src/wanshi/core/experiment/egiAdmission.ts', import.meta.url)), false);
const prompt = readFileSync(new URL('../src/wanshi/core/prompt.ts', import.meta.url), 'utf8');
assert.ok(!/egiMode|genuiProtocolFor|egiCandidate/.test(prompt));
// 签名单源防漂移：供给名单只能含注册表内、未隔离、非 Media 的型，
// 写进隔离型会被签名过滤静默吃掉，名单与实际供给对不上——在这里硬报。
const registered = new Set(COMPONENT_REGISTRY.map(entry => entry.type));
for (const [name, list] of [['creation', CREATION_SUPPLY_TYPES], ['slim', SLIM_SUPPLY_TYPES]]) {
  assert.equal(new Set(list).size, list.length, `${name} supply list has duplicates`);
  for (const type of list) {
    assert.ok(registered.has(type), `${name} supply type not registered: ${type}`);
    assert.ok(!Object.hasOwn(ISOLATED_LEGACY_TYPES, type), `${name} supply type is isolated legacy: ${type}`);
    assert.notEqual(type, 'Media', `${name} supply must not expose Media`);
  }
}
// 三份供给都不许露隔离旧型的签名行。
for (const text of [life, character, slim]) {
  for (const type of Object.keys(ISOLATED_LEGACY_TYPES)) {
    assert.ok(!new RegExp(`^${type}[+(]`, 'm').test(text), `isolated signature leaked: ${type}`);
  }
}
// FChart 结构细节 kind 语义表与注册表枚举同源，漂移硬报。
assert.deepEqual(structuralDrift(), []);
// 死目录渲染器不得回潮：模型可见目录只有唯一内核签名。
const catalog = readFileSync(new URL('../src/wanshi/genui/schema/catalog.ts', import.meta.url), 'utf8');
assert.ok(!/export (function renderComponentCatalog|const COMPACT_COMPONENT_TYPES)/.test(catalog));
console.log('unique-expression-kernel PASS', { life: life.length, character: character.length, slim: slim.length });
