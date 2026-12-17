// Scene 供给与生产共用的纯常量单源（2026-12-15 注册表编译提示词）。
// 此前限额/ops/枚举在提示词 sceneReference 与 sceneMath/sceneRelations/
// sceneAuthoring/sceneArt/scenePaint 各抄一份，改一处漏一处无门报警。
// 本模块无 Vue、无重依赖：提示词层（text/egiProtocol）与生产解析/渲染
// 都从这里取，改常量两边同动。语义说明（几何含义、变换顺序、作用域）
// 仍是创作知识，留在提示词文本，不在此派生。
export const SCENE_LIMITS = {
  canvasWidth: 100,
  canvasHeight: 80,
  legend: 8,
  params: 24,
  handles: 4,
  signals: 4,
  spots: 8,
  spotLabelMax: 48,
  wipeLabelMax: 24,
  traceSamples: 256,
  traceFrameSamples: 4096,
  traceFrameOps: 98304,
  readouts: 12,
  tracks: 26,
  relations: 50,
  seekPoints: 128,
  solvePoints: 512,
  solveTasks: 4,
  solveParamsMin: 2,
  solveParamsMax: 4,
  gradientStopsMin: 2,
  gradientStopsMax: 8,
  timeStepMin: 0.01,
  durationMin: 0.2,
  durationMax: 120,
  paletteSlots: 8,
} as const;

/** 局部数值 op 全集，顺序即提示词供给顺序（join 逐字不变）。 */
export const SCENE_OPS = [
  'add', 'sub', 'mul', 'div', 'min', 'max', 'sin', 'cos', 'sqrt', 'abs', 'neg',
  'eq', 'neq', 'lt', 'lte', 'gt', 'gte', 'if', 'and', 'or', 'not',
  'clamp', 'floor', 'ceil', 'round', 'mod', 'noise',
] as const;
export type SceneOp = typeof SCENE_OPS[number];

// Shared by the string evaluator, detached series plans and object-form codec.
// Caller checks the op against its whitelist before checking arity.
export function validSceneArity(op:string,n:number):boolean {
  if (['sin','cos','sqrt','abs','neg','not','floor','ceil','round'].includes(op)) return n===1;
  if (['div','eq','neq','lt','lte','gt','gte','mod','noise'].includes(op)) return n===2;
  if (op==='if'||op==='clamp') return n===3;
  return op==='and'||op==='or' ? n>=2 : n>=1;
}

/** 两套运算词互通的别名：外层长名 → Scene 短名，解析层接住不逼模型记。 */
export const SCENE_OP_ALIASES: Readonly<Record<string, SceneOp>> = {
  subtract: 'sub', minus: 'sub', multiply: 'mul', times: 'mul', divide: 'div', plus: 'add',
};

export const SCENE_INPUTS = ['input1', 'input2', 'input3', 'input4', 'input5', 'input6', 'input7', 'input8'] as const;
export const SCENE_LEGEND_MARKS = ['dot', 'line', 'dash', 'ring'] as const;
export const SCENE_TRACK_MODES = ['record', 'explain', 'hypothesis'] as const;
export const SCENE_TRACK_EASES = ['linear', 'smooth', 'hold', 'in', 'out', 'sine'] as const;
export const SCENE_MATERIAL_KINDS = ['matte', 'ceramic', 'metal', 'frost', 'glow', 'shadow'] as const;
export const SCENE_COLOR_ROLE_NAMES = [
  'role-ink', 'role-muted', 'role-accent', 'role-paper',
  'role-surface', 'role-positive', 'role-warning', 'role-negative',
] as const;
