// 注册表编译提示词（2026-12-15）：Scene/FChart 供给由注册表枚举 +
// schema 单源常量编译，生产解析/校验/渲染共引同一常量；创角供给内的
// Stack/Disclosure 控件与 Slider 不再被程序静默杀掉。
// 运行：node --experimental-transform-types --loader ./tests/egi-scene-node-loader.mjs tests/registry-prompt-compile.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { egiProtocolFor, egiSlimProtocolFor } from '../src/wanshi/text/egiProtocol.ts';
import { COMPONENT_REGISTRY } from '../src/wanshi/genui/schema/registry.ts';
import { COMPOSITION_LIMITS } from '../src/wanshi/genui/schema/composition.ts';
import {
  SCENE_COLOR_ROLE_NAMES, SCENE_INPUTS, SCENE_LEGEND_MARKS, SCENE_LIMITS,
  SCENE_MATERIAL_KINDS, SCENE_OPS, SCENE_TRACK_EASES, SCENE_TRACK_MODES,
} from '../src/wanshi/genui/schema/scene.ts';
import { FCHART_SLICE_KINDS, FCHART_SLICE_LIMITS, renderFChartStructuralDetail } from '../src/wanshi/genui/schema/structuralDetail.ts';
import { evalSceneExpr } from '../src/wanshi/genui/primitives/sceneMath.ts';
import { scenePoints } from '../src/wanshi/genui/primitives/sceneHandles.ts';
import { sceneExpressionToString } from '../src/wanshi/genui/primitives/sceneAuthoring.ts';
import { parseSceneLegend } from '../src/wanshi/genui/primitives/sceneArt.ts';
import { parseSceneParams, parseSceneMotion, sceneReadouts } from '../src/wanshi/genui/primitives/sceneMath.ts';
import { parseSceneRelations, sceneRelationFrame } from '../src/wanshi/genui/primitives/sceneRelations.ts';
import { FCHART_KINDS, FCHART_PALETTES } from '../src/wanshi/genui/primitives/sceneView.ts';
import { validField } from '../src/wanshi/genui/fieldValidation.ts';
import { inspectCreation, CREATION_INTENT } from '../src/wanshi/genui/creationContract.ts';
import { buildHostContext } from '../src/wanshi/genui/host/context.ts';

// 三协议文本基线（2026-12-15 瘦身供给/限额披露刀更新后锁定，防无意漂移）
// v1.3.165: GAE-14/16 changed the canonical wire/binding contract; retain exact drift checks.
const sha = s => createHash('sha256').update(s).digest('hex').slice(0, 8);
const excludingArtifactCopy = s => s.replace(',artifactTitle:s', '').replace(/\nContainer\.artifactTitle[^\n]*/u, '');
assert.match(egiProtocolFor('life'), /Container\+.*artifactTitle:s/u);
assert.match(egiSlimProtocolFor(), /Container\+.*artifactTitle:s/u);
assert.ok(!egiProtocolFor('character').includes('artifactTitle'));
const life = egiProtocolFor('life');
// M2 adds read-only references on chart points and table cells; no domain may opt in or out.
assert(life.includes('FChart 的 values 单点、DataGrid 的 rows 单元格也可直接放只读表达式'));
assert(life.includes('continueFrom 为原 root.id'));
assert.equal(excludingArtifactCopy(life).length, 14021); assert.equal(sha(excludingArtifactCopy(life)), '6c88bbd1');
assert.equal(egiProtocolFor('character').length, 6924); assert.equal(sha(egiProtocolFor('character')), '1c25215d');
assert.ok(egiProtocolFor('life').includes('不能抄出状态原文'));
assert.ok(egiSlimProtocolFor().includes('值限数、布尔或明文分支'));
assert.ok(egiSlimProtocolFor().includes('continueFrom 为原 root.id'));
assert.ok(egiSlimProtocolFor().includes('replace、remove、after 或 append'));
assert.equal(excludingArtifactCopy(egiSlimProtocolFor()).length, 6960); assert.equal(sha(excludingArtifactCopy(egiSlimProtocolFor())), 'd1d24a9b');

