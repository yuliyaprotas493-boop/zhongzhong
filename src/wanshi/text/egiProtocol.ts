import { MODEL_SCORE, SCORE_MAX_MS, SCORE_MAX_EVENTS, SCORE_MAX_OVERLAP, SCORE_VOICES } from '../genui/schema/shortScore';
import { LOCAL_AUDIO, LOCAL_VIDEO } from '../genui/resources/localMedia';
// 唯一表达内核：创角、人生、瘦身恢复只改变供给密度，不再维护平行协议。
// 签名、特殊编码与创作知识同源于生产注册表；canonical JSON 是唯一输出语法。
import { EXPRESSION_AUTHORITY, EXPRESSION_COMPOSITION } from './expressionIntent';
import { statDataRef } from './statsMeta';
import { COMPONENT_REGISTRY } from '../genui/schema/registry';
import { ISOLATED_LEGACY_TYPES, type IsolatedLegacyType } from '../genui/schema/catalog';
import { COMPOSITION_LIMITS, EXPRESSION_ARITY, EXPRESSION_OPS, MAX_LOCAL_UPDATES, REQUIRED_PROPS, RESERVED_STATE_KEYS, STATE_KEY_MAX_LENGTH, type ComponentType } from '../genui/schema/composition';
import { WRITABLE_PROPS } from '../genui/fieldPolicy';
import { activeStateLimits } from '../genui/state/limits';
import { renderFChartStructuralDetail } from '../genui/schema/structuralDetail';
import { MESH3D_LIMIT, MESH3D_DEFORM_LIMIT } from '../genui/schema/mesh3d';
import { SCENE_COLOR_ROLE_NAMES, SCENE_INPUTS, SCENE_LEGEND_MARKS, SCENE_LIMITS, SCENE_MATERIAL_KINDS, SCENE_OPS, SCENE_TRACK_EASES, SCENE_TRACK_MODES } from '../genui/schema/scene';

const CREATION_CONTRACT = '创角提交时内部意图为“落笔定命”，只作按钮 action 的内部值，不进正文与按钮文案，按钮文案自由。控件初值留空，不替玩家预填答案。宿主提交通道约束：输入只放在根 state，文本/单选值用字符串、多选 Checkbox 用字符串数组、Slider 用数值；控件 props.name 与 bind.value.state 用同一键；单选类至少两个不重复选项、多选至少一个；Slider 停在最小档视为未答；全树只有一个提交按钮，不用 updateLocalState 辅助按钮。Input 使用 text（年龄也用文本），根 state 只放实际绑定的创角字段，既有题材字段沿用宿主键，自拟字段须合法且不冒充宿主事实；不在子房间创建字段。问题、可见标签、选项内容与排版由你决定；绑定键须合法、与 name 一致，已知题材字段使用原键。创角最终只用一个提交围栏，正文可置于围栏外。每个控件（Input/Textarea/Radio/Checkbox/Select/Slider）都要写 props.label：给人看的中文短标签（如「姓名」「志向」「打算」），props.name 只是内部绑定键，永远不会显示给玩家；漏写 label 宿主会兜底成中文，但自己写最准。';
const lifeContract = (submitMax: number) => `submitIntent 可带 set（单项或数组，最多 ${submitMax} 项）。自拟 value 时宿主补「行动」、保留其他参数，自带 set 最多 ${submitMax - 1} 项；“确认行动”读根 state「行动」。即时行动直提；填表/试算另设确认。初值空串/空数组/Slider 最小档，未知不填零。精确数用 Input.props.type=number 绑独立空串键；未填≠零，Metric 显示 —，不可求值不放行。试算注明假设；参数、单位、周期、总额同口径，未知结果标估计。输入 props.label 为中文短标签，name 仅内部键，漏 label 宿主兜底。`;

