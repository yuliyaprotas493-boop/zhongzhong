// 模型适配能力档案实测：三态裁决、字段适配、实测压声明、窗口来源。
// 运行：node --experimental-transform-types --loader ./tests/egi-scene-node-loader.mjs tests/model-capability.mjs
import assert from 'node:assert/strict';
import { resolveModelCapability, capabilityRequestFields, capabilityAllowsTools, capabilityAllowsVision, isFieldRejection, isStrictFieldRejection, isStrictStreamUsageRejection, isStrictToolRejection } from '../src/wanshi/core/modelCapability.ts';
import { readMeasuredCapabilities, markMeasuredUnsupported, clearMeasuredCapabilities, clearMeasuredField, isMeasuredUnsupported, MEASURED_CAPABILITY_TTL_MS } from '../src/wanshi/core/measuredCapability.ts';

// 未知：照常探针（工具可试、reasoning_effort 照发、视觉照发），窗口不编数
let p = resolveModelCapability({});
assert.equal(p.toolUse, 'unknown'); assert.equal(capabilityAllowsTools(p), true);
assert.deepEqual(capabilityRequestFields(p, 'low'), { reasoning_effort: 'low' });
assert.equal(capabilityAllowsVision(p), true); assert.equal(p.contextWindow, undefined);

// 声明不支持：字段不发、工具不试、视觉不发
p = resolveModelCapability({ declared: { toolUse: false, reasoning: false, vision: false, contextWindow: 128000 } });
assert.equal(capabilityAllowsTools(p), false);
assert.deepEqual(capabilityRequestFields(p, 'high'), {});
assert.equal(capabilityAllowsVision(p), false);
assert.equal(p.contextWindow, 128000); assert.equal(p.contextWindowSource, 'declared');

// 实测被拒压过声明支持
p = resolveModelCapability({ declared: { toolUse: true }, measuredToolUnsupported: true });
assert.equal(p.toolUse, 'unsupported'); assert.equal(p.toolUseSource, 'measured');

// 窗口：自填优先于已知表，已知表其次
p = resolveModelCapability({ declared: { contextWindow: 64000 }, knownContextWindow: 1048576 });
assert.equal(p.contextWindow, 64000);
p = resolveModelCapability({ knownContextWindow: 1048576 });
assert.equal(p.contextWindow, 1048576); assert.equal(p.contextWindowSource, 'known-table');

// 字段拒绝识别只认字段名
assert.equal(isFieldRejection('unknown parameter: reasoning_effort', 'reasoning_effort'), true);
assert.equal(isFieldRejection('reasoning too long', 'reasoning_effort'), false);

// 实测压声明：reasoning_effort 与 streamUsage 同口径；未知照常探针
p = resolveModelCapability({ declared: { reasoning: true }, measuredReasoningUnsupported: true, measuredStreamUsageUnsupported: true });
assert.equal(p.reasoningEffort, 'unsupported'); assert.equal(p.reasoningEffortSource, 'measured');
assert.deepEqual(capabilityRequestFields(p, 'high'), {});
assert.equal(p.streamUsage, 'unsupported'); assert.equal(p.streamUsageSource, 'measured');
p = resolveModelCapability({});
assert.equal(p.streamUsage, 'unknown'); assert.equal(p.streamUsageSource, 'none');

// 严格证据：整句点名才算，提到字段名、回显、无关报错都不算
assert.equal(isStrictFieldRejection('unknown parameter: reasoning_effort', ['reasoning_effort']), true);
assert.equal(isStrictFieldRejection('reasoning_effort is not supported', ['reasoning_effort']), true);
assert.equal(isStrictFieldRejection(JSON.stringify({ error: { param: 'reasoning_effort', code: 'unknown_parameter', message: 'x' } }), ['reasoning_effort']), true);
assert.equal(isStrictFieldRejection(JSON.stringify({ error: { param: 'temperature', code: 'unknown_parameter', message: 'unknown parameter: reasoning_effort' } }), ['reasoning_effort']), false);
assert.equal(isStrictFieldRejection('reasoning_effort must be one of low/medium/high', ['reasoning_effort']), false);
assert.equal(isStrictFieldRejection('context length exceeded, reasoning_effort too high', ['reasoning_effort']), false);
assert.equal(isStrictStreamUsageRejection('unsupported parameter: stream_options.include_usage'), true);
assert.equal(isStrictStreamUsageRejection('include_usage is not supported'), true);
assert.equal(isStrictStreamUsageRejection('usage limit reached for stream_options'), false);
// 工具：明说不受支持才算，任意 400 的无关报错不算
assert.equal(isStrictToolRejection('function calling is not supported'), true);
assert.equal(isStrictToolRejection('tools are not supported by this model'), true);
assert.equal(isStrictToolRejection('this model does not support tool use'), true);
assert.equal(isStrictToolRejection(JSON.stringify({ error: { param: 'tools', code: 'unsupported_parameter', message: 'x' } })), true);
assert.equal(isStrictToolRejection('context length exceeded'), false);
assert.equal(isStrictToolRejection('invalid value for tools[0].function.parameters'), false);
assert.equal(isStrictToolRejection(JSON.stringify({ error: { param: 'messages', code: 'invalid_request', message: 'function calling is not supported' } })), false);