// 供给里的每个数字/枚举都由常量拼出（测试不抄第二份数字）
const enumOf = (type, prop) => COMPONENT_REGISTRY.find(e => e.type === type).props[prop];
for (const needle of [
  `${SCENE_LIMITS.canvasWidth}×${SCENE_LIMITS.canvasHeight}`,
  `palette=${enumOf('FChart', 'palette').join('/')}与FChart共享色板`,
  `legend≤${SCENE_LIMITS.legend}条`,
  SCENE_LEGEND_MARKS.join('/'),
  `props.objects 字符串（≤${COMPOSITION_LIMITS.maxOptions}）`,
  `p0..p${SCENE_LIMITS.paletteSlots - 1}`,
  `${SCENE_LIMITS.gradientStopsMin}..${SCENE_LIMITS.gradientStopsMax}递增色标`,
  SCENE_MATERIAL_KINDS.join('|'),
  SCENE_OPS.join('/'),
     'lens=true 点近看后才启用：单指移、双指中点缩放',
     '方向键移、+/-缩放；双击或 0 复位，关则归全',
     '仅改视野，与画笔互斥',
     `spots（≤${SCENE_LIMITS.spots}）：["参数,值,x,y,标签"]`,
     '同图一可编辑局部 params，禁 inputN/时钟/轨道/已占拖柄键',
     `用十进制；值为唯一格点；x=0..${SCENE_LIMITS.canvasWidth}、y=0..${SCENE_LIMITS.canvasHeight}，坐标对不重，标签1..${SCENE_LIMITS.spotLabelMax}字符、可读唯一且无英文逗号`,
     '任一无效整组隐藏，原滑杆可用',
     '图点、文字同效；近看或画笔时不抢图点击',
     '改参可经 signals 联动 Text.when 等，不入确认或模型请求',
     'wipe="参名,左图标签,右图标签"',
     'objects 恰两并列顶层 group…end，各为完整有形图；同原点/时间/变量',
     `标签 trim 后各1..${SCENE_LIMITS.wipeLabelMax}码点，含可读字/数/符、无逗号；NFKC 后不分大小写去重`,
     '独占局部 params 0..100，步长整分100、初值落格',
     '值为左幅占比（0全右、100全左）',
     '横拖分界或滑杆/键盘；可由 signals 同源展示',
     '画笔/近看不移分界',
     'wipe/brush 固定原画布不裁边；禁 inputN/时钟/轨道/拖柄/图点',
     '仅本地；无效不启，不入确认、存档或模型请求',
     'brush="左键,上键,右键,下键"',
     `四个互异局部普通 params，左右0..${SCENE_LIMITS.canvasWidth}、上下0..${SCENE_LIMITS.canvasHeight}、步长1`,
     '整数初值左<右、上<下，不用 wipe 键',
     '主动点框选才拖，反向也行；与标注/近看互斥',
     '取消仅弃未完成，键盘用原滑杆，复原回初值',
     '四参驱动图，signals 联动读数/表值/条件文字',
     `trace,N,x(u),y(u),color：N为2..${SCENE_LIMITS.traceSamples}整数，$u 在单线从0到1含首尾`,
     'repeat:$n:trace,64,公式,公式,p1,w=0.3 中 $i 是外层编号',
     `整图 trace≤${SCENE_LIMITS.traceFrameSamples}点且≤${SCENE_LIMITS.traceFrameOps}求值节点`,
     '坏点或超额拒整条，未超预算的其他线与普通图元照画',
     'noise(seed;x) 用固定整数种，随x平滑可复现，值在[0,1)，不是随机API',
     '浅底深主线或深底浅线，勿叠近明度色；读数不重复',
  `bind.${SCENE_INPUTS[0]}..${SCENE_INPUTS.at(-1)}`,
  `params（≤${SCENE_LIMITS.params}）`,
  `handles（≤${SCENE_LIMITS.handles}）：横参名|纵参名|点名`,
  `signals（≤${SCENE_LIMITS.signals}）：["计时|$scene_time","位置|x"]`,
  `readouts（≤${SCENE_LIMITS.readouts}）`,
  `tracks（≤${SCENE_LIMITS.tracks}）`,
  `duration=秒(${SCENE_LIMITS.durationMin}..${SCENE_LIMITS.durationMax})`,
  `step=秒（${SCENE_LIMITS.timeStepMin}..时长，正十进制≤3位小数）`,
  `mode=${SCENE_TRACK_MODES.join('|')}`,
  SCENE_TRACK_EASES.join('|'),
  `relations（≤${SCENE_LIMITS.relations}）`,
  `≤${SCENE_LIMITS.seekPoints}步点`,
  `≤${SCENE_LIMITS.solvePoints}组合`,
  `≤${SCENE_LIMITS.solveTasks}任务`,
]) assert.ok(life.includes(needle), `供给缺派生串：${needle}`);
for (const role of SCENE_COLOR_ROLE_NAMES) assert.ok(life.includes(role.replace(/^role-/, '')), `语义色缺：${role}`);