// Every exposed row comes from the same registry used by the renderer. These are
// declaration shapes, not a promise that all combinations pass production semantics.
const kinds: Readonly<Record<string, string>> = { string: 's', number: 'n', boolean: 'b', 'string|number': 's/n', 'string[]': 's[]' };
const stateKeyRule = `state 键 1–${STATE_KEY_MAX_LENGTH} 字，首字为英文字母或常用汉字，其余为汉字/字母/数字/_/-，不用 ${RESERVED_STATE_KEYS.join('/')}。`;
const STATIC_SCENE_FIELDS = new Set(['label','presentation','framing','palette','annotation','legend','objects']);
// The recovery guide already teaches the role of these primitives in its
// shared composition, input and Scene clauses. Do not repeat their prose in
// each row. Keep the exact same registry-generated signatures and limits.
// The short remaining notes retain decisions that type signatures cannot express.
const recoveryGist: Readonly<Partial<Record<ComponentType, string>>> = Object.freeze({
  Container: '', Row: '', Column: '', Grid: '', Text: '', Button: '', Slider: '', Scene: '',
  Metric: 'vertical 名上值下；单位贴值，note 口径，delta 带符号',
  Glyph: '语义图标，label 给读屏；装饰不加，不独自传意',
  Mark: '只写已知状态，未知 unknown；不是按钮',
  Gauge: 'value/max 为真实可计量值，三种 form 同义',
  Disclosure: 'label 展开前摘要，子项是展开的已知内容',
});
// Detailed types already receive their complete registry description in the following Scene section.
const detailedTypes = ['Inspect', 'Material'] as const;
// The full composition guide already explains alignment, action weight and reading rhythm.
const fullGist: Readonly<Partial<Record<ComponentType,string>>> = {
  Scene:'', Row:'同行：名值、图文、按钮', Grid:'等宽栏、同口径齐，长项另行', Column:'纵叠，默认骨架',
  Button:'明确操作，主次见视觉编排', Slider:'区间取数', Caption:'次要说明：来源、条件、时间、口径',
  FChart:'已知数据编多值关系，不给人性打分',
};
export function renderEgiSignatures(only?: ReadonlySet<ComponentType>, staticScene = false, recovery = false, detailsFollow = false, artifactTitle = true): string {
  return COMPONENT_REGISTRY.filter(entry => entry.type !== 'Media' && !Object.hasOwn(ISOLATED_LEGACY_TYPES, entry.type) && (!only || only.has(entry.type))).map(entry => {
    const fields = Object.entries(entry.props).filter(([key]) => (!staticScene || entry.type !== 'Scene' || STATIC_SCENE_FIELDS.has(key)) &&
      (key !== 'artifactTitle' && key !== 'draftRowFields' || artifactTitle)).map(([key, kind]) => {
      const required = REQUIRED_PROPS[entry.type].includes(key) ? '*' : '';
      const writable = WRITABLE_PROPS[entry.type] === key ? '~' : '';
      const type = typeof kind === 'string' ? kinds[kind] ?? kind : `{${kind.join('|')}}`;
      return `${key}${required}${writable}:${type}`;
    });
    const detailGist = detailsFollow ? (detailedTypes.some(type=>type===entry.type) ? '' : fullGist[entry.type]) : undefined;
    const gist = detailGist ?? (recovery ? recoveryGist[entry.type] : undefined) ?? (entry.description ?? '').split(/[。；]/)[0].slice(0, 72);
    return `${entry.type}${entry.children ? '+' : ''}(${fields.join(',')})${gist ? ' — ' + gist : ''}`;
  }).join('\n');
}
const ops = EXPRESSION_OPS.map(op => {
  const arity = EXPRESSION_ARITY[op];
  return `${op}:${typeof arity === 'number' ? arity : `${arity.min}+`}`;
}).join('/');
// Separate the factual capability reference and unvalidated creative knowledge.
// No example scene or component activation target is encoded here.
export const EGI_RELATION_KNOWLEDGE = `## 表达创作参考（非世界事实，不是流程或模板）
形式随所需理解的关系，不为组件造冲突。共算须同域；运算不支持就换表示，不改问题。局部相容不等于整体，共用约束一起核对。分清未知、假设与事实。可信同源关系驱动多处，不替玩家承诺或收束自由选择。标签、读数、控件同义；装饰不代关系、静态数不冒充联动。材质服从对象，色一主；定量渐变与类别色分开，状态不只靠色。光向一致，作用与结果可辨。`;
// Scene 特殊编码由注册表枚举 + schema/scene 单源常量编译（限额/ops/色板/
// 标记/模式/缓动/材质/语义色/input 范围），语义句保留手写；改常量供给与
// 生产同动。文本基线哈希门在 fchart-preset-capability / registry-prompt-compile。
const enumOf = (type: string, prop: string): string[] => {
  const entry = COMPONENT_REGISTRY.find(item => item.type === type);
  const value = entry?.props[prop as keyof typeof entry.props];
  return Array.isArray(value) ? value as string[] : [];
};
const sharedPalette = enumOf('FChart', 'palette');
const sceneOnlyPalette = enumOf('Scene', 'palette').filter(name => !sharedPalette.includes(name));
const roleNames = SCENE_COLOR_ROLE_NAMES.map((name, i) => i === 0 ? name : name.replace(/^role-/, '')).join('/');
const sceneReference = () => `Scene：${SCENE_LIMITS.canvasWidth}×${SCENE_LIMITS.canvasHeight} 。静态 framing=content 按内容取景，默认 canvas。palette=${sharedPalette.join('/')}与FChart共享色板，${sceneOnlyPalette.join('/')}为p0..p${SCENE_LIMITS.paletteSlots - 1}纸面至强调色，缺省继承主题。annotation=halo衬墨色标注；legend≤${SCENE_LIMITS.legend}条 色|含义|${SCENE_LEGEND_MARKS.join('/')}（末项默认${SCENE_LEGEND_MARKS[0]}）。props.objects 字符串（≤${COMPOSITION_LIMITS.maxOptions}），逗号分隔：
rect,x,y,w,h,fill / circle,cx,cy,r,fill / ellipse,cx,cy,rx,ry,fill / line,x1,y1,x2,y2,color / arrow,x1,y1,x2,y2[,箭长],color / poly或polyline,x1,y1,x2,y2,…,color / curve,x0,y0,c1x,c1y,c2x,c2y,x1,y1,…,color / path,M 10 10|Q 40 0 50 20|L 30 20|C 60 40 70 40 80 20|Z,fill / text或textc或textr,x,y,字号,颜色,文字（左/中/右对齐，y基线）。
颜色p0..p${SCENE_LIMITS.paletteSlots - 1}/#RRGGBB/currentColor/none；后缀s=描边,w=宽,o=透明度,fo=填充透明度,dash=2:1,round=圆角,rot=角:cx:cy。fill/s渐变linear(x1;y1;x2;y2;0:p0;1:p1)、radial(cx;cy;r;0:p0;1:p1:0)；${SCENE_LIMITS.gradientStopsMin}..${SCENE_LIMITS.gradientStopsMax}递增色标，0..1包围盒坐标；linearUser/radialUser为局部坐标（线用User）。语义色 ${roleNames}（各加role-前缀，继承主题）；闭合 fill:material(${SCENE_MATERIAL_KINDS.join('|')};颜色;强度0..1;光向角度)，例 material(ceramic;role-accent;0.8;45)。0左→右/90上→下，glow/shadow居中衰减，二维非物理；强度/光向可用表达式。状态辅以文字或形态。小片半透明径向高光，shadow置后；同类同色槽。浅底深主线或深底浅线，勿叠近明度色；读数不重复。轨道可渐变光向、透明度，不改无关读数。
trace,N,x(u),y(u),color：N为2..${SCENE_LIMITS.traceSamples}整数，$u 在单线从0到1含首尾；repeat:$n:trace,64,公式,公式,p1,w=0.3 中 $i 是外层编号。整图 trace≤${SCENE_LIMITS.traceFrameSamples}点且≤${SCENE_LIMITS.traceFrameOps}求值节点，按序；坏点或超额拒整条，未超预算的其他线与普通图元照画。
group,tx,ty,sx,sy,角[,透明度]…end（可嵌套；缩放→旋转→平移）；def,名…end定义，use,名[,tx,ty,sx,sy,角[,透明度]]复用；repeat:次数:条目 用$i（从0起，次数≤48，可写$inputN等表达式、0为不画，条目可为group…end块以|分隔）；如 repeat:8:circle,add(15;mul($i;10)),40,2,p2；group/use可附clip=rect(x;y;w;h)、circle(cx;cy;r)、ellipse(cx;cy;rx;ry)、path(闭合路径)。局部定义，不循环引用。
局部数值：$名，op(a;b)；${SCENE_OPS.join('/')}。noise(seed;x) 用固定整数种，随x平滑可复现，值在[0,1)，不是随机API。角度制；条件0/1，if短路。Scene只读bind.${SCENE_INPUTS[0]}..${SCENE_INPUTS[SCENE_INPUTS.length - 1]}，图形用$${SCENE_INPUTS[0]}..$${SCENE_INPUTS[SCENE_INPUTS.length - 1]}；外层Slider写祖先state，外层指标同源读取。局部params不写外层state。
params（≤${SCENE_LIMITS.params}）：名=值:最小:最大:步长:标签；handles（≤${SCENE_LIMITS.handles}）：横参名|纵参名|点名。右/下为正；两参须有可动范围，彼此及各点不重名，不用 tracks/inputN。图元与读数用$同名，拖点按步长改参，只在图内，不提交。readouts（≤${SCENE_LIMITS.readouts}）：标签|表达式|单位（单位可省）。
signals（≤${SCENE_LIMITS.signals}）：["计时|$scene_time","位置|x"]。左为同房 state 独占数值键（显式初值0、无写者）；右取同帧 $scene_time/$scene_progress（clock=on）、params 名或 let 名。同房只读：Metric.value、DataGrid 公式、无 value 绑定的 FChart 单点、纯 Text.when。不控制按钮、不赋值输入或写回 Scene，不入存档、模型请求或确认。
ink=true 按需开标注，点标注后才画，收起留痕；可撤回、清空，有复原键时也清，刷新清。只供查看，不入确认、存档或模型请求。
lens=true 点近看后才启用：单指移、双指中点缩放；方向键移、+/-缩放；双击或 0 复位，关则归全。仅改视野，与画笔互斥。
spots（≤${SCENE_LIMITS.spots}）：["参数,值,x,y,标签"]。同图一可编辑局部 params，禁 inputN/时钟/轨道/已占拖柄键。用十进制；值为唯一格点；x=0..${SCENE_LIMITS.canvasWidth}、y=0..${SCENE_LIMITS.canvasHeight}，坐标对不重，标签1..${SCENE_LIMITS.spotLabelMax}字符、可读唯一且无英文逗号。任一无效整组隐藏，原滑杆可用。图点、文字同效；近看或画笔时不抢图点击。改参可经 signals 联动 Text.when 等，不入确认或模型请求。
wipe="参名,左图标签,右图标签"：objects 恰两并列顶层 group…end，各为完整有形图；同原点/时间/变量。标签 trim 后各1..${SCENE_LIMITS.wipeLabelMax}码点，含可读字/数/符、无逗号；NFKC 后不分大小写去重；独占局部 params 0..100，步长整分100、初值落格。值为左幅占比（0全右、100全左），横拖分界或滑杆/键盘；可由 signals 同源展示。画笔/近看不移分界。
wipe/brush 固定原画布不裁边；禁 inputN/时钟/轨道/拖柄/图点；仅本地；无效不启，不入确认、存档或模型请求。
brush="左键,上键,右键,下键"：四个互异局部普通 params，左右0..${SCENE_LIMITS.canvasWidth}、上下0..${SCENE_LIMITS.canvasHeight}、步长1；整数初值左<右、上<下，不用 wipe 键。主动点框选才拖，反向也行；与标注/近看互斥；取消仅弃未完成，键盘用原滑杆，复原回初值。四参驱动图，signals 联动读数/表值/条件文字。
tracks（≤${SCENE_LIMITS.tracks}）：duration=秒(${SCENE_LIMITS.durationMin}..${SCENE_LIMITS.durationMax})，mode=${SCENE_TRACK_MODES.join('|')}，clock=on启用$scene_time/$scene_progress，cue=秒|阶段；step=秒（${SCENE_LIMITS.timeStepMin}..时长，正十进制≤3位小数），只声明一条才有手动前后步，图与读数同钟；不提交。减少动态仍可手动步进，不自动续播。名:时=值,时=值[:${SCENE_TRACK_EASES.join('|')}]，值可引用未受轨道驱动的参数及input；不引用其他轨道/时钟。默认不播放。cue=0|起始阶段 起标，随后只标真实转折；smooth/sine 连续位移或光影，hold 离散，linear 匀速。画布固定，分层；图、读数共参。
relations（≤${SCENE_LIMITS.relations}）：let 名=表达式（共享派生量）；check|说明|条件；seek|参数名|按钮文字|条件（≤${SCENE_LIMITS.seekPoints}步点）；solve|a,b|按钮文字|条件[|min或max|目标]（${SCENE_LIMITS.solveParamsMin}..${SCENE_LIMITS.solveParamsMax}个局部参数，≤${SCENE_LIMITS.solvePoints}组合，≤${SCENE_LIMITS.solveTasks}任务）。所有check共同成立；候选预演可撤销，不自动提交；缺值/预算不足不判无解或最优。
结构形：图元 {kind:"circle",cx:50,cy:40,r:{ref:"r"},fill:"p1"}；group/def 有 children；点列 [[x,y],…]。式 {ref:"r"}/{literal:2}/{op:"multiply",args:[{ref:"r"},2]}（局部值）。params={name,value,min,max,step,label}；readouts={label,expression,unit}；relations={kind:"let",name,expression} 或 {kind:"check",label,expression}，seek 加 param、solve 加 params、可加 objective:{direction,expression}；tracks={kind:"track",param,keys:[{time,value}],ease} 或 {kind:"cue",time,label}。均转上述字符串，简单优先短串。`;
const meshReference=()=>`确需绕看或改变三维形状时，Scene.props 可用 objects:[] 与 mesh3d:{vertices:[[x,y,z],…],faces:[[a,b,c,"#RRGGBB"],…],view:[水平角,俯仰角]}。Y向上，0号起索引；≤${MESH3D_LIMIT.vertices} 顶点/${MESH3D_LIMIT.faces} 个非退化三角面；坐标绝对值≤${MESH3D_LIMIT.coordinate}，view 可省，俯仰在 ±${MESH3D_LIMIT.pitch}°。封口后玩家可拖动真正透视相机；无图形支持就留静态示意。可省 deform:{control:[“显示名”,初值,最小,最大,步长],offset:[dx,dy,dz]}：0不移，其余为 Scene 数学表达式串（每轴≤${MESH3D_DEFORM_LIMIT.expression}字），只含原顶点$x/$y/$z和滑杆$p，至少一轴用$p；范围为≤${MESH3D_DEFORM_LIMIT.steps}整步（步长≥0.01），保留三角拓扑。位移长度≤原模型半径的${MESH3D_DEFORM_LIMIT.displacement*100}%，不变相机位置。和相机是两个独立动作；可选 deform.input:"input1"（接受 input1..8）由同一 Scene 的 bind.input1..8 读取同房合法数值并代替滑杆；可由一个相邻控件和读数共用，不要再添一个形变滑杆。无可用数值、超限或不能计算时保留原形。只是局部预演，不发请求、不写世界状态、不接脚本贴图。普通插图仍用 objects；未知或虚构几何标示意。`;
const special = () => [sceneReference(), meshReference(), ...detailedTypes.map(type => {
  const entry = COMPONENT_REGISTRY.find(item => item.type === type)!;
  return `${type}：${entry.description}`;
})].join('\n');
// 供给名单与注册表同源类型化：写错名、写隔离旧型（Segmented/List/Progress 等）、
// 写 Media 都是编译错误——此前名单是裸 string，写了也被 renderEgiSignatures 的
// 隔离过滤静默吃掉，名单与实际供给对不上。隔离名单新增一项，供给名单里同名项
// 自动变编译错误。防漂移断言在 tests/unique-expression-kernel.mjs。
export type SupplyType = Exclude<ComponentType, IsolatedLegacyType | 'Media'>;
export const CREATION_SUPPLY_TYPES: readonly SupplyType[] = ['Container', 'Row', 'Column', 'Grid', 'Flow', 'Stack', 'Divider', 'Spacer',
  'Text', 'Title', 'Caption', 'Label', 'Quote', 'Emphasis', 'Button', 'Input', 'Textarea', 'Radio', 'Select', 'Checkbox', 'Slider', 'Disclosure', 'Metric', 'Glyph', 'Mark', 'Motif', 'Scene'];