// 实测档案落盘：记/读/过期/清除，身份只认接口+模型
const mem = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), _m: m }; };
const store = mem();
const t0 = 1_700_000_000_000;
markMeasuredUnsupported('https://api.example.com/v1/', 'model-a', ['reasoningEffort', 'streamUsage'], store, t0);
assert.equal(isMeasuredUnsupported('https://api.example.com/v1', 'model-a', 'reasoningEffort', store, t0 + 1000), true);
assert.equal(isMeasuredUnsupported('https://api.example.com/v1', 'model-b', 'reasoningEffort', store, t0 + 1000), false);
assert.equal(isMeasuredUnsupported('https://other.example.com/v1', 'model-a', 'streamUsage', store, t0 + 1000), false);
assert.equal(isMeasuredUnsupported('https://api.example.com/v1', 'model-a', 'toolUse', store, t0 + 1000), false);
// 7 天过期自动重新探针
assert.equal(isMeasuredUnsupported('https://api.example.com/v1', 'model-a', 'reasoningEffort', store, t0 + MEASURED_CAPABILITY_TTL_MS), false);
assert.deepEqual(readMeasuredCapabilities('https://api.example.com/v1', 'model-a', store, t0 + MEASURED_CAPABILITY_TTL_MS), {});
// 清除后立刻可再探
markMeasuredUnsupported('https://api.example.com/v1', 'model-a', ['toolUse'], store, t0);
clearMeasuredCapabilities('https://api.example.com/v1', 'model-a', store);
assert.deepEqual(readMeasuredCapabilities('https://api.example.com/v1', 'model-a', store, t0), {});

// 旧工具标记迁移：旧键认作 toolUse，写新档案时迁走，清除后不复活
const legacy = mem();
legacy.setItem('wanshi.tool-support.v1', JSON.stringify({ 'https://api.example.com/v1|model-a': t0 }));
assert.equal(isMeasuredUnsupported('https://api.example.com/v1', 'model-a', 'toolUse', legacy, t0 + 1000), true);
markMeasuredUnsupported('https://api.example.com/v1', 'model-a', ['streamUsage'], legacy, t0 + 2000);
assert.equal(isMeasuredUnsupported('https://api.example.com/v1', 'model-a', 'toolUse', legacy, t0 + 3000), true);
assert.equal(JSON.parse(legacy.getItem('wanshi.tool-support.v1'))['https://api.example.com/v1|model-a'], undefined);
clearMeasuredCapabilities('https://api.example.com/v1', 'model-a', legacy);
assert.deepEqual(readMeasuredCapabilities('https://api.example.com/v1', 'model-a', legacy, t0 + 3000), {});
// 未来时间戳（时钟回拨）不算有效，不锁死；逐项清除只清一项
const future = mem();
markMeasuredUnsupported('https://api.example.com/v1', 'model-a', ['toolUse', 'streamUsage'], future, t0 + 60_000);
assert.equal(isMeasuredUnsupported('https://api.example.com/v1', 'model-a', 'toolUse', future, t0), false);
markMeasuredUnsupported('https://api.example.com/v1', 'model-a', ['toolUse', 'streamUsage'], future, t0);
clearMeasuredField('https://api.example.com/v1', 'model-a', 'toolUse', future);
assert.equal(isMeasuredUnsupported('https://api.example.com/v1', 'model-a', 'toolUse', future, t0), false);
assert.equal(isMeasuredUnsupported('https://api.example.com/v1', 'model-a', 'streamUsage', future, t0), true);
console.log('model-capability OK');