// 生产行为与同一常量同动：改常量，截断与供给一起变
assert.equal(parseSceneLegend(Array.from({ length: SCENE_LIMITS.legend + 3 }, (_, i) => `p1|项${i}`)).items.length, SCENE_LIMITS.legend);
assert.equal(parseSceneParams(Array.from({ length: SCENE_LIMITS.params + 3 }, (_, i) => `p${i}=1:0:9:1:项${i}`)).length, SCENE_LIMITS.params);
assert.equal(sceneReadouts(Array.from({ length: SCENE_LIMITS.readouts + 3 }, (_, i) => `项${i}|1`), {}).length, SCENE_LIMITS.readouts);
assert.equal(parseSceneRelations(Array.from({ length: SCENE_LIMITS.relations + 3 }, (_, i) => `check|项${i}|1`)).checks.length, SCENE_LIMITS.relations);
const motion = parseSceneMotion([`duration=${SCENE_LIMITS.durationMax * 10}`], []);
assert.equal(motion.duration, SCENE_LIMITS.durationMax);

// Scene 拖点：模型签名与实际局部数值入口一致，静态供给不公布。
assert.match(life.match(/^Scene\(.*$/m)[0], /params:s\[\],handles:s\[\],signals:s\[\],ink:b,lens:b,spots:s\[\],wipe:s,brush:s,tracks:s\[\]/);
for (const protocol of [egiProtocolFor('character'), egiSlimProtocolFor()]) {
  assert.doesNotMatch(protocol, /lens=b|lens:b|lens=true|spots:s\[\]|spots（|wipe:s|wipe="|brush:s|brush="/);
  assert.doesNotMatch(protocol, /trace,N,|:trace,|noise\(seed;x\)|求值节点|浅底深主线/);
  assert.doesNotMatch(protocol, /handles[:（]|signals[:（]|横参名\|纵参名\|点名|step=秒（|计时\|\$scene_time|,ink:b[,)]|ink=true 按需开标注/);
}
// The local annotation layer is opt-in. Models author the boolean only,
// never prepainted paths, draft state or action permissions.
// The full registry descriptions retain every detail; no repeated gist consumes this budget.
for (const t of ['Inspect','Material']) {
 const desc=COMPONENT_REGISTRY.find(e=>e.type===t).description;
 assert.ok(life.includes(t+'：'+desc));
 const gist=desc.split(/[。；]/)[0].slice(0,72);
 assert.equal(life.split(gist).length-1,1);
}
const sceneInk=enumOf('Scene','ink');
assert.equal(enumOf('Scene','lens'),'boolean');
assert.equal(enumOf('Scene','spots'),'string[]');
assert.equal(enumOf('Scene','wipe'),'string');
assert.equal(enumOf('Scene','brush'),'string');
assert.equal(sceneInk,'boolean');
assert.ok(validField(sceneInk,true,x=>!!x&&typeof x==='object'));
assert.ok(validField(sceneInk,false,x=>!!x&&typeof x==='object'));
assert.ok(!validField(sceneInk,'true',x=>!!x&&typeof x==='object'));
const dragRows=Array.from({length:SCENE_LIMITS.handles+1},(_,i)=>`x${i}|y${i}|点${i}`);
const dragParams=parseSceneParams([...dragRows.flatMap((_,i)=>[`x${i}=10:0:100:1:横`,`y${i}=10:0:80:1:纵`]),'fixed=1:1:1:1:固定']);
const [grip]=scenePoints(dragRows,dragParams);
assert.deepEqual([grip.x.name,grip.y.name,grip.label],['x0','y0','点0']);
assert.equal(scenePoints(dragRows,dragParams).length,SCENE_LIMITS.handles);
assert.equal(scenePoints(['x0|y0|有效','x0|y1|重复坐标','x1|x1|同轴','fixed|y1|无范围'],dragParams).length,1);
assert.equal(scenePoints(['x1|y1|','x1|y1|四项|多余','x1|未声明|缺参'],dragParams).length,0);

// M5 source atoms are real values produced in the same Scene frame.
// Binding direction, room isolation and save/submit isolation use separate runtime tests.
const frameSpec={params:['x=3:0:10:1:位置'],tracks:['duration=2','clock=on'],relations:['let d=mul($x;2)']};
const frame=sceneRelationFrame(frameSpec,{x:7},.25);
assert.deepEqual([frame.vars.scene_time,frame.vars.scene_progress,frame.vars.x,frame.vars.d],[.25,.125,7,14]);
const absent=sceneRelationFrame({params:frameSpec.params,relations:['let d=div(1;0)']},{x:2},.25);
assert.equal(Object.hasOwn(absent.vars,'scene_time'),false);
assert.equal(Object.hasOwn(absent.vars,'d'),false);

// SCENE_OPS 全集生产真认：字符串形求值 + 结构化形降级，两路同表
const sampleArgs = { sin: [0], cos: [0], sqrt: [4], abs: [-1], neg: [1], not: [0], floor: [1.5], ceil: [1.5], round: [1.5], if: [1, 2, 3], clamp: [5, 0, 3] };
for (const op of SCENE_OPS) {
  const args = sampleArgs[op] ?? [4, 2];
  assert.notEqual(evalSceneExpr(`${op}(${args.join(';')})`, {}), null, `Scene op 生产不认：${op}`);
  assert.notEqual(sceneExpressionToString({ op, args }), null, `结构化 op 生产不认：${op}`);
}