export const SLIM_SUPPLY_TYPES: readonly SupplyType[] = ['Container', 'Row', 'Column', 'Grid', 'Flow', 'Stack', 'Divider',
  'Text', 'Title', 'Caption', 'Label', 'Quote', 'Emphasis', 'Button', 'Input', 'Textarea', 'Radio', 'Checkbox', 'Slider',
  'Select', 'Disclosure', 'Metric', 'Gauge', 'Mark', 'Glyph', 'DataGrid', 'FChart', 'Scene'];
const CREATION_TYPES: ReadonlySet<ComponentType> = new Set(CREATION_SUPPLY_TYPES);
const SLIM_TYPES: ReadonlySet<ComponentType> = new Set(SLIM_SUPPLY_TYPES);

const isCreationAuthoringPhase = (phase: string): boolean => phase === 'character';

function expressionProtocol(phase: 'character' | 'life', density: 'full' | 'slim' = 'full'): string {
  const slim = density === 'slim';
  const staticSceneOnly = slim || phase === 'character';
  const { maxInitialBytes, maxKeysPerFence, maxKeysPerRoom, maxSubmitIntentSetItems } = activeStateLimits();
  const types = slim ? SLIM_TYPES : phase === 'character' ? CREATION_TYPES : undefined;
  const intro = slim
    ? '错误恢复：按真实签名重建，可简化构图或只给正文，不凭空补界面。'
    : '依据正式签名直接创作，自主决定形态、文案与组合。';
  // Life and recovery teach the envelope, not a preferred arrangement or action.
  // Creation needs a binding + submit example because the host has a hard contract.
  const example = phase === 'character'
    ? '{"schema":"wanshi-composition","version":1,"state":{"姓名":""},"root":{"type":"Column","children":[{"type":"Input","props":{"name":"姓名","label":"姓名"},"bind":{"value":{"state":"姓名"}}},{"type":"Button","props":{"label":"落笔","action":{"type":"submitIntent","value":"落笔定命"}}}]}}'
    : '{"schema":"wanshi-composition","version":1,"state":{},"root":{"type":"Text","props":{"text":"示意文字"}}}';
  const limits = slim ? `\n每房≤${maxKeysPerRoom}键、每围栏≤${maxKeysPerFence}键、树≤${COMPOSITION_LIMITS.maxNodes}节点、深≤${COMPOSITION_LIMITS.maxDepth}、字符串≤${COMPOSITION_LIMITS.maxString}；键不遮蔽祖先，只访问自己与祖先。${stateKeyRule}` : `\n信封 state 与 root.state 共用一房；人生节点可声明自己的 state，创角遵守上面的根状态约束。每房≤${maxKeysPerRoom}键、每围栏≤${maxKeysPerFence}键、初始房状态序列化≤${maxInitialBytes}字节；键不遮蔽祖先，读写只访问自己与祖先，旁支不可见，提交避免跨房重名。state 值为字符串/有限数/布尔/null/字符串数组，写入保持类型。${stateKeyRule}树≤${COMPOSITION_LIMITS.maxNodes}节点、深≤${COMPOSITION_LIMITS.maxDepth}、表达式深≤${COMPOSITION_LIMITS.maxExpressionDepth}、字符串≤${COMPOSITION_LIMITS.maxString}。`;
  // Authoring atoms, not preset business scenes. The same row/operation
  // relationships work in normal and diagnostic-recovery delivery.
  const bindingAtoms = `同源： Radio/Select.bind={"value":{"state":"方案"}}，条件栏 when={"op":"eq","args":[{"ref":"方案"},{"literal":"甲"}]}。Slider 写数。Metric.bind.value.expression、FChart 的 values 单点、DataGrid 的 rows 单元格也可直接放只读表达式，同用 {ref:键}/{op,args}，不做动态索引。图点有限数；表格公式值限数、布尔或明文分支，表格文案可用字面量或 if，不能抄出状态原文。普通文字绑定须从初始值起算得字符串；随条件出现的说明用 when 加字面文案。
本地记录：确需新增/删除才在同一容器的直属行用 Column.props.draftRowFields（每行最多4个空串字段），本行 Input 各独占一键，when 只引用一个独立布尔开关。原有本地按钮单独开一行、行内关自己；每行各一个、总共≤12行。重新新增清空本行；未填单列为小计，不把空值当零或允许误确认。
DataGrid：view=table/list（默认 table）；explore=true 开本地搜索、换视图、点列排序、展开行。orderBy 取可见列键，descending=true 降序。filterBy 为 columns 内一布尔列键（可逐行用公式），只保留 true，该列隐藏且须另有可见列。仅表内，不写 state、不提交。
Button.props.action：{"type":"updateLocalState","key":"步骤","value":"复核"} 切换阶段；批量试算 {"type":"updateLocalState","set":[{"key":"累计","expression":{"op":"add","args":[{"ref":"累计"},{"literal":1}]}}]}。set 限 1–${MAX_LOCAL_UPDATES} 个不同已声明数值/布尔键，统一读点击前快照、全成才写；不能改控件输入键或「行动」。需确认的有效输入保留可见；计算过的根数值用可见 Metric.bind.value.state 直接显示才回送。隐藏项、私有中间量、查看状态不是授权。
图上观察：FChart.props.kind="network"，data 行 {label,values}（values[0]=组号），labels 是「甲>乙」边表。bind={"value":{"state":"观察对象"}}，观察键独立、初值空串，不复用输入或「行动」；label 非空、无首尾空白、逐一唯一，选择写 label 不写下标。详情同源；disabled 可禁用；观察仅本地，不靠 group/slice 确认。`;
  const grammar = slim
    ? 'disabled/when 用布尔。'
    : `控件要写状态须 bind 可写属性：{"value":{"state":"键"}}；name 不自动绑定。只读计算 bind 同形 {"disabled":{"expression":{"op":"gt","args":[{"ref":"键"},{"literal":9}]}}}。表达式只接受标量，op:参数数=${ops}；数值运算用数，if 两支均求值，不可用 if 隐藏除零或非法引用。没有数组计数、动态索引、取模。when 用布尔表达式；derived 是命名表达式，规范化展开，优先直接引用状态或无歧义派生。只读宿主 bind:{"value":{"data":"${statDataRef('wealth')}"}}；repeat:"dash.items"逐项克隆，项内{data:".name"}（≤${COMPOSITION_LIMITS.maxOptions}）；树外逐项sum，multiply(数量,单价字段)逐项加权。`;
  const signatureGuide = slim
    ? `签名（+ 可有 children，* 必填，~ 可写须 bind 同类型 state；s=字符串，n=有限数，b=布尔，s/n=字符串或数，s[]=字符串数组，{a|b}=枚举；Option={value:s,label:s,disabled?:b}（value 唯一）；Column={key:s,label:s,align?:{start|center|end},width?:{auto|narrow|wide}}；DataRow=短标量字段对象。Series={label:s,values:n[]}。Option[]/string[] 每组≤${COMPOSITION_LIMITS.maxOptions}，表列≤${COMPOSITION_LIMITS.maxColumns}、行≤${COMPOSITION_LIMITS.maxRows}。Button 文案只写 props.label）：`
    : `${phase==='life' ? '编排：Text.size=sm/md/lg、weight=normal/medium/strong、textAlign=start/center/end；Title/Caption同可对齐。Metric.size=sm/md/lg区分辅助/焦点，tone=accent只强调关键。Row.align=baseline对基线，Container.gap=0..4调间距。默认随主题与阅读字号；要紧条件不缩小。能力签名仅是参考，非JSON：+ 可有children（Button至多2个Text/Glyph），*必填（字面或合法绑定），~写入绑同型state，其余在props。' : '编排原语：Text.size=sm/md/lg、weight=normal/medium/strong、textAlign=start/center/end；Title/Caption 可对齐；Metric.size=sm/md/lg 可区分辅助读数和焦点，tone=accent 只强调真正有意义的读数；Row.align=baseline 让异字号同行；Container.gap=0..4 控制边界内部节奏。没有指定时继承主题，字号随阅读设置；重要条件不缩成小字。能力签名仅是参考，不是输出语法：+ 可有 children（Button 仅 Text/Glyph，最多2）；* 必填（字面值或合法绑定）；~ 若需写入须绑同类型 state；其余字段在 props。'}s=字符串,n=有限数,b=布尔,s/n=字符串或数,s[]=字符串数组，{a|b}=枚举。Option={value:s,label:s,disabled?:b}（value 唯一）；Column={key:s,label:s,align?:{start|center|end},width?:{auto|narrow|wide}}；DataRow=短标量字段对象；Series={label:s,values:n[]}。Option[]/string[] 及 Series.values 每组≤${COMPOSITION_LIMITS.maxOptions}；表列≤${COMPOSITION_LIMITS.maxColumns}、行≤${COMPOSITION_LIMITS.maxRows}，普通 Series[]≤${COMPOSITION_LIMITS.maxSeries}。${phase==='life' ? 'Button 文案只写 props.label，children 只放 Glyph，不重复文字；组合须过校验。' : 'Button 文案只写 props.label，children 只放 Glyph，不用子 Text 重复文案。不承诺所有签名组合均合法，仍须过现有校验。'}`;
  const staticSceneGuide = !staticSceneOnly
    ? 'Scene 静态绘图：后画盖先画；例 radial(0.3;0.3;0.8;0:#ffffff;1:#87785c)。presentation=illustration 静态插图；画既定或明示假设，未知不当事实。'
    : `Scene 静态绘图：${SCENE_LIMITS.canvasWidth}×${SCENE_LIMITS.canvasHeight}，objects 后画覆盖先画。${staticSceneOnly ? 'rect,x,y,w,h,色 / circle,cx,cy,r,色 / ellipse,cx,cy,rx,ry,色 / line,x1,y1,x2,y2,色 / path,M 10 10|Q 50 0 90 10|L 90 40|Z,色 / textc,x,y,字号,色,文字。' : ''}${staticSceneOnly ? `色=#RRGGBB/p0..p7/role-ink/role-muted/role-accent/none；palette=tonal（主题明暗）或${sharedPalette.join("/")}（类别色）；` : ''}${staticSceneOnly ? 'annotation=halo衬边，legend=色|含义数组；后缀,s=描边,w=宽,o=透明度。' : ''}闭合图元填充 material(${SCENE_MATERIAL_KINDS.join('|')};#87785c;0.8;45)（强度0..1，光向角度），渐变 radial(0.3;0.3;0.8;0:#ffffff;1:#87785c)。${staticSceneOnly ? '重复结构：repeat:8:circle,add(15;mul($i;10)),40,2,role-muted（$i 从0起，≤48次）；def,名…end 定义，use,名,tx,ty,sx,sy,角 复用。局部表达式 add/sub/mul/div(a;b)、sin/cos(a)（角度制）。' : ''}${staticSceneOnly ? 'framing=content 紧贴图形，' : ''}presentation=illustration 静态插图。可描绘已确立的虚构场景及明确标为示意的形状；未知的结构、量值和证据不画成已知事实。`;
  const specialBlock = !staticSceneOnly
    ? `\n特殊编码（无需题材关键词激活）：\n${renderFChartStructuralDetail()}\n${staticSceneGuide}\n${special()}`
    : `\n${staticSceneGuide}（此供给只用静态签名，不写参数或轨道。）`;
  if (isCreationAuthoringPhase(phase)) {
    // Same registry and static drawing grammar; only phased presentation and authoring order change.
    const wizardSignatures = signatureGuide
      .replace(/Column=\{key:s,label:s,align[^\n]*?普通 Series\[\]≤\d+。/, `Option[]/string[] 每组≤${COMPOSITION_LIMITS.maxOptions}。`);
    const wireLimits = limits.replace('人生节点可声明自己的 state，创角遵守上面的根状态约束。','创角可写输入只在根。');
    const wizardGrammar = grammar.replace('{"disabled":{"expression":{"op":"gt","args":[{"ref":"键"},{"literal":9}]}}}','{"value":{"expression":{"ref":"键"}}}')
      .replace('只读计算 bind 同形','只读 Metric 计算 bind 同形');
    return `## 组合界面（wanshi-ui）
首轮及重建先交可用表单。控件与所需静态说明同一围栏；不可见计划、工具名、结算不进文案。外面的氛围文字不是必需，别挤掉表单。
canonical JSON 信封（仅示语法，字段和构图不照抄）：${example}
节点 type/id/props/bind/children/state/when/derived/repeat；props 与 bind 同级，容器才有 children，键不重。${CREATION_CONTRACT}${wireLimits}
${wizardGrammar}
${EXPRESSION_COMPOSITION}
${wizardSignatures}
${renderEgiSignatures(types,staticSceneOnly,slim,!staticSceneOnly,false)}${specialBlock}`;
  }

  return `## 组合界面（wanshi-ui${slim ? '，瘦身供给' : ''}）
${intro}
${phase === 'character' ? EXPRESSION_AUTHORITY + '\n' : ''}${EXPRESSION_COMPOSITION}
${slim ? '正文在 JSON 外；围栏夹于完整段落，独立闭合，不塞结算或后台计划。示例非推荐构图。children 闭 props、闭节点再接逗号；键不重，bind 与 props 同级。先完整交付。' : phase==='life' ? '计划、工具名、协议不露出。正文在 JSON 外；wanshi-ui 围栏独立闭合置完整段间，不塞结算，静态贴近所解释内容。重大行动待授权。示例只示信封，不规定构图、默认字段或必用界面，不照抄。children 为独立对象，闭 props 和节点再逗号，键不重；bind 与 props 同级，表达式/state 不塞 props。先交小而完整，别用长文挤掉交付。' : `内部计划、工具名和协议不进入可见内容。普通正文不放进 JSON；人生可在完整段落之间插入独立 wanshi-ui 围栏，静态呈现紧邻所解释的内容。${phase==='character' ? '创角的所有控件与必要静态呈现放入同一个提交围栏，围栏外可有小说正文。重大行动留待玩家授权。每个围栏独立闭合，避免把结算标记塞进组件。以下最小片段只说明信封语法，不代表推荐构图、默认字段或必须出现界面。不要照抄其内容。' : '重大行动待玩家授权；围栏独立闭合，不塞结算标记。示例仅示信封，不规定构图、默认字段或必须出界面，不照抄。'}每个 children 元素是完整独立对象，先闭合自己的 props 和节点，再写逗号与下一个节点；不得重复同一对象的键。绑定在节点的 bind，与 props 同级，不把表达式或 state 对象塞进 props。复杂表达先确保小而完整，再拓展，不因正文太长挤掉交付。`}
围栏 wanshi-ui 内写 canonical JSON：${example}。节点 type/id/props/bind/children/state/when/derived/repeat，参数进 props，容器才 children。${phase === 'character' ? CREATION_CONTRACT : lifeContract(maxSubmitIntentSetItems)} ${phase === 'character' ? 'Button 只用提交动作 {"type":"submitIntent","value":"落笔定命"}。' : 'Button 提交 props.action={"type":"submitIntent","value":"自拟方向"}。预演不提交。根、控件用稳定 id。只续上轮未交稿：顶层 continueFrom 为原 root.id，同根同 id/绑定/含义保留输入，不猜草稿。局部 edits 数组替代 root/state，按原 id 做 replace、remove、after 或 append（同 id 同型替换、删、后插、追加子节点）；除删除均给完整 node，新增用新 id。edits 不动 when/repeat 节点及其内部，不替换或删除包含它们的容器。改这类条件时用同根 continueFrom 重交完整 root 与初始状态，沿用仍有效的控件 id、绑定和含义，不猜旧输入。新作省略 continueFrom。'}${limits}
${grammar}
${phase === 'life' ? bindingAtoms : ''}
${signatureGuide}
${renderEgiSignatures(types,staticSceneOnly,slim,!staticSceneOnly)}
${slim ? 'Container.artifactTitle 写作品字面标题，只复制同块静态图文中的文字及表格。' : 'Container.artifactTitle：只在正文需独立带走的作品上写字面标题；同块的字面正文和正式表格可单独复制。动态字段、交互、来源注记与块外正文不复制。'}${specialBlock}`;
}

/** 本机播放不是生成或搜索；独立加入真实人生请求，创角合同不暴露。 */
export const LOCAL_MEDIA_GUIDE = `Media(kind:{audio|video},asset:{${LOCAL_AUDIO}|${LOCAL_VIDEO}},label:s,alt:s,transcript:s[])：有表达价值才与正文或其他节点组合。audio 对应 ${LOCAL_AUDIO}；video 对应 ${LOCAL_VIDEO}。玩家可自选本机已有文件，不会搜索、读取文件名、上传或自动播放；不假定文件存在。原创短声景另用 audio 与 asset=${MODEL_SCORE}，score=[[起始毫秒,时长毫秒,MIDI音高,力度,音色],…]（最多 ${SCORE_MAX_EVENTS} 音、总长 ${SCORE_MAX_MS} 毫秒，单音 100–4000 毫秒，音高 36–84，力度 .05–1，音色 ${SCORE_VOICES.join('/')}，至多 ${SCORE_MAX_OVERLAP} 音重叠）；玩家点播才合成，不是上传音频。音效可与任意相关节点组合；不写 URL、不得代替关键文字，不增加音效也完全可以。`;

/** 唯一正式供给：签名与创作知识常开，不按关键词、模式或题材切换平行协议。 */
export function egiProtocolFor(phase: 'character' | 'life'): string {
  const core = expressionProtocol(phase);
  return phase === 'life' ? `${core}\n\n${EGI_RELATION_KNOWLEDGE}` : core;
}

/** 同一内核的低密度视图：上轮失败后暂时收窄，成功后回全量，强模型不被最低兼容长期限制。 */
export function egiSlimProtocolFor(): string {
  return expressionProtocol('life', 'slim');
}