// 同一 DataGrid 注册表签名供给人生正常与诊断；仍未开放创角。
assert.deepEqual(enumOf('DataGrid','view'),['table','list']);
assert.deepEqual(Object.entries(COMPONENT_REGISTRY.find(e=>e.type==='DataGrid').props).slice(-5),
  [['view',['table','list']],['explore','boolean'],['orderBy','string'],['descending','boolean'],['filterBy','string']]);
const gridLine=/^DataGrid\(.*view:\{table\|list\},explore:b,orderBy:s,descending:b,filterBy:s\)/m;
for(const p of [life,egiSlimProtocolFor()]) assert.match(p,gridLine);
assert.doesNotMatch(egiProtocolFor('character'),gridLine);

// FChart：注册表枚举 ↔ 渲染表 ↔ 供给文案三方同源
assert.deepEqual([...FCHART_KINDS], enumOf('FChart', 'kind'));
assert.deepEqual(Object.keys(FCHART_PALETTES), enumOf('FChart', 'palette'));
for (const kind of FCHART_SLICE_KINDS) assert.ok(enumOf('FChart', 'kind').includes(kind), `slice kind 不在注册表：${kind}`);
const detail = renderFChartStructuralDetail();
assert.ok(detail.includes(`palette 只许 ${enumOf('FChart', 'palette').join('/')}`));
assert.ok(detail.includes(`slice 只用于 ${FCHART_SLICE_KINDS.join('/')}`));
// slice 上限校验与常量同动：恰上限过、超一拒
const record = v => !!v && typeof v === 'object' && !Array.isArray(v);
const slice = (frames, rows) => ({
  group: 'g',
  frames: Array.from({ length: frames }, (_, i) => ({
    id: `f${i}`, label: '',
    rows: Array.from({ length: rows }, (_, j) => ({ label: `r${j}`, values: [1] })),
  })),
});
assert.equal(validField('Slice', slice(FCHART_SLICE_LIMITS.frames, FCHART_SLICE_LIMITS.rows), record), true);
assert.equal(validField('Slice', slice(FCHART_SLICE_LIMITS.frames + 1, 1), record), false);
assert.equal(validField('Slice', slice(1, FCHART_SLICE_LIMITS.rows + 1), record), false);

// 创角 P0：供给内的 Stack/Disclosure 包控件可达，深度与通用限额同源
const radio = { type: 'Radio', props: { name: '志向', options: [{ value: '甲', label: '甲' }, { value: '乙', label: '乙' }] }, bind: { value: { state: '志向' } } };
const submit = { type: 'Button', props: { label: '定', action: { type: 'submitIntent', value: CREATION_INTENT } } };
for (const parent of ['Stack', 'Disclosure', 'Container']) {
  const spec = { schema: 'wanshi-composition', version: 1, state: { 志向: '' }, root: { type: 'Column', children: [{ type: parent, props: parent === 'Disclosure' ? { label: '更多' } : {}, children: [radio] }, submit] } };
  const coverage = inspectCreation(spec, 'xianxia');
  assert.equal(coverage.complete, true, `${parent} 内创角控件应可达：${coverage.errors.join('；')}`);
}
const nest = depth => depth === 1 ? radio : { type: 'Column', children: [nest(depth - 1)] };
// root Column(1) + nest(maxDepth-2 层容器+控件) + submit：控件恰在 maxDepth 层
const deepSpec = { schema: 'wanshi-composition', version: 1, state: { 志向: '' }, root: { type: 'Column', children: [nest(COMPOSITION_LIMITS.maxDepth - 1), submit] } };
assert.equal(inspectCreation(deepSpec, 'xianxia').complete, true, '创角深度应与通用限额同源');

// 创角 Slider：宿主 context 放行未登记范围，不再静默处置成占位
const fence = '```wanshi-ui\n' + JSON.stringify({ schema: 'wanshi-composition', version: 1, root: { type: 'Text', props: { text: 'x' } } }) + '\n```';
const state = { phase: 'character', ended: false, messages: [{ role: 'assistant', protocol: 2, content: fence }], character: {}, dash: { items: [], people: [] }, stats: {} };
const ctx = buildHostContext({ save: { id: 'registry-prompt', state }, genre: 'xianxia', messageId: '0', fenceIndex: 0 });
assert.equal(ctx.allowUnlistedRanges, true, '创角 Slider 范围应放行');

console.log('registry-prompt-compile PASS');
