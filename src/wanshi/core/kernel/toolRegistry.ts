// 工具注册表（内核借鉴落地 · 批 A，v1.3.57）
// ── 来源与口径 ──
// 1. DeepSeek Harness（MIT，packages/core/tools/src/{index,contracts,schema}.ts）：
// 注册是 effect（register 写层）、模型可见 ⟺ 可记日志、作用域分层（全局 + 每局，
// restrict 取交集、作用域注册遮蔽全局）、resolve() 每步求值一次并冻结成 ResolvedToolSet、
// ToolGuard 单调否决（只否决、不许可）、schema 白名单投影（只发 name / description /
// parameters，output / execute / timeoutMs 永不发给模型）、保留名与空过滤器报错。
// 借用的设计已在 public/licenses/deepseek/ 归属（LICENSE 原样复制 + NOTICE）。
// v1.3.87 读工具输出契约：DSH ToolOutputDefinition（schema + render）与
// ToolOutputError（INVALID_TOOL_OUTPUT，带 violations）落到本游戏——读写共用
// outputSchema，读路径校验通过后才 render 给模型。设计移植，不逐字抄 DSH。
// 2. OpenAI Codex 桌面端（Apache-2.0，codex-rs/protocol/src/config_types.rs、
// codex-rs/tools/src/tool_executor.rs）：工具三档曝光 Direct / Deferred / Hidden——
// Direct 只在紧凑清单里列名与权限范围、完整 schema 靠 tool_search 按需拉取（唯独
// tool_search 是搜的入口、永远常驻）；Deferred 不在清单里、靠 tool_search 按需拉取；
// Hidden 不给模型看、但在 dispatch 表里，按名查 runtime，与曝光无关。Code Mode 两档
// 本游戏没有，不搬。
// ── 本文件管什么 ──
// 26 个工具的定义（spec + 曝光 + 阶段 + 处理函数）与准入（作用域、阶段、已加载、
// isAvailable、when），以及发给模型的 schema 投影与 tool_search 的匹配。
// 不管什么：执行守卫（TOOL_GUARDS / guardTool）在 tools.ts；分发（execTool）与
// 写前草稿（stageWrite）在 tools.ts；守卫只否决、不许可（项目 house rule：执行层拦才算拦）。
// ── 作用域键 ──
// 作用域 = 一局游戏，按题材 id 区分。修仙题材没有作用域层（全局层即全量）；
// 非修仙题材有一层作用域：genreTools 限制 + read_components / read_world_logic 两处
// 影子定义（题材适配）。作用域层在首次用到该题材时建（懒建），建好后缓存。
// ── 步前冻结 ──
// resolve() 在每圈发请求前求值一次：阶段、曝光、已加载、isAvailable、when 全部
// 当时定死，返回冻结的 ResolvedToolSet。步中 tool_search 新加进 loadedNames 的工具，
// 本步的冻结集里没有，下一圈重新 resolve 才进请求；但执行不限于冻结集——
// 管线收到清单外的调用时按注册表 + 阶段权限自动加载、当圈执行（v1.3.68），
// 冻结集只决定请求里带什么，不再决定能不能调。

import { detectConflicts, detectAnomalies, renderPendingConflict} from '../factCheck';
import { drawUniform } from '../random/draw';
import { searchEvents, renderSearchLine} from '../eventSearch';
import { booksFor, COMPONENT_SECTIONS, PLOT_SECTIONS, STORY_SECTIONS, WORLD_LOGIC_SECTIONS, chronicleLines} from '../prompt';
import { browseUnits } from '../sectionSplitter';
import { readDirectorHandoff} from '../directorHandoff';
import { ensureTujian, upsertLadder, parseGrade, TUJIAN_CATEGORIES, TUJIAN_MAX_ENTRIES, archiveEntry, deleteStatus, deleteTask, type TujianGrade, type TujianEntry} from '../tujian';
import { applyWorldSchemaPatch, resolveCategoryForKind } from '../worldSchema';
import { CHARACTER_CORE_LABELS, mergeCharacterCore} from '../tujian';
import { ensureInspirations, addInspiration, markInspirationUsed, listInspirations, INSPIRATION_MAX_ENTRIES} from '../inspiration';
import { reactive, toRaw} from 'vue';
import { activeApi, activeSlot, isSiliconFlowImageUrl, saveState} from '../storage';
import { collectUsedNames, generateNames, NAME_KINDS, NAME_STYLES, type NameGender, type NameKind, type NameStyle } from '../nameGenerator';
import { autoImageEnabled } from '../autoImage';
import { readCharacter} from '../character';
import { protagonistEntry, protagonistName, qualifiesForImage} from '../imageEligibility';
import { appendEvent, EVENT_KINDS, closeEvent, voidEvent, correctEvent, eventEntitiesText } from '../eventLog';
import { modelHistoryText } from './proseFraming';
import { hookEventSummary, readHookSummary} from '../hookWorklist';
import { buildGcContext} from '../gc';
import { currentWorld} from '../timeline';
import { getGenre, isXianxia, GENRES, type GenreId} from '../../text/genres';
import { BASE_STATS } from '../../text/statsMeta';
import { getIdentityPool } from '../../text/identityPools';
import { getSkill, skillNames, renderSkillBody } from './skills';
import { getContextRemainingText } from './contextRemaining';
import { playerInputOf, roundPairs } from '../historySummary';
import { isReadLinkReady, isSearchReady, runReadLink, runWebSearch } from '../externalProviders';
import { MAX_MODEL_PLAN_ITEMS, type ModelPlanItem, type ModelPlanStatus } from './plan';
import type { GameState} from '../../types';

/* ═══════════ 注册表类型 ═══════════ */

export type JsonSchema = Readonly<{ [keyword: string]: unknown}>;
export type OutputSchema = Readonly<{ type: 'string'; pattern?: string; minLength?: number}>;
export type WriteResult = { receipt: string; error?: never} | { error: string; receipt?: never};
export type WriteHandler = (state: GameState, args: Record<string, unknown>) => WriteResult;

/** 三档曝光（Codex ToolExposureSurface，Code Mode 两档不搬）：direct 只在紧凑清单里列名与
权限范围、完整 schema 须加载后才进请求（搜到或直接调过；tool_search 除外、永远常驻）；deferred 不在清单里、靠
tool_search 按需拉取（直接按名调也行）；hidden 不给模型看、也不进清单，只在 dispatch 表里。 */
export type ToolExposure = 'direct' | 'deferred' | 'hidden';

/** 发给模型的 spec（DSH ToolSchema 白名单）：只含描述与参数。output / execute /
timeoutMs / writes 永不进这个对象，也永不发给模型。 */
export type ToolSpec = Readonly<{ description: string; parameters: JsonSchema}>;

/** 处理函数上下文：name 是被调工具自己的名字（读手册类工具共用一个处理函数时靠它查册）；
loadedNames 是 tool_search 当时往里加的集合（仅 tool_search 用）。
deferContext / concludeTurn 是 DSH ToolRunContext 的同步版（v1.3.93，第 11 项）：
前者把一句话随本次结果带到下一请求（只在结果之后追加，不插队），后者让成功结果
到此为止、本轮收尾（失败结果上不生效；是否收尾由管线在成功时才认）。 */
export interface ToolHandlerContext {
  readonly name: string;
  readonly loadedNames?: Set<string>;
  deferContext(text: string): void;
  concludeTurn(): void;
  /** W-C1-W2C-A：处理函数交出随机抽取结果（目前只有 opening_draw 的 RandomOutcome），
   * 由 runToolBody 收进执行结果、供调用方拼 random.commit 批；可选——直接调处理函数
   * 的旧路没有这个通道时直接跳过，不抛错。 */
  recordRandomOutcome?(outcome: unknown): void;
}

/** 步时准入上下文（DSH ToolActivationContext 的同步版：本游戏的 when 都是同步判断，
resolve() 保持同步，engine.ts 不用改成 await）。 */
export interface ToolActivationContext {
  readonly phase?: GameState['phase'];
  readonly loadedNames?: ReadonlySet<string>;
}

export type ToolHandler = (st: GameState, args: Record<string, unknown>, ctx: ToolHandlerContext) => string | WriteResult;

/** 一条注册（DSH ToolDefinition 的三字段 + 本游戏的执行字段）：
name / spec / exposure 是注册的三字段；handler 是执行（execute）；outputSchema 是
读写共用的回执契约（output.schema：写工具用 pattern，读工具用 minLength）；
outputRender 是读路径的投影（output.render，默认恒等）；writes 是写工具的落账面；
scope 是紧凑清单里的一句权限范围；phases 是阶段权限；
isAvailable 是接口配置类准入；timeoutMs 预留给批 B 的执行管线（永不发给模型）；
when 是步时条件（DSH 的 when，resolve() 每步求值一次）。 */
export interface ToolRegistration {
  readonly name: string;
  readonly spec: ToolSpec;
  readonly exposure: ToolExposure;
  readonly handler: ToolHandler;
  readonly phases: readonly GameState['phase'][];
  readonly outputSchema?: OutputSchema;
  /** 读路径投影（DSH output.render）：校验通过后把返回值转成模型可读的回执。不声明即恒等。写工具不声明。 */
  readonly outputRender?: (args: Record<string, unknown>, value: string) => string;
  readonly writes?: 'events' | 'tujian' | 'both' | 'inspirations' | 'cultivation' | 'plan' | 'opening';
  /** 紧凑清单里的一句权限范围（只读/写到哪 + 关键约束）；阶段由 phases 字段另行派生。未填时按 writes/phases 兜底。 */
  readonly scope?: string;
  readonly isAvailable?: () => boolean;
  readonly timeoutMs?: number;
  readonly when?: (ctx: ToolActivationContext) => boolean;
}

/** 限制（DSH ToolRestriction）：allow 与 deny 可并存；多条限制取交集（allow 越加越窄，
deny 逐条排除）。空过滤器直接报错；引用未注册的名字直接报错。 */
export interface ToolRestriction {
  readonly allow?: readonly string[];
  readonly deny?: readonly string[];
}

/** 作用域键 = 题材 id（每局一个作用域）；undefined = 全局层。 */
export type ToolScopeKey = GenreId;

export interface ResolveOptions {
  readonly scope?: ToolScopeKey;
  readonly phase?: GameState['phase'];
  readonly loadedNames?: ReadonlySet<string>;
}

/** 步前冻结的工具集（DSH ResolvedToolSet）：resolve() 当时求值一次并冻结；步中新增的
工具不在里面；dispose() 后 view() 为空、executable() 查不到。 */
export interface ResolvedToolSet {
  readonly scope: ToolScopeKey | undefined;
  readonly names: ReadonlySet<string>;
  readonly disposed: boolean;
  registrations(): readonly ToolRegistration[];
  has(name: string): boolean;
  executable(name: string): ToolRegistration | undefined;
  view(scope?: ToolScopeKey): ReadonlyMap<string, ToolRegistration>;
  dispose(): void;
}

/** 保留名（DSH run_code 的防呆规则：这个名字一旦被注册，就意味着冒充代码执行能力；
本游戏没有代码执行，任何工具都不许叫这个名字）。 */
export const RESERVED_TOOL_NAMES: ReadonlySet<string> = new Set(['run_code']);

/** 非修仙题材可见的工具（作用域限制的 allow 表）。不在表里的 4 个——read_story、
read_plot、opening_draw、tj_generate_image——是非修仙局不提供的。 */
export const TOOL_SEARCH_NAME = 'tool_search';

export const genreTools = new Set(['read_world_logic', 'read_chronicle', 'read_history', 'read_cleanup', 'ev_query', 'ev_conflict', 'ev_record', 'ev_close', 'ev_revise', 'world_define_schema', 'tj_upsert_ladder', 'tj_upsert_entry', 'tj_upsert_state', 'tj_delete', 'inspire_list', 'inspire', 'read_components', 'read_skill', 'plan_update', 'get_context_remaining', 'web_search', 'read_link', 'gen_name', TOOL_SEARCH_NAME]);


function applyRestrictions(map: Map<string, ToolRegistration>, restrictions: readonly ToolRestriction[]): Map<string, ToolRegistration> {
  let out = map;
  for (const restriction of restrictions) {
    if (restriction.allow!== undefined) {
      const allowed = new Set(restriction.allow);
      out = new Map([...out].filter(([name]) => allowed.has(name)));
    }
    if (restriction.deny!== undefined) {
      out = new Map(out);
      for (const name of restriction.deny) out.delete(name);
    }
  }
  return out;
}

function createResolvedToolSet(scope: ToolScopeKey | undefined, admitted: readonly ToolRegistration[]): ResolvedToolSet {
  const frozen = Object.freeze([...admitted]);
  const byName = new Map(frozen.map(reg => [reg.name, reg]));
  let disposed = false;
  return {
    scope,
    names: new Set(frozen.map(reg => reg.name)),
    get disposed() { return disposed;},
    registrations() { return disposed? []: frozen;},
    has(name: string) { return!disposed && byName.has(name);},
    executable(name: string) { return disposed? undefined: byName.get(name);},
    view(requestedScope?: ToolScopeKey) {
      if (disposed) return new Map();
      if (requestedScope!== undefined && requestedScope!== scope) return new Map();
      return new Map(byName);
    },
    dispose() { disposed = true;},
  };
}

/* ═══════════ 注册表 ═══════════ */

/**
* 工具注册表（DSH ToolsService 的改写：作用域分层 + restrict 交集 + 步前冻结）。
* 全局层放 23 个游戏工具；每局一个作用域层（题材），作用域注册遮蔽全局、限制取交集。
* 同一层里重名注册直接报错；保留名不可注册；restrict 必须带作用域、空过滤器报错、
* 引用未注册名报错——这三条是防呆，不静默放行。
*/
export class ToolRegistry {
  private readonly globalTools = new Map<string, ToolRegistration>();
  private readonly globalRestrictions: ToolRestriction[] = [];
  private readonly scopeLayers = new Map<ToolScopeKey, { tools: Map<string, ToolRegistration>; restrictions: ToolRestriction[]}>();
  private readonly genreScopesBuilt = new Set<ToolScopeKey>();

  register(registration: ToolRegistration, scope?: ToolScopeKey): void {
    if (RESERVED_TOOL_NAMES.has(registration.name)) {
      throw new Error(`工具名 ${registration.name} 是保留名，不可注册。`);
    }
    if (scope === undefined) {
      if (this.globalTools.has(registration.name)) throw new Error(`工具 ${registration.name} 已在全局层注册。`);
      this.globalTools.set(registration.name, registration);
      return;
    }
    let layer = this.scopeLayers.get(scope);
    if (!layer) { layer = { tools: new Map(), restrictions: []}; this.scopeLayers.set(scope, layer);}
    if (layer.tools.has(registration.name)) throw new Error(`工具 ${registration.name} 已在作用域 ${scope} 注册。`);
    layer.tools.set(registration.name, registration);
  }

  /** 注销（测试用：探针工具注册后要清掉，不然全局层多出工具，别的测试文件看到的 view 数量就变了。
   * bun 的模块缓存是跨测试文件共享的，注册会污染别的文件——kernelConcludeDefer 的两个探针
   * 就是这么把 xianxia view 从 23 顶到 25 的。生产代码不调这个方法。 */
  unregister(name: string, scope?: ToolScopeKey): boolean {
    if (scope === undefined) return this.globalTools.delete(name);
    const layer = this.scopeLayers.get(scope);
    return layer ? layer.tools.delete(name) : false;
  }

  /** restrict 必须带作用域（DSH：不带作用域的限制会误伤所有局）；空过滤器、空 allow/deny、
  引用未注册名都直接报错。限制不立即改定义，只在 view() / resolve() 时生效、取交集。 */
  restrict(filter: ToolRestriction, scope: ToolScopeKey): void {
    if (!filter || (filter.allow === undefined && filter.deny === undefined)) {
      throw new Error('restrict 需要 allow 或 deny，空过滤器不允许。');
    }
    if (filter.allow!== undefined && filter.allow.length === 0) throw new Error('restrict 的 allow 为空，不允许。');
    if (filter.deny!== undefined && filter.deny.length === 0) throw new Error('restrict 的 deny 为空，不允许。');
    for (const name of [...(filter.allow?? []),...(filter.deny?? [])]) {
      if (!this.globalTools.has(name)) throw new Error(`restrict 引用了未注册的工具：${name}。`);
    }
    let layer = this.scopeLayers.get(scope);
    if (!layer) { layer = { tools: new Map(), restrictions: []}; this.scopeLayers.set(scope, layer);}
    layer.restrictions.push(filter);
  }

  /** 作用域视图（DSH view）：全局层 → 全局限 → 作用域限制（交集）→ 作用域注册（遮蔽全局）。
  只做定义层面的可见性，不管阶段、已加载、isAvailable（那是 resolve() 步时做的事）。 */
  view(scope?: ToolScopeKey): ReadonlyMap<string, ToolRegistration> {
    let map = applyRestrictions(new Map(this.globalTools), this.globalRestrictions);
    if (scope === undefined) return map;
    this.ensureGenreScope(scope);
    const layer = this.scopeLayers.get(scope);
    if (!layer) return map;
    map = applyRestrictions(map, layer.restrictions);
    for (const [name, reg] of layer.tools) map.set(name, reg);
    return map;
  }

  get(name: string, scope?: ToolScopeKey): ToolRegistration | undefined {
    return this.view(scope).get(name);
  }

  /** 步前冻结（DSH resolve）：在视图上按步时条件求值一次——阶段、曝光（direct 与 deferred
  都须已加载，direct 只在紧凑清单里列名与权限范围、完整 schema 不进请求；唯独 tool_search
  是搜的入口、永远常驻；hidden 永不进清单）、isAvailable、when——结果冻结成 ResolvedToolSet。
  步中新增的工具（tool_search 刚加进 loadedNames 的）不在本次冻结集里，下一圈重新 resolve 才生效。 */
  resolve(options: ResolveOptions = {}): ResolvedToolSet {
    const { scope, phase, loadedNames} = options;
    const admitted: ToolRegistration[] = [];
    for (const reg of this.view(scope).values()) {
      if (phase!== undefined &&!reg.phases.includes(phase)) continue;
      if (reg.exposure === 'hidden') continue;
      if (reg.name !== TOOL_SEARCH_NAME && (reg.exposure === 'deferred' || reg.exposure === 'direct') &&!loadedNames?.has(reg.name)) continue;
      if (reg.isAvailable!== undefined &&!reg.isAvailable()) continue;
      if (reg.when!== undefined &&!reg.when({ phase, loadedNames})) continue;
      admitted.push(reg);
    }
    return createResolvedToolSet(scope, admitted);
  }

  /** 执行准入（DSH executable）：只有冻结集里的工具才能按名查到定义；步中新增的、已 dispose
  的、作用域不对的，一律查不到。注意：这是注册表层的冻结集查询，不是执行关卡——
  引擎管线收到清单外的调用时按注册表 + 阶段权限自动加载（v1.3.68），不走这里。 */
  executable(name: string, scope: ToolScopeKey | undefined, toolSet: ResolvedToolSet): ToolRegistration | undefined {
    if (toolSet.disposed) return undefined;
    if (toolSet.scope!== scope) return undefined;
    return toolSet.executable(name);
  }

  definitions(scope?: ToolScopeKey): readonly ToolRegistration[] {
    return [...this.view(scope).values()];
  }

  /** 发给模型的 schema（DSH projectToolSchema 白名单投影）：只发 name / description /
  parameters；handler / outputSchema / timeoutMs / writes 永不出现。toolSet 不传时
  投影整个视图（只用于调试/对照，不发给模型）。 */
  schemas(scope?: ToolScopeKey, toolSet?: ResolvedToolSet): ReadonlyArray<{ type: 'function'; function: { name: string; description: string; parameters: JsonSchema}}> {
    const regs = toolSet? toolSet.registrations(): this.definitions(scope);
    return regs.map(reg => ({
          type: 'function' as const,
          function: { name: reg.name, description: reg.spec.description, parameters: reg.spec.parameters},
        }));
  }

  /** tool_search 的匹配（原 searchTools 的逻辑原样搬进来）：分词匹配（先整串命中，再按词命中，
  单字词不参与分词匹配），只匹配 deferred 与 direct（除 tool_search 本身）且未加载、阶段允许、isAvailable 的工具；
  命中的名字写进 loadedNames（后续请求生效），返回匹配的注册（注册表顺序）。 */
  search(query: unknown, options: { scope?: ToolScopeKey; phase?: GameState['phase']; loadedNames?: Set<string>}): ToolRegistration[] {
    const { scope, phase, loadedNames} = options;
    const term = typeof query === 'string'? query.trim().toLowerCase(): '';
    if (!term) return [];
    const tokens = term.split(/[\s\u3000,，、；;|｜/]+/).filter(t => t.length >= 2);
    const hit = (reg: ToolRegistration) => {
      const name = reg.name.toLowerCase();
      const desc = reg.spec.description.toLowerCase();
      if (name.includes(term) || desc.includes(term)) return true;
      return tokens.some(t => name.includes(t) || desc.includes(t));
    };
    const matches = [...this.view(scope).values()].filter(reg =>
      (phase === undefined || reg.phases.includes(phase))
      && (reg.exposure === 'deferred' || reg.exposure === 'direct') && reg.name !== TOOL_SEARCH_NAME &&!loadedNames?.has(reg.name)
      && (reg.isAvailable?.()?? true)
      && hit(reg));
    for (const match of matches) loadedNames?.add(match.name);
    return matches;
  }

  /** 非修仙题材的作用域层（懒建，建好缓存）：genreTools 限制 + read_components /
  read_world_logic 两处影子定义（题材适配，原 toolForGenre 的逻辑）。
  全局层还没注册齐游戏工具时不建（空注册表/测试注册表不建，避免 restrict 校验未注册名而抛错），下次再试。 */
  private ensureGenreScope(scope: ToolScopeKey): void {
    if (this.genreScopesBuilt.has(scope)) return;
    if (isXianxia(scope) ||!Object.hasOwn(GENRES, scope)) { this.genreScopesBuilt.add(scope); return;}
    if (![...genreTools].every(name => this.globalTools.has(name))) return;
    const genre = scope;
    this.restrict({ allow: [...genreTools]}, scope);
    const components = this.globalTools.get('read_components');
    if (components) {
      this.register({
          ...components,
          spec: {
            description: '【按需查阅】读取《导演合同参考手册》（v2.0.1 全文，导演合同的完整参考版）。写到哪条规矩拿不准时查阅，结果随本次正文生成的工具回执提供。',
            parameters: { type: 'object', properties: { section: { type: 'string', enum: ['导演合同参考手册']}}, required: ['section']},
          },
        }, scope);
    }
    const worldLogic = this.globalTools.get('read_world_logic');
    if (worldLogic) {
      this.register({
          ...worldLogic,
          spec: {
            description: '查阅本局题材的世界规则、人物所知和时间代价。',
            parameters: { type: 'object', properties: { section: { type: 'string', enum: Object.keys(booksFor(genre).read_world_logic)}, category: { type: 'string', description: '类名；只对“术语表”章有效，填了给该类下的词条名列表'}, term: { type: 'string', description: '词条名；只对“术语表”章有效，填了给该条全文，填了找不到也给整章并注明'}}, required: ['section']},
        },
      }, scope);
  }
  this.genreScopesBuilt.add(scope);
}
}

/** DSH ToolOutputError：工具返回值违反声明的输出契约。violations 按校验顺序。 */
export class ToolOutputError extends Error {
  readonly code = 'INVALID_TOOL_OUTPUT' as const;
  readonly violations: string[];

  constructor(toolName: string, violations: string[]) {
    super(`tool "${toolName}" returned invalid output: ${violations.join('; ')}`);
    this.name = 'ToolOutputError';
    this.violations = violations;
  }
}

/**
 * 读写共用的回执校验（DSH output.schema 落到本游戏的三条）。空清单 = 通过；
 * 违规时抛 ToolOutputError，顺序固定：不是字符串、短于 minLength、pattern 不匹配。
 */
export function validateToolOutput(name: string, schema: OutputSchema | undefined, value: unknown): string[] {
  if (!schema) return [];
  const violations: string[] = [];
  if (typeof value !== 'string') {
    violations.push(`返回值不是字符串（实际类型：${typeof value}）`);
  } else {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      violations.push(`返回值为空（要求至少 ${schema.minLength} 字）`);
    }
    if (schema.pattern !== undefined && !new RegExp(schema.pattern, 'u').test(value)) {
      violations.push('返回值不符合声明的格式');
    }
  }
  if (violations.length) throw new ToolOutputError(name, violations);
  return violations;
}

/* ═══════════ 旧形状兼容视图（tools.ts 与测试继续用这套名字） ═══════════ */

/** 旧 ToolDefinition 形状：tests 与 tools.ts 的守卫仍按它读（defer_loading / input_schema）。
新注册是规范形状；这里只做派生视图，不另存一份定义。 */
export type ToolDefinition = {
  name: string;
  description: string;
  input_schema: JsonSchema;
  output_schema?: OutputSchema;
  isAvailable?: () => boolean;
} & ({ defer_loading: false; hidden?: true} | { defer_loading: true; hidden?: never});

export function toLegacyDefinition(reg: ToolRegistration): ToolDefinition {
  const base = {
    name: reg.name,
    description: reg.spec.description,
    input_schema: reg.spec.parameters,
    ...(reg.outputSchema? { output_schema: reg.outputSchema}: {}),
    ...(reg.isAvailable? { isAvailable: reg.isAvailable}: {}),
  };
  return reg.exposure === 'deferred'
  ? {...base, defer_loading: true}
  : {...base, defer_loading: false,...(reg.exposure === 'hidden'? { hidden: true}: {})};
}

export function createToolsJson(definitions: readonly ToolDefinition[]) {
  // 白名单：只发 name / description / parameters。output_schema（读写契约）不进模型。
  return definitions.map(({ name, description, input_schema}) => ({
        type: 'function' as const,
        function: { name, description, parameters: input_schema},
      }));
}

/* ═══════════ 处理函数（从 tools.ts 原样搬进注册表；行为不变） ═══════════ */

/** 相似名分级：把双向子串命中拆成近名（字数差 ≤1，真拦）与远名（字数差 ≥2，提示放行）。
对齐 findSimilarEntries 的命中口径，但保留命中对的字数差用于分级。 */
function classifySimilar(reg: ReturnType<typeof ensureTujian>, name: string, aliases: string[] = []): { near: string[]; far: string[]} {
  const terms = [name,...aliases].map(t => t.trim()).filter(Boolean);
  const near: string[] = [], far: string[] = [];
  for (const e of Object.values(reg.entries)) {
    if (e.name === name) continue;
    const bag = [e.name,...(e.aliases || [])];
    let best = Infinity;
    for (const t of terms) for (const x of bag) {
      if (x === t || x.indexOf(t) >= 0 || t.indexOf(x) >= 0) best = Math.min(best, Math.abs(x.length - t.length));
    }
    if (best === Infinity) continue;
    (best <= 1? near: far).push(e.name);
  }
  return { near, far};
}

/* —— 事件生命周期工具（从记忆系统线移植）：校验全部在 core/eventLog.ts —— */
function evClose(st: GameState, args: Record<string, unknown>): WriteResult {
  const id = String(args.id || '').trim();
  if (!id) return { error: '缺少事件 id，未操作'};
  const r = closeEvent(st, id, typeof args.note === 'string'? args.note: undefined);
  if (!r.ok) return { error: '关闭失败：' + (r.reason || '未知原因')};
  return { receipt: (r.deduped? '该事件已是关闭态：': '已关闭：') + r.event!.id + ' ' + r.event!.summary};
}
function evVoid(st: GameState, args: Record<string, unknown>): WriteResult {
  const id = String(args.id || '').trim();
  const reason = String(args.reason || '').trim();
  if (!id) return { error: '缺少事件 id，未操作'};
  if (!reason) return { error: '作废必须给出原因（保留追溯），未操作'};
  const r = voidEvent(st, id, reason);
  if (!r.ok) return { error: '作废失败：' + (r.reason || '未知原因')};
  return { receipt: (r.deduped? '该事件已作废过：': '已作废：') + r.event!.id + ' ' + r.event!.summary + '（' + (r.event!.voidReason || '') + '）'};
}
function evCorrect(st: GameState, args: Record<string, unknown>): WriteResult {
  const id = String(args.id || '').trim();
  if (!id) return { error: '缺少原事件 id，未操作'};
  const r = correctEvent(st, id, { kind: args.kind, summary: args.summary, entities: args.entities, importance: args.importance, reason: typeof args.reason === 'string'? args.reason: undefined});
  if (!r.ok) return { error: '修订失败：' + (r.reason || '未知原因')};
  return { receipt: '已修订：' + r.event!.id + ' → ' + r.revised!.id + '（原记录已作废并保留追溯；新事实：' + r.revised!.summary + '）'};
}
// v1.3.16 档二：ev_void + ev_correct → ev_revise（显式 action 枚举；原两个函数保留为内部实现）
function evRevise(st: GameState, args: Record<string, unknown>): WriteResult {
  if (args.action === '作废') return evVoid(st, args);
  if (args.action === '修订') return evCorrect(st, args);
  return { error: 'action 必须是：作废/修订。'};
}
function evConflict(st: GameState): string {
  const report = detectConflicts(st);
  const anomalies = detectAnomalies(st);
  if (!report.pending.length &&!report.hints.length &&!anomalies.length) return '事实冲突核查：当前无待确认冲突。';
  const lines = ['事实冲突核查：待确认 ' + report.pending.length + ' 处，提示 ' + report.hints.length + ' 条，异常 ' + anomalies.length + ' 项。'];
  lines.push(...report.pending.map(renderPendingConflict));
  for (const a of anomalies) lines.push('- 异常[' + a.code + '/' + a.confidence + '] ' + a.subject + '：' + a.detail);
  for (const h of report.hints) lines.push('- 提示：' + h);
  return lines.join('\n');
}

/* —— 剧情事件：AI 主动记录与历史查询（EVENT-04）——
写入复用 appendEvent 单一通道（幂等键 + 实体合并 + 容量裁剪）；消息顺序取 st.messages.length，
与解析器 ctxTurn 的 A03 口径一致。回执不进 onNotice（后台记忆操作，不弹提示）。
事件类型标签与实体别名展开复用 core/eventLog.ts（EVENT-05 注入共用同一实现）。 */

function evRecord(st: GameState, args: Record<string, unknown>): WriteResult {
  // source/turn 由本地强制注入，不采信 AI 报值；其余字段交 normalizeEvent 校验与补齐
  const a = {...args};
  if (typeof a.summary === 'string' && a.summary.includes('\n【钩子工作单】')) return { error: '事件未记录：工作单必须通过 hook 参数登记。'};
  let fact: string | undefined;
  if (a.hook!== undefined) {
    fact = typeof a.summary === 'string'? a.summary.trim(): '';
    if (a.kind!== 'foreshadow') return { error: '事件未记录：hook 只用于 foreshadow。'};
    const res = hookEventSummary(st, fact, a.hook);
    if (!res.ok) return { error: '事件未记录：' + res.reason + '。'};
    a.summary = res.summary;
    a.importance = 3;
  }
  const r = appendEvent(st, {...a, source: 'ai', turn: st.messages.length});
  if (!r.ok) {
    return { error: '事件未记录：' + (r.reason || '参数不合法')};
  }
  const e = r.event!;
  return { receipt: (r.deduped? '已记过，未重复：': '已记：') + (fact?? e.summary) + eventEntitiesText(e)
    + (fact? `（${e.id}；本轮正文完成后才计入工作单）`: '')};
}

function evQuery(st: GameState, args: Record<string, unknown>): string {
  const events = st.eventLog && Array.isArray(st.eventLog.events)? st.eventLog.events: [];
  if (!events.length) return '剧情事件为空：尚无已记录事件';
  const q = args as Record<string, unknown>;
  const id = typeof q.event_id === 'string'? q.event_id.trim(): '';
  const res = searchEvents(st, {
      event_id: id || undefined,
      entities: Array.isArray(q.entities)? q.entities.map(x => String(x).trim()).filter(Boolean): undefined,
      entity_type: typeof q.entity_type === 'string'? q.entity_type as never: undefined,
      entity_mode: q.entity_mode === 'all'? 'all': 'any',
      kinds: Array.isArray(q.kinds)? q.kinds as never: undefined,
      kind: typeof q.kind === 'string'? q.kind as never: undefined,
      keyword: typeof q.keyword === 'string'? q.keyword.trim(): undefined,
      turn_from: typeof q.turn_from === 'number'? q.turn_from: undefined,
      turn_to: typeof q.turn_to === 'number'? q.turn_to: undefined,
      min_importance: q.min_importance === 1 || q.min_importance === 2 || q.min_importance === 3? q.min_importance: undefined,
      status: (q.status === 'void' || q.status === 'closed' || q.status === 'active' || q.status === 'all')? q.status: (q.with_void === true? 'all': undefined),
      limit: typeof q.limit === 'number' && isFinite(q.limit)? Math.max(1, Math.min(50, Math.floor(q.limit))): 20,
      sort: q.sort === 'turn'? 'turn': 'relevance',
    });
  // 提取强化：有筛选条件的查询才算「被提取」，空条件全量查不刷次数。
  // W-C1-W2C-A：增量只在查询成功（有结果）后才记——查无结果不留计数；
  // 且只改处理函数收到的草稿对象（经 stageWrite 隔离），回执校验通过、commit 后
  // 才落到已提交状态，不再像以前那样在校验前直接改 live state。
  if (!res.total) return '没有符合条件的剧情事件' + (res.trimmed ? '（另有 ' + res.trimmed + ' 条早期事件已超容量裁剪、不在册）' : '');
  if (id || (Array.isArray(q.entities) && q.entities.length) || q.kind || (Array.isArray(q.kinds) && q.kinds.length) || q.keyword || q.min_importance) {
    for (const it of res.items) it.event.extracts = (it.event.extracts || 0) + 1;
  }
  const isTurn = q.sort === 'turn';
  const sortMode = isTurn? '按消息顺序': '按相关度排序';
  const head = '符合条件的剧情事件共 ' + res.total + ' 条'
  + (res.truncated? '，显示' + (isTurn? '最近 ': '前 ') + res.items.length + ' 条': '')
  + '（' + sortMode + '；行首为事件 id，可用于 ev_close / ev_revise）：';
  const lines = res.items.map(item => {
      const line = renderSearchLine(item, id? Infinity: 80);
      const trigger = id && readHookSummary(item.event.summary).update?.trigger;
      return trigger? `${line}｜下个条件：${trigger}`: line;
    });
  const foot = (res.longHidden? '\n另有 ' + res.longHidden + ' 条〔长期〕重要事件未显示（受 limit 限制），可用 min_importance:3 查看长期事实': '')
    + (res.trimmed? '\n另有 ' + res.trimmed + ' 条早期事件已超容量裁剪、不在册，勿当未发生': '');
  return head + '\n' + lines.join('\n') + foot;
}

/* —— 图鉴注册：与手机端 v60+ 行为一致 —— */

function worldDefineSchemaHandler(st: GameState, args: Record<string, unknown>): WriteResult {
  try {
    const reg = ensureTujian(st);
    const { changed, version } = applyWorldSchemaPatch(reg, args);
    return { receipt: '已更新世界词表：' + changed.join('；') + '（v' + version + '）' };
  } catch (error) {
    return { error: error instanceof Error ? error.message : '世界词表格式不正确，未保存' };
  }
}

function tjUpsertLadder(st: GameState, args: Record<string, unknown>): WriteResult {
  const reg = ensureTujian(st);
  const category = String(args.category || '').trim();
  if ((TUJIAN_CATEGORIES as readonly string[]).indexOf(category) < 0) return { error: '类别必须是：' + TUJIAN_CATEGORIES.join('、')};
  const gname = String(args.name || '').trim();
  // v1.3.16 档二 P9：rank / color 选填——color 不填默认 #a9a59b，rank 不填取该类别已有最大 rank +1（没有则 1）
  const existingLadder = reg.ladders[category] || [];
  const same = existingLadder.find(g => g.name === gname);
  const rank = typeof args.rank === 'number' && isFinite(args.rank)
  ? args.rank
  : (same?.rank ?? (existingLadder.reduce((m, g) => Math.max(m, g.rank), 0) + 1));
  const color = String(args.color || '').trim() || same?.color || '#a9a59b';
  if (!gname) return { error: '档位缺少名字，未保存'};
  const g: TujianGrade = { name: gname, rank, color};
  if (args.fx === 'glow') g.fx = 'glow';
  if (Array.isArray(args.tiers) && args.tiers.length) g.tiers = args.tiers.map(t => String(t));
  const existing = (reg.ladders[category] || []).map(item => item.name + '（rank ' + item.rank + '）');
  upsertLadder(reg, category, g);
  return { receipt: '已立档位：' + category + '·' + gname + '（rank ' + rank + '）' + (g.tiers? '，细分：' + g.tiers.join('/'): '')
    + (existing.length? '；该类别已有档位：' + existing.join('、'): '')};
}

function tjUpsertEntry(st: GameState, args: Record<string, unknown>): WriteResult {
  const reg = ensureTujian(st);
  const name = String(args.name || '').trim();
  const kind = String(args.kind || '').trim();
  const grade = String(args.grade || '').trim();
  const desc = String(args.desc || '').trim();
  if (!name ||!kind ||!desc) return { error: '条目缺少名字、类别或介绍，未保存'};
  // P0-FIX-03：同名回架/更新在既有对象上改——全新对象替换会丢 aliases/tags/stats/quote/note 等未重报的资料
  const existing = reg.entries[name];
  if (kind!== '人物' && (args.core!== undefined || existing?.core)) return { error: '只有人物条目可以带内核，未保存'};
  const e: TujianEntry = existing
  ? {...existing}
  : { name: '', kind: '', grade: '', desc: '', createdTurn: st.messages.length};
  e.name = name;
  e.kind = kind;
  e.grade = grade;
  e.desc = desc;
  const category = resolveCategoryForKind(reg, e.kind);
  const ladder = reg.ladders[category];
  const pg = parseGrade(e.grade);
  const g = e.grade && ladder ? ladder.find(x => x.name === pg.big) : null;
  if (e.grade && !g) return { error: '品级「' + e.grade + '」未在「' + category + '」架上立档，请先用 tj_upsert_ladder 立档位'};
  if (g && pg.tier &&!(g.tiers || []).includes(pg.tier)) return { error: '细分层「' + pg.tier + '」不在档位「' + g.name + '」声明的细分里（' + ((g.tiers || []).join('/') || '未声明细分') + '），未保存'};
  if (Array.isArray(args.aliases) && args.aliases.length) e.aliases = args.aliases.map(x => String(x));
  if (Array.isArray(args.tags) && args.tags.length) e.tags = args.tags.map(x => String(x));
  if (args.stats) e.stats = args.stats as [string, unknown][];
  if (args.quote) e.quote = String(args.quote);
  if (args.note) e.note = String(args.note);
  if (kind === '人物' && args.core!== undefined) {
    try {
      const core = mergeCharacterCore(existing?.core, args.core);
      if (core) e.core = core;
    } catch (error) {
      return { error: error instanceof Error? error.message: '人物内核格式不正确，未保存'};
    }
  }
  // 相似名分级（雷总 11-23 令，借鉴维基消歧义：提示不是禁令）：
  // 近名（命中双方字数差 ≤1）才真拦截；远名命中降为回执提示，不拦不重发，省一轮工具额度
  let farHint = '';
  if (!existing && args.confirm_similarity!== true) {
    const { near, far} = classifySimilar(reg, e.name, e.aliases);
    if (near.length) return { error: '疑似已有相近条目：' + near.join('、') + '。若为同一对象，请改用其本名重发（同名即更新）；确属新对象则带 confirm_similarity: true 重发。未保存。'};
    if (far.length) farHint = '（提示：与已有条目 ' + far.join('、') + ' 名字相近，已按新条目保存；若为同一对象请改用其本名重发）';
  }
  const wasNew =!existing;
  reg.entries[e.name] = e;
  e.archived = false;
  delete e.archivedAt;
  let msg = (existing? '已更新：': '已注册：') + e.name + '（' + category + (e.grade? '·' + e.grade: '') + '）';
  if (existing?.archived) msg += '（原已下架，本次重新上架）';
  if (farHint) msg += farHint;
  // 容量软上限：只提醒不拦截，不做静默删除（P2-FIX-01：只数在架条目，归档卡不占货架）
  if (wasNew && Object.values(reg.entries).filter(x =>!x.archived).length >= TUJIAN_MAX_ENTRIES) {
    msg += '。提醒：图鉴在架条目已达 ' + TUJIAN_MAX_ENTRIES + ' 张上限，请优先用 tj_delete 下架退场条目。';
  }
  return { receipt: msg};
}

/* —— 图鉴下架：退场即清，归档不删数据（雷总 11-23 令） —— */

function tjDelete(st: GameState, args: Record<string, unknown>): WriteResult {
  const reg = ensureTujian(st);
  const name = String(args.name || '').trim();
  const type = String(args.type || '').trim();
  if (!name) return { error: '缺少要下架的名字，未执行'};
  if (type === '条目') {
    if (!Object.hasOwn(reg.entries, name) ||!reg.entries[name]) return { error: '图鉴中没有「' + name + '」这张条目卡，未执行'};
    reg.entries[name] = {...reg.entries[name]};
    archiveEntry(reg, name);
    // 反向链接提示（借鉴 Obsidian 删除前告知引用）：下架不拦截，但让 AI 知道还有谁连着它，便于一并清理
    const refs: string[] = [];
    for (const s of Object.values(reg.status || {})) if ((s.relations || []).some(r => r.target === name)) refs.push('状态「' + s.name + '」');
    for (const t of Object.values(reg.tasks || {})) if ((t.relations || []).some(r => r.target === name)) refs.push('任务「' + t.name + '」');
    const evHits = (st.eventLog?.events || []).filter(e => e.status!== 'void'
      && ((e.entities || []).includes(name) || (e.entities || []).some(x => (reg.entries[name]?.aliases || []).includes(x)))).length;
    if (refs.length || evHits) return { receipt: '已下架归档：' + name + '（数据保留，图鉴主货架不再显示；重新注册同名即回架）。注意仍有引用：' + (refs.length? refs.join('、') + '；': '') + (evHits? '相关事件 ' + evHits + ' 条': '') + '，如需一并清理请另行处理'};
    return { receipt: '已下架归档：' + name + '（数据保留，图鉴主货架不再显示；重新注册同名即回架）'};
  }
  if (type === '状态') {
    if (!deleteStatus(reg, name)) return { error: '修行状态中没有「' + name + '」，未执行'};
    return { receipt: '已删除状态：' + name};
  }
  if (type === '任务') {
    if (!deleteTask(reg, name)) return { error: '任务列表中没有「' + name + '」，未执行'};
    return { receipt: '已删除任务：' + name};
  }
  return { error: 'type 必须是：条目/状态/任务'};
}

/* —— 修行页登记（v1.3.67）：只登修行页上有的项，直接写进修行页读的那份数据 —— */
/** 五维名 → stats 键；修行页只渲染这 5 个 key（XiuxianPage / statsMeta）。 */
const STAT_NAME_MAP: Record<string, 'health' | 'wealth' | 'mood' | 'wisdom' | 'bond'> = {
  '身体': 'health', 'health': 'health',
  '财产': 'wealth', 'wealth': 'wealth',
  '心性': 'mood', 'mood': 'mood',
  '见识': 'wisdom', 'wisdom': 'wisdom',
  '关系': 'bond', 'bond': 'bond',
};
const STATE_TOOL_NAMES = '身体、财产、心性、见识、关系、境界、寿元、年岁';
function toFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value.trim());
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}
function ensureCultivation(st: GameState) {
  if (!st.cultivation) st.cultivation = { realm: '', updatedAtTurn: st.messages.length };
  return st.cultivation;
}
// v1.3.67：tj_upsert_state 简化——只两个字段（name、value），只登修行页上有的项
// （五维、境界、寿元、年岁），写到 stats/cultivation；旧 kind/state/max/desc/relations/note
// 全部作废。状态/任务不再走这个工具：旧存档里已有的 status/tasks 数据不动（不迁移、
// 不删除），新版不再往那写；删旧条目仍走 tj_delete（type 状态/任务）。
function tjUpsertState(st: GameState, args: Record<string, unknown>): WriteResult {
  const name = String(args.name || '').trim();
  const value = args.value;
  if (!name) return { error: '缺少名字，未保存' };
  if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) return { error: '缺少值，未保存' };
  const statKey = STAT_NAME_MAP[name];
  if (statKey) {
    const n = toFiniteNumber(value);
    if (n === undefined) return { error: '「' + name + '」的值须是数字，未保存' };
    if (!st.stats) st.stats = {} as GameState['stats'];
    // 与 [状] 同口径：五维钳制 0–100，取整；单次跳变再钳到上一值 ±15 内（078c）。
    // 回放幂等：钳制是纯函数（上一值 → 目标值），不新增写入路径；回放不重调工具。
    // 待核对：工具侧没有可写的待核对入口（ledger.pending 只由解析器 [账] 路径写，
    // openItems 只记 [摘要] 的钩子/承诺），不编新口子；钳制如实写进回执。
    const prev = st.stats[statKey] ?? (BASE_STATS as Record<string, number>)[statKey];
    const wanted = Math.max(0, Math.min(100, Math.trunc(n)));
    const v = Math.max(prev - 15, Math.min(prev + 15, wanted));
    st.stats[statKey] = v;
    if (v !== wanted) return { receipt: '已登记：' + name + ' = ' + v + '（上一值 ' + prev + '，要改成 ' + wanted + '，单次变化超 ±15，已钳制；修行页五维已更新）' };
    return { receipt: '已登记：' + name + ' = ' + v + '（修行页五维已更新）' };
  }
  if (name === '境界' || name === 'realm') {
    const text = String(value).trim();
    const [realm, ...rest] = text.split('·');
    const tier = rest.join('·').trim();
    const cul = ensureCultivation(st);
    cul.realm = realm.trim();
    if (tier) cul.realmTier = tier;
    else delete cul.realmTier;
    cul.updatedAtTurn = st.messages.length;
    return { receipt: '已登记：境界 = ' + text + '（修行页已更新）' };
  }
  if (name === '寿元' || name === 'lifespan') {
    const n = toFiniteNumber(value);
    const cul = ensureCultivation(st);
    cul.lifespan = n !== undefined ? { span: Math.trunc(n) } : { note: String(value).trim() };
    cul.updatedAtTurn = st.messages.length;
    return { receipt: '已登记：寿元 = ' + String(value).trim() + '（修行页已更新）' };
  }
  if (name === '年岁' || name === '年龄' || name === 'age' || name === 'ageYears') {
    const n = toFiniteNumber(value);
    if (n === undefined) return { error: '「年岁」的值须是数字，未保存' };
    const cul = ensureCultivation(st);
    cul.ageYears = Math.trunc(n);
    cul.updatedAtTurn = st.messages.length;
    return { receipt: '已登记：年岁 = ' + Math.trunc(n) + '（修行页已更新）' };
  }
  // 灵石余额是 ledger 派生的：工具不能直接写账本（账目给 AI 全部权利，只走 [账]）。
  if (name === '灵石') return { error: '灵石余额由 [账] 记：写一行 [账] 收/支即可，本工具不登记灵石。' };
  return { error: '只登记修行页上的项：' + STATE_TOOL_NAMES + '。「' + name + '」不在其中，未保存。' };
}

/* —— 灵感库（2026-12-01，绽令）：AI 自己管的点子库，不限题材 —— */

function inspireAdd(st: GameState, args: Record<string, unknown>): WriteResult {
  const lib = ensureInspirations(st);
  const name = String(args.name || '').trim();
  const text = String(args.text || '').trim();
  const usableAt = String(args.usableAt || '').trim();
  if (!name ||!text) return { error: '灵感缺少名字或内容，未保存'};
  const wasNew =!Object.hasOwn(lib.entries, name);
  try {
    addInspiration(lib, { name, text, usableAt, createdTurn: st.messages.length});
  } catch (error) {
    return { error: error instanceof Error? error.message: '灵感格式不正确，未保存'};
  }
  let msg = (wasNew? '已记灵感：': '已更新灵感：') + name + '（' + (usableAt || '未写可用在哪') + '）';
  if (wasNew && Object.keys(lib.entries).length >= INSPIRATION_MAX_ENTRIES) {
    msg += '。提醒：灵感库已有 ' + INSPIRATION_MAX_ENTRIES + ' 条，先用掉一些再记新的。';
  }
  return { receipt: msg};
}

function inspireUse(st: GameState, args: Record<string, unknown>): WriteResult {
  const lib = ensureInspirations(st);
  const name = String(args.name || '').trim();
  const usedAt = String(args.usedAt || '').trim();
  if (!name) return { error: '缺少灵感名字，未执行'};
  try {
    markInspirationUsed(lib, { name, usedAt, usedTurn: st.messages.length});
  } catch (error) {
    return { error: error instanceof Error? error.message: '灵感标记失败，未执行'};
  }
  return { receipt: '已标已用：' + name + (usedAt? '（用在：' + usedAt + '）': '')};
}
// v1.3.16 档二：inspire_add + inspire_use → inspire（显式 action 枚举；原两个函数保留为内部实现）
function inspire(st: GameState, args: Record<string, unknown>): WriteResult {
  if (args.action === '新增') return inspireAdd(st, args);
  if (args.action === '标已用') return inspireUse(st, args);
  return { error: 'action 必须是：新增/标已用。'};
}

/* —— 卷宗按册读取：上下文只注入索引，详情按需取（雷总 11-23 令）—— */

// 157 号：单次最多 100 行。超了不返回正文行，只回指引请分段取——
// 否则长局卷宗一次能造出超 35,000 字的回执，截断取开头 4,000 字，
// 砍掉的恰恰是范围末尾最新、最有用的行。
const READ_CHRONICLE_MAX_LINES = 100;

function readChronicle(st: GameState, args: Record<string, unknown>): string {
  const book = typeof args.book === 'string'? args.book.trim(): '';
  const chronicle = (st.phase === 'life'? readDirectorHandoff(st).chronicle: st.chronicle)?? {};
  const lines = Object.hasOwn(chronicle, book)? chronicleLines(chronicle[book]): [];
  if (!lines.length) {
    const names = Object.keys(chronicle).filter(name => chronicleLines(chronicle[name]).length);
    return `没有「${book}」这一册。现有各册：${names.join('、') || '无（卷宗未建）'}`;
  }
  const { line_from: from, line_to: to} = args;
  if (typeof from!== 'number' || typeof to!== 'number' ||!Number.isSafeInteger(from) ||!Number.isSafeInteger(to)
    || from < 1 || to < from || to > lines.length) {
    return `【${book}】共 ${lines.length} 行。请用 line_from 和 line_to 指定有效行范围（含首尾）。`;
  }
  const count = to - from + 1;
  if (count > READ_CHRONICLE_MAX_LINES) {
    return `【${book}】共 ${lines.length} 行，本次要读第 ${from}–${to} 行、共 ${count} 行，超过单次最多 100 行。请分段取：把范围缩小到 100 行以内再调一次。`;
  }
  return `【${book}】第 ${from}–${to} 行\n` + lines.slice(from - 1, to).join('\n');
}

function readCleanup(st: GameState, args: Record<string, unknown>): string {
  const category = typeof args.category === 'string'? args.category: '';
  const section = buildGcContext(st).split('\n\n').find(part => part.startsWith(`【${category}】`));
  if (!section) return '该类当前无待清清单。';
  const [heading,...lines] = section.split('\n');
  const page = typeof args.page === 'number' && Number.isSafeInteger(args.page) && args.page > 0? args.page: 1;
  const pages = Math.ceil(lines.length / 12);
  return page > pages? `超出页数，共 ${pages} 页。`: `${heading}（${page}/${pages} 页）\n` + lines.slice((page - 1) * 12, page * 12).join('\n');
}

/* —— 旧轮原文按需还原（156 号）：原文就在存档 st.messages 里，压缩只动请求历史、
// 不动存档正文，所以恢复是纯读——不写存档、不改检查点、不改历史摘要、不改台账；
// 还原段走工具回执，当轮有效，不进存档、不带到下一轮（跟 read_chronicle 同口径）。
// 地址只用轮次号（一轮 = 一条用户消息 + 紧跟的一条主持消息，从 1 开始按消息顺序数，
// 创角与人生都算；轮次号见较早轮次摘要里的「第N轮」）。单次上限 2000 字，超了分页。 */
const READ_HISTORY_MAX_CHARS = 2000;

/** 按 JS 字符串长度安全截取，不拆散 emoji 等代理对。 */
function sliceSafeChars(text: string, start: number, end: number): string {
  let s = text.slice(start, end);
  if (/[\uD800-\uDBFF]$/.test(s)) s = s.slice(0, -1);
  return s;
}

function readHistory(st: GameState, args: Record<string, unknown>): string {
  const pairs = roundPairs(st);
  const total = pairs.length;
  const num = (v: unknown) => typeof v === 'number' ? v
    : typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v.trim()) : undefined;
  const round = num(args.round);
  const from = num(args.round_from);
  const to = num(args.round_to);
  const pageRaw = num(args.page);
  const page = pageRaw !== undefined && Number.isSafeInteger(pageRaw) && pageRaw > 0 ? pageRaw : 1;
  if (round === undefined && from === undefined && to === undefined) {
    return total
      ? `请填 round（单轮）或 round_from/round_to（起止轮次）。轮次号见较早轮次摘要里的「第N轮」。本局共 ${total} 轮（第 1–${total} 轮）。`
      : '本局还没有轮次。';
  }
  const start = round !== undefined ? round : from!;
  const end = round !== undefined ? round : (to ?? from!);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start) {
    return `轮次号无效：round/round_from/round_to 须是 ≥1 的整数，且 round_to ≥ round_from。本局共 ${total} 轮（第 1–${total} 轮）。`;
  }
  if (start > (pairs.length ? pairs[pairs.length - 1]!.round : 0)) {
    return `没有第 ${start} 轮。本局共 ${total} 轮（第 1–${total} 轮）。`;
  }
  // 时间线边界门：旧界原文未获准继承，不可读（与摘要/窗口同口径）。
  const boundary = st.timeline?.boundary ?? 0;
  const firstIdx = pairs.findIndex(pair => pair.assistantIndex > boundary);
  const firstReadable = firstIdx >= 0 ? pairs[firstIdx]!.round : Number.POSITIVE_INFINITY;
  if (boundary > 0 && end < firstReadable) {
    return firstIdx >= 0
      ? `第 ${start}–${end} 轮属上一界，未获准继承，不可读。本界可读第 ${firstReadable}–${pairs[pairs.length - 1]!.round} 轮。`
      : `第 ${start}–${end} 轮属上一界，未获准继承，不可读。本界尚无可读轮次。`;
  }
  const maxRound = pairs.length ? pairs[pairs.length - 1]!.round : 0;
  const clampedEnd = Math.min(end, maxRound);
  const clampedNote = end > maxRound ? `（只要到第 ${maxRound} 轮，本局只有 ${total} 轮）` : '';
  const parts: string[] = [];
  for (const pair of pairs) {
    if (pair.round < start || pair.round > clampedEnd) continue;
    if (boundary > 0 && pair.assistantIndex <= boundary) continue;
    const input = playerInputOf(st.messages[pair.userIndex]) ?? '';
    const prose = modelHistoryText(st.messages[pair.assistantIndex]);
    const head = input ? `【第${pair.round}轮】玩家决定：${input}\n` : `【第${pair.round}轮】\n`;
    parts.push(head + prose);
  }
  if (!parts.length) return `没有第 ${start} 轮（该轮号已随删除留空）。本局共 ${total} 轮。`;
  const full = parts.join('\n\n');
  // 页界避开代理对：切点落在高代理项时整对挪到下一页，不丢字不坏字。
  const bounds = [0];
  while (bounds[bounds.length - 1] < full.length) {
    let end = Math.min(full.length, bounds[bounds.length - 1] + READ_HISTORY_MAX_CHARS);
    if (end < full.length) {
      const c = full.charCodeAt(end - 1);
      if (c >= 0xd800 && c <= 0xdbff) end -= 1;
    }
    bounds.push(end);
  }
  const pages = Math.max(1, bounds.length - 1);
  if (page > pages) return `超出页数，共 ${pages} 页。`;
  const text = sliceSafeChars(full, bounds[page - 1], bounds[page]);
  const range = start === clampedEnd ? `第 ${start} 轮` : `第 ${start}–${clampedEnd} 轮`;
  const pageNote = pages > 1 ? `（第 ${page}/${pages} 页）` : '';
  return `【旧轮原文·${range}】${clampedNote}${pageNote}\n${text}\n\n（本段只在当轮有效；每轮必守的核心规矩已常驻上下文，无需为记住而重读。）`;
}

/** 读手册类工具（read_story / read_plot / read_components / read_world_logic）共用一个处理函数，
靠 ctx.name 查册。读到的章节当轮有效（工具回执本身就在当轮），不再写入 loadedRules 永久常驻；
每轮必守的核心规矩已由 CORE_CONTRACT 常驻注入，手册降级为按需检索库。 */
function readBookSection(st: GameState, args: Record<string, unknown>, ctx: ToolHandlerContext): string {
  const genre = getGenre(st.genre).id;
  const book = booksFor(genre)[ctx.name];
  if (!book) return '未知工具：' + ctx.name;
  const section = typeof args.section === 'string'? args.section: '';
  if (!section ||!Object.hasOwn(book, section)) return '章节不存在，可用章节：' + Object.keys(book).join('、');
  const chapter = book[section];
  const footnote = '\n\n（本章节仅补充其领域；当前阶段合同、结算传输层、玩家授权与组合界面协议优先，不从手册恢复旧格式或固定布局。）';
  // 术语表分层浏览（通用拆分法的第一个应用）：模型事先不知道词条名，不靠猜，逐层往下点——
  // 不填参数先看分类（节名），填 category 点进一类看该类下的词条名，填 term 点进词条看具体内容；
  // 点名要不到回退整章并注明，绝不让模型读不到。
  if (ctx.name === 'read_world_logic' && section === '术语表') {
    const term = typeof args.term === 'string' ? args.term.trim() : '';
    const category = typeof args.category === 'string' ? args.category.trim() : '';
    const browsed = browseUnits(chapter, { category, term }, 3, 4);
    if (browsed.kind === 'categories') {
      const preamble = browsed.text ? browsed.text + '\n\n' : '';
      return preamble + '【术语表】分类：\n' + (browsed.names ?? []).join('\n')
        + '\n\n要看某一类，调本工具并填 category=类名（如“灵根”）；要看某一条，填 term=词条名（如“筑基丹”）。' + footnote;
    }
    if (browsed.kind === 'entries') {
      return '【术语表·' + (browsed.sectionName ?? '') + '】词条：\n' + (browsed.names ?? []).join('\n')
        + '\n\n要看某一条，调本工具并填 term=词条名（如“' + (browsed.names?.[0] ?? '') + '”）。' + footnote;
    }
    if (browsed.kind === 'content') {
      return (browsed.text ?? '') + footnote;
    }
    const wanted = term || category;
    return chapter + '\n\n（没找到“' + wanted + '”，已给整章；先调本工具不填参数看分类，再填 category 点进一类、填 term 点进一条。）' + footnote;
  }
  return chapter + footnote;
}

/* —— 开局底牌抽奖机（雷总 11-23 令）：创角幕抽签定开局大来头，不合用可重抽，本局至多 3 抽；
跨局防重复：最近 5 局抽中的底牌本局都不再出现。W-C1-W2C-A（第 33 模块接管）：
最近记录改走槽状态（st.openingRecent，随槽保存），独立 localStorage 键
wanshi_opening_last_card 已删（旧键不再读写；旧全局 recent 不迁移，新槽从空开始，
迁移策略 §1.5：只丢可再生的防重复记忆）。抽牌结果 + 最近记录只写传入的 state——
经管线调时那是 stageWrite 的草稿，回执校验通过才 commit；直接调时就是调用方给的状态。 */

const OPENING_DRAW_LIMIT = 3;
const OPENING_RECENT_KEEP = 5;

export function openingDraw(st: GameState, ctx?: ToolHandlerContext): string {
  if (st.phase!== 'character') return '底牌只在创角抽取。';
  const cards = getGenre(st.genre).openings;
  const drawn = (st.openingDraws ||= []);
  if (drawn.length >= OPENING_DRAW_LIMIT) {
    const last = drawn[drawn.length - 1];
    const card = cards.find(c => c.name === last);
    return '本局已抽满 ' + OPENING_DRAW_LIMIT + ' 次（首抽 + 2 次重抽），以最近一次底牌为准：\n【开局底牌】' + last + '\n' + (card? card.text: '');
  }
  const recent = st.openingRecent ?? [];
  const unseen = cards.filter(c =>!drawn.includes(c.name));
  const fresh = unseen.filter(c =>!recent.includes(c.name));
  const pool = fresh.length? fresh: unseen;
  if (!pool.length) return '本题材底牌已抽完，沿用最后一张。';
  const result = drawUniform({
    streamId: 'narrative',
    eventId: 'opening:' + (st.genre ?? 'none'),
    attemptId: String(drawn.length),
    branchId: st.timeline ? 'timeline-' + st.timeline.iteration : 'main',
    conditionKey: pool.map(c => c.name).join('\u0001'),
    candidates: pool,
    ruleVersion: 'opening-draw-v1',
  });
  const card = result.outcome;
  drawn.push(card.name);
  st.openingRecent = [card.name, ...recent.filter(c => c!== card.name)].slice(0, OPENING_RECENT_KEEP);
  // 随机记录交给调用方：经管线调时由 runToolBody 收进执行结果，调用方拿槽身份
  // 拼 random.commit 批、经提交门落盘（工具层不提交）；直接调的旧路没有这个通道。
  ctx?.recordRandomOutcome?.(result);
  return '【开局底牌·第 ' + drawn.length + ' 抽】' + card.name + '\n' + card.text + '\n（构思不合用可再抽，本局至多 ' + OPENING_DRAW_LIMIT + ' 抽；首次人生戏兑现切入，债实际改变机会时才记硬钩子）';
}

/* —— 身份随机抽（v1.3.114）：身份不再让玩家选，改成程序随机抽。照底牌首抽的机制——
程序用带种子的随机核（同事件同条件同尝试结果可复现），模型不许挑；每题材最近 5 局不重复（localStorage 按题材记）。
只在创角阶段抽一次（st.identityDraw 有值就原样返回，幂等）；没有身份字段的题材返回 ''，
程序不抽，创角表单里也没有身份这一项。性别冲突不在这里管：创角轮发请求前性别未知，
提交时由 creationValidation 按性别重抽（性别为准，v1.3.111 原则不变）。 */
const IDENTITY_RECENT_KEEP = 5;

function identityRecentKey(genreId: string): string {
  return 'wanshi_identity_last_' + genreId;
}

function identityRecentValues(genreId: string): string[] {
  try {
    const raw = window.localStorage.getItem(identityRecentKey(genreId));
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (Array.isArray(arr)) return arr.filter((x): x is string => typeof x === 'string');
  } catch { /* 存不上不拦抽取 */}
  return [];
}

function identitySaveRecent(genreId: string, value: string): void {
  try {
    const list = [value, ...identityRecentValues(genreId).filter(v => v !== value)].slice(0, IDENTITY_RECENT_KEEP);
    window.localStorage.setItem(identityRecentKey(genreId), JSON.stringify(list));
  } catch { /* 存不上不拦抽取 */}
}

export function identityDraw(st: GameState): string {
  if (st.phase !== 'character') return st.identityDraw ?? '';
  const genreId = st.genre;
  const pool = getIdentityPool(genreId);
  if (!pool || !genreId) return '';
  if (st.identityDraw) return st.identityDraw;
  // 去重键只按世界记（v1.3.133：身份只跟世界走，玩法不给身份）。
  const poolKey = genreId;
  if (!poolKey) return '';
  const recent = identityRecentValues(poolKey);
  const fresh = pool.options.filter(o => !recent.includes(o));
  const candidates = fresh.length ? fresh : [...pool.options];
  const value = drawUniform({
    streamId: 'character',
    eventId: 'identity:' + poolKey,
    attemptId: '0',
    branchId: st.timeline ? 'timeline-' + st.timeline.iteration : 'main',
    conditionKey: candidates.join('\u0001'),
    candidates,
    ruleVersion: 'identity-draw-v1',
  }).outcome;
  st.identityDraw = value;
  identitySaveRecent(poolKey, value);
  return value;
}

/* —— 图鉴生图（雷总 11-23 令）：深度画图接口与文字接口独立；方图约 800×800；底纹图路数 ——
画图接口配置存 localStorage「wanshi_image_cfg」，由 storage 读取当前已启用的接口；
model＝主要模型（深度更强、费用更高），model2＝次要模型（深度更弱、更省，可选）；
调用时 AI 按 model_choice 自主挑选：重要角色走主要，次要角色走次要省钱。未配 model2 时次要自动回落主要。
生成是异步活：工具先受理回执，图成后写入条目 image 并存档。 */

export function readImageCfg() {
  const profile = activeApi(true);
  if (!profile?.url || !profile.key || !profile.model) return null;
  return { ...profile, size: profile.size || '800x800' };
}

/** 画图接口是否已配好（url/key/主要模型齐全；次要模型可选）。雷总 11-23 令：默认 AI 不接触生图技能，配好接口才开放调用。 */
export function imageApiReady(): boolean {
  // 自动生图默认关：关时不对模型开放生图工具，也不发任何生图请求。
  return autoImageEnabled.value && !!readImageCfg();
}

/* —— 生图提示词模板（雷总 11-23 定稿，只用这一版）：画风母词 + 人物资料 + 画面要求 —— */
export const IMAGE_PROMPT_STYLE = '\n\n精致中国仙侠题材二维手绘人物原画。脸部采用清楚、自然、准确的工笔式人物线描，五官与骨相可信，眼神和神态具有符合角色性格的表现力；面部有细腻、真实的灰阶明暗和适量柔和过渡，不过度写实或磨皮。头发由清晰主发束、方向明确的细发丝与适度浓淡墨层次组成。传统仙侠衣袍具有真实的内外衣结构、丰富的织物质感、自然垂坠衣褶、干笔飞白与克制的淡墨晕染；玉石、金属、丝绸和织锦材质有区别。采用协调的低至中饱和东方设色，根据角色选择墨黑、月白、银灰、灰青、黛蓝、烟紫、暗红或暖色点缀。水墨笔触表现服装、发丝和局部留白，不掩盖脸部、不把画面做成极简黑白草稿。单幅画面只画一名角色，无文字、无标志、无边框、无拼图。';
export const IMAGE_PROMPT_RULES = '\n\n单人完整人物图，默认三分之四身或半身构图，完整呈现头部五官、胸前衣领与主要服饰；人物姿态自然，肩肘腕与手部结构可信。\n\n画内没有任何文字、标签、边框、水印、拼图，没有第二个人物、影子人或倒影人物。\n\n新角色的面部特征须与已出过图的人物大部分不同——脸型骨相、眉眼、鼻唇至少多处实质差异，不得只换发色、服装或饰品。\n\n禁止三维建模、真人摄影、塑料皮肤、过度磨皮、脸部畸形、五官错位、额外肢体和装饰性文字。';
export const IMAGE_PROFILE_NINE = '性别／年龄及外貌年龄／脸型与五官／发型与发色／体态／服饰／随身配件／人物气质／当前伤势或特殊状态';

function buildImagePrompt(name: string, kind: string, grade: string, desc: string, subject: string, profile: string): string {
  const clean = desc.replace(/\{[^}]*\}/g, '').trim();
  const info = profile.trim()
  || (name + '（' + kind + (grade? '·' + grade: '') + '）：' + clean + (subject? '。画面要点：' + subject: ''));
  return IMAGE_PROMPT_STYLE + '\n\n\n\n' + info + '\n\n' + IMAGE_PROMPT_RULES;
}

import { imageJobs, protagonistImages, imageTarget } from './turnImages';
export { carryTurnImages, hasPendingEntryImage, hasPendingTurnImages } from './turnImages';

// 图鉴和种子共用供应商参数。授权、结果归属及持久化各由调用方负责。
export function sendImageRequest(cfg: Pick<ImageConfig, 'url' | 'key' | 'model' | 'size'>, prompt: string, model = cfg.model, signal?: AbortSignal) {
  const siliconFlow = isSiliconFlowImageUrl(cfg.url);
  return fetch(cfg.url.replace(/\/+$/, '') + '/images/generations', {
    method: 'POST',
    ...(signal ? {signal, credentials:'omit' as const, redirect:'error' as const} : {}),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.key },
    body: JSON.stringify({ model, prompt, ...(siliconFlow ? { image_size: cfg.size } : { size: cfg.size, n: 1 }) }),
  });
}

async function readGeneratedImage(response: Response, siliconFlow: boolean): Promise<string | undefined> {
  const data = await response.json();
  const item = data?.data?.[0]?? data?.images?.[0];
  if (typeof item?.b64_json === 'string' && item.b64_json) return 'data:image/png;base64,' + item.b64_json;
  if (typeof item?.url!== 'string' ||!item.url) return;
  if (siliconFlow && typeof FileReader!== 'undefined') {
    try {
      const download = await fetch(item.url, { credentials: 'omit'});
      if (download.ok) {
        const blob = await download.blob();
        if (blob.type.startsWith('image/')) return await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(blob);
          });
      }
    } catch {}
  }
  return item.url;
}

export function requestEntryImage(st: GameState, cfg: NonNullable<ReturnType<typeof readImageCfg>>, name: string, prompt: string, secondary = false, protagonist = false) {
  // 执行层总闸：自动生图关时，任何调用方都不许发出生图请求（已有图不受影响）。
  if (!autoImageEnabled.value) return Promise.resolve(undefined);
  const raw = imageTarget(st);
  let jobs = imageJobs.get(raw);
  if (!jobs) imageJobs.set(raw, jobs = new Map());
  const job = jobs.get(name);
  if (job) return job;
  const model = (secondary && cfg.model2) || cfg.model;
  const siliconFlow = isSiliconFlowImageUrl(cfg.url);
  const pending = (async () => {
      try {
        const response = await sendImageRequest(cfg, prompt, model);
        if (!response.ok) return;
        const image = await readGeneratedImage(response, siliconFlow);
        if (typeof image!== 'string' ||!image) return;
        const target = imageTarget(st);
        const current = target === raw? st: reactive(target);
        if (protagonist) {
          if (protagonistName(current)!== name) return;
          let portraits = protagonistImages.get(target);
          if (!portraits) protagonistImages.set(target, portraits = new Map());
          portraits.set(name, { image, prompt});
        }
        const entry = protagonist? protagonistEntry(current): current.tujian?.entries[name];
        if (entry &&!entry.archived) applyEntryImage(current, entry, image, prompt);
        return image;
      } catch {
        return undefined;
      }
    })().finally(() => {
      jobs.delete(name);
      const currentJobs = imageJobs.get(imageTarget(st));
      if (currentJobs?.get(name) === pending) currentJobs.delete(name);
    });
  jobs.set(name, pending);
  return pending;
}

function applyEntryImage(st: GameState, entry: TujianEntry, image: string, prompt: string) {
  entry.image = image;
  entry.imagePrompt = prompt;
  const slotState = activeSlot()?.state;
  if (slotState && toRaw(slotState) === toRaw(st)) saveState(st);
}

export async function ensureProtagonistImage(st: GameState): Promise<string | undefined> {
  const name = protagonistName(st);
  if (!name) return;
  const entry = protagonistEntry(st);
  if (entry?.image) return entry.image;
  const cached = protagonistImages.get(toRaw(st))?.get(name);
  if (cached) {
    if (entry) applyEntryImage(st, entry, cached.image, cached.prompt);
    return cached.image;
  }
  const character = readCharacter(st);
  const desc = [character.性别, character.年龄, character.容貌, entry?.desc]
  .filter(value => typeof value === 'string' && value.trim()).join('；');
  if (!desc) return;
  const prompt = buildImagePrompt(name, entry?.kind || '人物', entry?.grade || '', desc, '', '');
  const cfg = readImageCfg();
  if (cfg) return requestEntryImage(st, cfg, name, prompt, false, true);
}

export type ImageConfig = NonNullable<ReturnType<typeof readImageCfg>>;

function tjGenerateImage(st: GameState, args: Record<string, unknown>, cfg: ImageConfig): WriteResult {
  const reg = ensureTujian(st);
  const name = String(args.name || '').trim();
  const e = reg.entries[name];
  if (!e || e.archived) return { error: '图鉴里没有在架条目「' + name + '」，先用 tj_upsert_entry 注册再生图' };
  const isProtagonist = protagonistEntry(st) === e;
  if (!isProtagonist &&!qualifiesForImage(st, e)) return { error: '未达到生图门槛：需在 5 个不同剧情事件里出现过，或图鉴资料已记齐（人物九项；其他品阶、构成、来历、短板四项）。' };
  if (isProtagonist && e.image) return { error: '主角已有卡面图。' };
  const prompt = buildImagePrompt(e.name, e.kind, e.grade, e.desc, String(args.subject || '').trim(), String(args.profile || '').trim());
  e.imagePrompt = prompt;
  // 双档模型（雷总 11-23 令）：主要深度更强，次要更弱更省；AI 按 model_choice 自主挑选，未配次要时回落主要
  const wantSecondary =!isProtagonist && String(args.model_choice || '').indexOf('次要') >= 0;
  const useSecondary = wantSecondary &&!!cfg.model2;
  // C14-outbox-2：档位随 imagePrompt 同一批进批——记的是模型点的请求档位（不是生效档位）；
  // outbox 按批里的档位调 requestEntryImage，未配 model2 时它在发送端回落主要。
  e.imageModelChoice = wantSecondary ? '次要' : '主要';
  const tierNote = wantSecondary &&!cfg.model2? '（未配次要模型，已用主要）': '';
  // W-C1-W2C-B：生图命令只进批——imagePrompt 写进草稿、回执校验通过才 commit；
  // 工具调用里不再发网络请求，真正的出图请求由提交后 outbox 驱动（C14 的活）。
  const dupNote = e.image? '（该条目已有图：若玩家未点名重画，请勿重复生图）': '';
  return { receipt: '已受理生图：' + name + '（' + cfg.size + '，' + (useSecondary? '次要模型': '主要模型') + tierNote + '）' + dupNote + '。命令已进批，生图请求待提交后发出，图成后自动上图，卡片按底纹图路数淡铺、文字压上。' };
}

/* ═══════════ 注册用的处理函数包装（execTool 原来的分发 if 链，改成注册表里的 handler） ═══════════ */

// ev_query / ev_conflict 原来在 execTool 里先取 currentWorld(st) 再调；处理函数只收 st，包装里取。
// W-C1-W2C-A：ev_query 已接管为写工具（writes: 'events'），处理函数按写工具口径回
// WriteResult——回执字符串不变，走草稿 → 校验 → commit，提取计数才落袋。
function evQueryHandler(st: GameState, args: Record<string, unknown>): WriteResult {
  return { receipt: evQuery(currentWorld(st), args) };
}
function evConflictHandler(st: GameState): string {
  return evConflict(currentWorld(st));
}
function inspireListHandler(st: GameState): string {
  return listInspirations(st);
}
function openingDrawHandler(st: GameState, _args: Record<string, unknown>, ctx: ToolHandlerContext): WriteResult {
  return { receipt: openingDraw(st, ctx) };
}
// tj_generate_image：守卫已保证画图接口配好（没配好拦在 IMAGE_API_UNCONFIGURED）；
// 处理函数里重读一次配置（与守卫读的是同一份，同步代码里不会变）。
// W-C1-W2C-B：写工具口径——tjGenerateImage 回 WriteResult，imagePrompt 经草稿 →
// 回执校验 → commit 落袋；工具调用里不发网络请求，出图请求待提交后 outbox（C14）。
function tjGenerateImageHandler(st: GameState, args: Record<string, unknown>): WriteResult {
  const cfg = readImageCfg();
  if (!cfg) return { error: '画图接口未配置（与文字接口独立）。请在设置里填好画图接口地址、密钥与主要模型后重试。' };
  return tjGenerateImage(st, args, cfg);
}
// web_search / read_link（外部能力预留，2026-12-08）：引擎没接好之前 isAvailable 为 false，
// 工具不对主持开放；万一被直接调，handler 只回未接入，不调网络、不花钱。
function webSearchHandler(_st: GameState, args: Record<string, unknown>): string {
  const query = typeof args.query === 'string' ? args.query : '';
  return runWebSearch(query);
}
function readLinkHandler(_st: GameState, args: Record<string, unknown>): string {
  const url = typeof args.url === 'string' ? args.url : '';
  return runReadLink(url);
}
// tool_search：注册表的 search；命中的名字写进 ctx.loadedNames，后续请求生效。
function toolSearchHandler(st: GameState, args: Record<string, unknown>, ctx: ToolHandlerContext): string {
  return searchToolsInRegistry(args.query, ctx.loadedNames, getGenre(st.genre).id, st.phase);
}

// read_skill：技能的加载工具（DSH tool-skill 的形状：名录常驻、正文按需读）。
// 读到的正文随工具回执进当轮请求，当轮有效；不常驻提示词。名写错回可用名录。
function readSkillHandler(st: GameState, args: Record<string, unknown>, ctx: ToolHandlerContext): string {
  const name = typeof args.name === 'string' ? args.name.trim() : '';
  const skill = name ? getSkill(name) : undefined;
  if (!skill) return '技能不存在，可用技能：' + skillNames().join('、');
  return renderSkillBody(skill);
}

// get_context_remaining：模型自查剩余额度（v1.3.93，第 10 项；Codex
// tools/handlers/get_context_remaining.rs 的形状：无参数，输出 tokens_left，
// 未知时明确返回 unknown）。只读提供方算好的剩余额度，不碰引擎、不编数字。
function getContextRemainingHandler(): string {
  return getContextRemainingText();
}

// plan_update：模型自己的打算清单（DSH todo_write 的形状：整表替换、末次为准）。
// 校验照 DSH：content 去空白后非空、状态在枚举内、内容不重复、最多 5 项；空数组允许（清掉打算）。
// 打回时回 { error }，runToolBody 不提交；成功回整表替换后的计数回执。
function planUpdateHandler(st: GameState, args: Record<string, unknown>): WriteResult {
  const raw = args.items;
  if (!Array.isArray(raw)) return { error: '打算清单须是数组，每项一句目标加状态。' };
  if (raw.length > MAX_MODEL_PLAN_ITEMS) return { error: '打算最多 ' + MAX_MODEL_PLAN_ITEMS + ' 项。' };
  const seen = new Set<string>();
  const items: ModelPlanItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') return { error: '打算每项须是 {content, status}。' };
    const fields = entry as Record<string, unknown>;
    const content = typeof fields.content === 'string' ? fields.content.trim() : '';
    const status = fields.status;
    if (!content) return { error: '打算每项须有一句目标，不能为空。' };
    if (status !== '待办' && status !== '进行中' && status !== '已完成') return { error: '打算状态只能是 待办/进行中/已完成。' };
    if (seen.has(content)) return { error: '打算内容不能重复：' + content + '。' };
    seen.add(content);
    items.push({ content, status: status as ModelPlanStatus });
  }
  st.modelPlan = items;
  const count = (s: ModelPlanStatus) => items.filter(i => i.status === s).length;
  return { receipt: '已更新打算：' + items.length + ' 项（待办 ' + count('待办') + ' 项，进行中 ' + count('进行中') + ' 项，已完成 ' + count('已完成') + ' 项）。' };
}

function genNameHandler(st: GameState, args: Record<string, unknown>): string {
  const kindRaw = typeof args.kind === 'string' ? args.kind.trim() : '人物';
  const kind: NameKind = (NAME_KINDS as readonly string[]).includes(kindRaw) ? (kindRaw as NameKind) : '人物';
  const styleRaw = typeof args.style === 'string' ? args.style.trim() : '清雅';
  const style: NameStyle = (NAME_STYLES as readonly string[]).includes(styleRaw) ? (styleRaw as NameStyle) : '清雅';
  const genderRaw = typeof args.gender === 'string' ? args.gender.trim() : '不限';
  const gender: NameGender = genderRaw === '男' || genderRaw === '女' ? genderRaw : '不限';
  const count = typeof args.count === 'number' && Number.isFinite(args.count) ? Math.max(1, Math.min(8, Math.floor(args.count))) : 6;
  const surname = typeof args.surname === 'string' && args.surname.trim() ? args.surname.trim().slice(0, 4) : undefined;
  const generationChar = typeof args.generationChar === 'string' && args.generationChar.trim() ? args.generationChar.trim().slice(0, 1) : undefined;
  const names = generateNames({
    kind,
    style,
    gender,
    count,
    surname,
    generationChar,
    exclude: collectUsedNames(st),
  });
  if (!names.length) return '未生成可用新名，请调整风格或减少数量后重试。';
  return `【${kind}·${style}${surname ? `·锁姓${surname}` : ''}${generationChar ? `·${generationChar}字辈` : ''}】${names.join('、')}（已自动排除当前存档已用名，从中择一贴合语境使用即可）`;
}

/* ═══════════ 26 个工具注册（原 TOOL_CATALOG 的定义，原样搬进注册表） ═══════════ */

// 每轮工具次序（雷总 11-23 令，注意力优化版）：每轮必守核心已常驻上下文，手册降级为按需检索库——
// 必调工具只剩 ev_query（构思）与 ev_record（落笔）；read_* 按需查阅，读到的章节当轮有效，不永久常驻。
const coreLayerSchema = { type: 'object', properties: Object.fromEntries(
    Object.entries(CHARACTER_CORE_LABELS).map(([field, description]) => {
        // v1.3.16 档二 P10：core 只接受数组（string | string[] 的 anyOf 跨厂商不通用；执行器本来就把两种都归一化成数组）
        const list = { type: 'array', items: { type: 'string'}};
        return [field, {...list, description}];
      }),
  )};
const characterCoreSchema = { type: 'object', properties: { known: coreLayerSchema, hidden: coreLayerSchema}, description: '人物内核。known 是主角已知的事实，hidden 是尚未知的真实图谋、秘密与恐惧。'};

/**
* 23 个工具的注册表。exposure 由原 defer_loading 派生（false → direct，true → deferred），
* phases 由原 TOOL_STAGE_PHASES 派生（opening_draw 只 ['character']，其余 22 项 ['character','life']），
* outputSchema / writes 由原 WRITE_TOOLS 派生（回执契约正则与落账面，一个字没改）。
* 当前没有 hidden 工具（三档里 hidden 是机制，留给以后的人具/内部工具；测试里用临时注册验证）。
*/
export const GAME_TOOL_REGISTRATIONS: readonly ToolRegistration[] = [
  { name: 'read_story', spec: { description: '【按需查阅】读取剧情规则书章节。每轮必守核心已常驻，写到哪类剧情、哪条规矩拿不准时才读本工具，结果随本次正文生成的工具回执提供。', parameters: { type: 'object', properties: { section: { type: 'string', enum: STORY_SECTIONS, description: '章节名'}}, required: ['section']}}, exposure: 'direct', scope: '只读，查剧情规则书，按需', handler: readBookSection, phases: ['character', 'life'], outputSchema: { type: 'string', minLength: 1 }},
  { name: 'read_plot', spec: { description: '【按需查阅】读取剧情推动手册章节。每轮必守核心已常驻，写到哪类剧情、哪条规矩拿不准时才读本工具，结果随本次正文生成的工具回执提供。', parameters: { type: 'object', properties: { section: { type: 'string', enum: PLOT_SECTIONS, description: '章节名'}}, required: ['section']}}, exposure: 'direct', scope: '只读，查剧情推动手册，按需', handler: readBookSection, phases: ['character', 'life'], outputSchema: { type: 'string', minLength: 1 }},
  { name: 'read_components', spec: { description: '【按需查阅】读取交互组件手册章节（交互块协议、界面说明与《导演合同参考手册》）。冷门交互块格式、图鉴注册或导演合同拿不准时查阅，结果随本次正文生成的工具回执提供。', parameters: { type: 'object', properties: { section: { type: 'string', enum: COMPONENT_SECTIONS, description: '章节名'}}, required: ['section']}}, exposure: 'direct', scope: '只读，查交互组件手册，按需', handler: readBookSection, phases: ['character', 'life'], outputSchema: { type: 'string', minLength: 1 }},
  { name: 'read_world_logic', spec: { description: '【按需查阅】读取《修仙世界逻辑·影响因素》章节。本轮相关的因素拿不准时才读，结果随本次正文生成的工具回执提供，当轮有效。术语表章分层浏览：不填参数先看分类（节名），填 category 点进一类看该类下的词条名，填 term 点进词条看具体内容；点名要不到给整章。', parameters: { type: 'object', properties: { section: { type: 'string', enum: WORLD_LOGIC_SECTIONS, description: '章节名'}, category: { type: 'string', description: '类名（如“灵根”）；只对“术语表”章有效，填了给该类下的词条名列表'}, term: { type: 'string', description: '词条名（如“筑基丹”）；只对“术语表”章有效，填了给该条全文，填了找不到也给整章并注明'}}, required: ['section']}}, exposure: 'direct', scope: '只读，查世界逻辑，按需', handler: readBookSection, phases: ['character', 'life'], outputSchema: { type: 'string', minLength: 1 }},
  { name: 'read_chronicle', spec: { description: '【每轮按需】按卷宗索引的册名和行范围读取细节。只给册名时仅返回总行数。单次最多 100 行，超了请分段取。', parameters: { type: 'object', properties: {
          book: { type: 'string', description: '卷宗索引中的册名'},
          line_from: { type: 'integer', minimum: 1, description: '起始行号（含）'},
          line_to: { type: 'integer', minimum: 1, description: '结束行号（含）；读单行时与起始行相同'},
        }, required: ['book']}}, exposure: 'deferred', handler: readChronicle, phases: ['character', 'life'], outputSchema: { type: 'string', minLength: 1 }},
  { name: 'read_history', spec: { description: '【按需查阅】按轮次号读取旧轮原文。旧轮原文被压缩或摘要覆盖、想看原文时才调；结果只在当轮有效。轮次号见较早轮次摘要里的「第N轮」（创角轮也在编号内、摘要不列；静默续写不占新轮，删过的轮号留空）；单次最多 2000 字，超了填 page 翻页。', parameters: { type: 'object', properties: {
          round: { type: 'integer', minimum: 1, description: '单轮轮次号；与 round_from 二选一'},
          round_from: { type: 'integer', minimum: 1, description: '起始轮次号（含）'},
          round_to: { type: 'integer', minimum: 1, description: '结束轮次号（含）；不填默认等于起始轮次'},
          page: { type: 'integer', minimum: 1, description: '页码，每页 2000 字，缺省 1'},
        }, required: []}}, exposure: 'direct', scope: '只读，按轮次号读旧轮原文，当轮有效', handler: readHistory, phases: ['character', 'life'], outputSchema: { type: 'string', minLength: 1 }},
  { name: 'read_cleanup', spec: { description: '仅在当轮需要核对清账事项时，分页读取对应类别，不必读完所有类别。', parameters: { type: 'object', properties: { category: { type: 'string', enum: ['账实核对', '死卡候选', '待清任务', '未入册名字', '归档唤醒']}, page: { type: 'integer', minimum: 1}}, required: ['category']}}, exposure: 'deferred', handler: readCleanup, phases: ['character', 'life'], outputSchema: { type: 'string', minLength: 1 }},
  // —— 构思集合 ——
  { name: 'ev_query', spec: { description: '查证本轮相关历史；已知事件引用用 event_id 精确查，人物/物品查找可补本地预取缺口。', parameters: { type: 'object', properties: {
          event_id: { type: 'string', description: '精确的 E 开头事件引用'},
          entities: { type: 'array', items: { type: 'string'}, description: '相关实体名，展开注册别名'},
          entity_type: { type: 'string', enum: ['人物', '物品', '地点', '任务', '货币', '其他']},
          kinds: { type: 'array', items: { type: 'string', enum: EVENT_KINDS}},
          keyword: { type: 'string'},
          min_importance: { type: 'number', enum: [1, 2, 3]},
          status: { type: 'string', enum: ['active', 'closed', 'void', 'all']},
          sort: { type: 'string', enum: ['relevance', 'turn'], description: '相关度（默认）或消息顺序'},
          limit: { type: 'number', description: '缺省 20，上限 50'},
        }, required: []}}, exposure: 'direct', scope: '查事件与事实，命中事件提取计数+1（走批提交），正文前查', handler: evQueryHandler, phases: ['character', 'life'], outputSchema: { type: 'string', minLength: 1 }, writes: 'events'},
  { name: 'opening_draw', spec: { description: '旧档的开局底牌兼容接口。仙侠新局不调用，按已确认人物自由创作。', parameters: { type: 'object', properties: {}, required: []}}, exposure: 'deferred', handler: openingDrawHandler, phases: ['character'], outputSchema: { type: 'string', minLength: 1 }, writes: 'opening'},
  { name: 'inspire_list', spec: { description: '【每轮按需】读灵感库全文：未用与已用的灵感、可用在哪、用在哪。未用的每轮已在上下文里列出，不必每轮重读；想看已用的、或核对全文时再读。', parameters: { type: 'object', properties: {}, required: []}}, exposure: 'deferred', handler: inspireListHandler, phases: ['character', 'life'], outputSchema: { type: 'string', minLength: 1 }},
  // —— 落笔集合 ——
  { name: 'ev_record', spec: { description: '登记本轮确已发生的事实，不登记计划、推测或重复事实。钩子工作单用 foreshadow / 3；只在正文会写出的真实变化时登记。', parameters: { type: 'object', properties: { kind: { type: 'string', enum: EVENT_KINDS}, summary: { type: 'string', description: '一句话事实，钩子须写明这条线实际改变了什么或如何了结'}, occurrence: { type: 'string', description: '同轮同简述确属第二次真实发生时才填简短区分词（如“第二次赴约”）；同一事实重报不要填'}, entities: { type: 'array', items: { type: 'string'}}, importance: { type: 'number', enum: [1, 2, 3]}, hook: { type: 'object', properties: { action: { type: 'string', enum: ['开局债', '已亮相硬钩', '有推进', '已兑现', '放弃', '失效']}, ref: { type: 'string', description: '推进或结案必填：工作单原始 E 引用'}, trigger: { type: 'string', description: '新开或推进必填：下一个剧情条件或相对已完成的正文轮数，不报精确游戏日'}}, required: ['action']}}, required: ['kind', 'summary']}}, exposure: 'direct', scope: '写事件，只记正文里已发生的事实', handler: evRecord, phases: ['character', 'life'], outputSchema: { type: 'string', pattern: '^(?:已记|已记过，未重复)：\\s*\\S'}, writes: 'events'},
  { name: 'world_define_schema', spec: { description: '随时定义或演化本局世界词表：修改六大抽象槽位（person/object/place/group/currency/concept）的展示称谓、字章、阶位轴名（传 null 停用）与层级列表（会自动同步到对应分类），或新增自定义类别映射到指定槽位。每一轮剧情推进时都可按世界观自由更新。', parameters: { type: 'object', properties: { slots: { type: 'object', description: '按槽位键（person/object/place/group/currency/concept，或中文名）增量更新 { label?, glyph?, rankLabel?, tiers? }' }, kinds: { type: 'object', description: '自定义类别映射：{ 类别名: 槽位键 | { slot, label?, glyph?, quoteLabel? } }' }, note: { type: 'string', description: '可选词表说明' } }, required: [] } }, exposure: 'direct', scope: '随时定义或演化本局世界分类称谓、阶位轴与自定义类别', handler: worldDefineSchemaHandler, phases: ['character', 'life'], outputSchema: { type: 'string', pattern: '^已更新世界词表：\\S' }, writes: 'tujian' },
  { name: 'tj_upsert_ladder', spec: { description: '【落笔集合】图鉴：为某类别立梯子（立品阶梯子，大档+细分层）。条目品级只能引用已立档位。rank 不填取该类别已有最大 rank +1（没有则 1）；color 不填默认 #a9a59b。', parameters: { type: 'object', properties: { category: { type: 'string', enum: [...TUJIAN_CATEGORIES], description: '类别'}, name: { type: 'string', description: '档位名，如 凡品、仙真'}, rank: { type: 'number', description: '位次，数值越大越高；不填取该类别已有最大 rank +1'}, color: { type: 'string', description: '十六进制色，如 #a9a59b；不填默认 #a9a59b'}, tiers: { type: 'array', items: { type: 'string'}, description: '可选细分层，从低到高'}, fx: { type: 'string', enum: ['glow'], description: '可选特效，仅 glow，留给最高档'}}, required: ['category', 'name']}}, exposure: 'deferred', handler: tjUpsertLadder, phases: ['character', 'life'], outputSchema: { type: 'string', pattern: '^已立档位：\\S[\\s\\S]*·\\S[\\s\\S]*（rank -?\\d+(?:\\.\\d+)?(?:e[+-]\\d+)?）'}, writes: 'tujian'},
  { name: 'tj_upsert_entry', spec: { description: '【落笔集合】图鉴：注册条目。品级须已立档，否则打回。先写完正文再注册，只注正文里写出的、重要且会再登场的对象。同名沿用正名、别名写进 aliases；内核六项只给主要人物，已知的放 known，未知的放 hidden。人物介绍只写三样：他是谁、长什么样、跟主角什么关系。物品类 desc 写清六样：名字、品级、类型（是什么东西，按题材来）、效果（带数字，写具体数字）、使用条件（要什么才能用）、背景（一两句，哪里来的、有什么来历），缺项打回。组织写清名字、等级、人数、是干嘛的、地点分布、内部关系、主营方向。地点写清名字、是什么地方、跟主角什么关系、有什么特别的。一个东西只注册一次，已注册过的下属、附属不再单独注册。', parameters: { type: 'object', properties: { name: { type: 'string', description: '条目名'}, kind: { type: 'string', description: '类别：按本局世界自拟，如人物/组织/地点/货币/器物/文献/载具；宿主归架，未识别归其他'}, grade: { type: 'string', description: '可选阶位/品级，仅当该对象在本局世界确有明确等级、境界或品级时才填（人物、地点、组织与日常物品默认留空，不要给人物或普通物件填「凡品」）'}, desc: { type: 'string', description: '介绍，可用 {文字|品级} 或 {文字|#色值} 上色标记'}, aliases: { type: 'array', items: { type: 'string'}, description: '可选别名，正文里别名同样点亮'}, tags: { type: 'array', items: { type: 'string'}, description: '可选标签'}, stats: { type: 'array', items: { type: 'array'}, description: '可选数值项，格式见图鉴注册册'}, quote: { type: 'string', description: '可选引言'}, note: { type: 'string', description: '可选备注'}, core: characterCoreSchema, confirm_similarity: { type: 'boolean', description: '相似名确认：回执提示疑似重复后，确属新对象则带本参数重发'}}, required: ['name', 'kind', 'desc']}}, exposure: 'direct', scope: '写图鉴，正文写完后才注册，只注重要且会再登场的', handler: tjUpsertEntry, phases: ['character', 'life'], outputSchema: { type: 'string', pattern: '^(?:已注册|已更新)：\\S[\\s\\S]*（\\S+[\\s\\S]*）'}, writes: 'tujian'},
  { name: 'tj_delete', spec: { description: '【落笔集合】图鉴下架：人物退场、物品耗损易主、任务完结时调用。条目移入归档区（数据保留可查，图鉴主货架不再显示，重新注册同名即回架）；状态与任务直接删除。', parameters: { type: 'object', properties: { name: { type: 'string', description: '要下架的名字（条目名/状态名/任务名）'}, type: { type: 'string', enum: ['条目', '状态', '任务'], description: '下架对象类型'}}, required: ['name', 'type']}}, exposure: 'deferred', handler: tjDelete, phases: ['character', 'life'], outputSchema: { type: 'string', pattern: '^(?:已下架归档：\\S[\\s\\S]*（数据保留，|已删除(?:状态|任务)：\\S)'}, writes: 'tujian'},
  // v1.3.67：tj_upsert_state 简化——只两个字段（name、value），只登修行页上有的项（五维、境界、寿元、年岁），写到 stats/cultivation；灵石走 [账]，任务不再走这个工具
  { name: 'tj_upsert_state', spec: { description: '【落笔集合】修行：登记修行页上的值，登完修行页上立刻看得见。同名即更新。只两个字段：name 项名，value 值。只登这 8 项：五维（身体、财产、心性、见识、关系，填数字）；境界（填文字如 筑基·中期）；寿元（填数字年数或文字说明）；年岁（填数字）。灵石余额由 [账] 记，不走这个工具；任务（修行目标、悬念）不再走这个工具。', parameters: { type: 'object', properties: { name: { type: 'string', description: '项名：身体/财产/心性/见识/关系/境界/寿元/年岁'}, value: { type: 'string', description: '当前值：数字（如 62）或文字（如 筑基·中期）'}}, required: ['name', 'value']}}, exposure: 'direct', scope: '写修行页的值，只登修行页上有的项', handler: tjUpsertState, phases: ['character', 'life'], outputSchema: { type: 'string', pattern: '^已登记：\\S[\\s\\S]* = \\S'}, writes: 'cultivation'},
  // v1.3.16 档二：inspire_add + inspire_use → inspire（显式 action 枚举；action=新增时填 text 与 usableAt，action=标已用时填 usedAt）
  { name: 'inspire', spec: { description: '【落笔集合】灵感库：AI 自己管的点子库，不限题材。action 取 新增/标已用：新增是想到好点子就记，填 text（一句具体带钩子的情形，不是空泛点子）与 usableAt（可用在哪，哪段、哪种场面），同名即更新内容、不改状态；标已用是把一条已写进正文的灵感标为已用，填 usedAt（用在哪，章节/场面），只标真正写进正文的，别提前标。', parameters: { type: 'object', properties: { name: { type: 'string', description: '灵感短名，如 灵感3，自拟'}, action: { type: 'string', enum: ['新增', '标已用'], description: '记一条新灵感，还是把一条已用的标为已用'}, text: { type: 'string', description: '灵感内容，一句具体带钩子的情形（照种子格式）；action=新增时填'}, usableAt: { type: 'string', description: '可用在哪，哪段、哪种场面；action=新增时填'}, usedAt: { type: 'string', description: '用在哪，章节/场面；action=标已用时填'}}, required: ['name', 'action']}}, exposure: 'direct', scope: '写灵感库，只记带钩子的新点子或标已用', handler: inspire, phases: ['character', 'life'], outputSchema: { type: 'string', pattern: '^(?:已记灵感|已更新灵感|已标已用)：\\S'}, writes: 'inspirations'},
  { name: 'ev_close', spec: { description: '剧情事件收束：把仍有效的事件标记为已了结——任务最终完成、约定履行、伏笔揭晓。关闭不删除历史，仍可查询。', parameters: { type: 'object', properties: { id: { type: 'string', description: '事件 id'}, note: { type: 'string', description: '可选一句收束说明'}}, required: ['id']}}, exposure: 'deferred', handler: evClose, phases: ['character', 'life'], outputSchema: { type: 'string', pattern: '^(?:已关闭|该事件已是关闭态)：\\S[\\s\\S]* \\s*\\S'}, writes: 'events'},
  // v1.3.16 档二：ev_void + ev_correct → ev_revise（显式 action 枚举；action=作废时 reason 必填，action=修订时 summary 必填；ev_close 不动）
  { name: 'ev_revise', spec: { description: '剧情事件纠错：发现记录本身有误时使用。action 取 作废/修订：作废是无更正事实时用，不物理删除，保留作废原因、时间与原 id，作废为终态不可逆，reason 必填；修订是知道正确事实时用，原事件作废并留追溯，同时写入一条正确的新事件（追加式修订，不覆盖历史），summary 必填，kind/entities/importance 可选填更正后的值。', parameters: { type: 'object', properties: { id: { type: 'string', description: '事件 id'}, action: { type: 'string', enum: ['作废', '修订'], description: '作废还是修订'}, reason: { type: 'string', description: '作废原因（action=作废时必填，保留追溯）或修订原因（可选）'}, kind: { type: 'string', enum: EVENT_KINDS, description: '更正后的事件类型；action=修订时可选'}, summary: { type: 'string', description: '更正后的一句话事实简述；action=修订时必填'}, entities: { type: 'array', items: { type: 'string'}, description: '可选更正后的相关实体名'}, importance: { type: 'number', enum: [1, 2, 3], description: '可选重要性'}}, required: ['id', 'action']}}, exposure: 'deferred', handler: evRevise, phases: ['character', 'life'], outputSchema: { type: 'string', pattern: '^(?:(?:已作废|该事件已作废过)：\\S[\\s\\S]* [\\s\\S]+（[\\s\\S]+）|已修订：\\S[\\s\\S]* → E[0-9a-z]+（原记录已作废并保留追溯；新事实：\\s*\\S[\\s\\S]*）)$'}, writes: 'events'},
  { name: 'ev_conflict', spec: { description: '事实冲突核查：列出当前事实投影中无法自动判定的待确认冲突、伏笔揭晓提示与异常。配合 ev_revise / ev_close 处理。', parameters: { type: 'object', properties: {}, required: []}}, exposure: 'deferred', handler: evConflictHandler, phases: ['character', 'life'], outputSchema: { type: 'string', minLength: 1 }},
  { name: 'tj_generate_image', spec: { description: '【落笔集合】图鉴生图：为已注册条目生成卡面图（深度画图接口，与文字接口独立）。profile 按图鉴注册的九项逐项给实际内容，不用谁都能套的泛词；新角色面部特征须与已出过图的人物大部分不同；条目已有图且玩家未点名重画时不重复调用。画图分主要／次要两档：重要角色用主要，次要人物、路人用次要；不填默认主要。', parameters: { type: 'object', properties: { name: { type: 'string', description: '已注册条目名'}, profile: { type: 'string', description: '人物资料，像写小说一样写一个具体的人，按九项逐项给实际内容：性别／年龄及外貌年龄／脸型与五官／发型与发色／体态／服饰／随身配件／人物气质／当前伤势或特殊状态'}, subject: { type: 'string', description: '可选画面要点：姿态、持物、场景氛围等补充'}, model_choice: { type: 'string', enum: ['主要', '次要'], description: '画图模型档位：主要＝深度更强（重要角色），次要＝深度更弱、更省钱（次要角色）。缺省主要'}}, required: ['name']}}, exposure: 'deferred', handler: tjGenerateImageHandler, phases: ['character', 'life'], isAvailable: imageApiReady, outputSchema: { type: 'string', minLength: 1 }, writes: 'tujian'},
  { name: 'gen_name', spec: { description: '【按需定制起名】本地零成本命名引擎（已自动排除当前存档已用名，杜绝 AI 烂俗名与生僻字）。常规起新名优先直接取用本轮锚点中的「备用新名」（0 延迟、免往返）；仅在需要锁同族姓氏（surname）、锁辈分字（generationChar）、指定特殊风格（魔道/市井/世家/冷峻）或批量补名时再调用本工具。', parameters: { type: 'object', properties: { kind: { type: 'string', enum: [...NAME_KINDS], description: '起名类别' }, style: { type: 'string', enum: [...NAME_STYLES], description: '气质风格（缺省清雅）' }, gender: { type: 'string', enum: ['男', '女', '不限'], description: '仅人物类生效（缺省不限）' }, count: { type: 'integer', minimum: 1, maximum: 8, description: '返回候选数量（缺省 6）' }, surname: { type: 'string', description: '可选：锁定姓氏（同族人物命名）' }, generationChar: { type: 'string', description: '可选：锁定单字辈分（如“承”→南承德/南承业）' } }, required: ['kind'] } }, exposure: 'direct', scope: '只读定制起名（常规起名直接取锚点备用池，锁姓/辈分/特殊风格再调）', handler: genNameHandler, phases: ['character', 'life'], outputSchema: { type: 'string', minLength: 1 } },
  { name: 'web_search', spec: { description: '【按需查阅】联网搜索：查本轮剧情需要的现实事实（人名、地名、典故、物价、习俗）。只在故事里要用到、且本地规则书里没有时才用；搜到的只作参考，写进正文前先核对，不直接当设定。未接入搜索引擎时不开放调用。', parameters: { type: 'object', properties: { query: { type: 'string', description: '要查的问题，一句话'}}, required: ['query']}}, exposure: 'deferred', scope: '只读，查网上公开事实，按需', handler: webSearchHandler, phases: ['character', 'life'], isAvailable: isSearchReady, outputSchema: { type: 'string', minLength: 1 }},
  { name: 'read_link', spec: { description: '【按需查阅】读链接：读一个网页的正文，取回可用的事实。只在联网搜索给出的链接需要展开时才用；读到的只作参考，写进正文前先核对。未接入读链引擎时不开放调用。', parameters: { type: 'object', properties: { url: { type: 'string', description: '要读的网页地址'}}, required: ['url']}}, exposure: 'deferred', scope: '只读，读一个网页正文，按需', handler: readLinkHandler, phases: ['character', 'life'], isAvailable: isReadLinkReady, outputSchema: { type: 'string', minLength: 1 }},
  {
    name: TOOL_SEARCH_NAME,
    spec: {
      description: '按工具名或描述查找工具的完整用法：旧轮原文、纠错、结案、作废、立梯子、下架、生图、重抽、灵感列表都在后面。返回完整定义；直接按名调也行，不用先搜。',
      parameters: { type: 'object', properties: { query: { type: 'string', description: '工具名或描述中的关键词'}}, required: ['query']},
    },
    exposure: 'direct', scope: '只读，按名搜工具，拿完整用法',
    handler: toolSearchHandler,
    phases: ['character', 'life'],
    outputSchema: { type: 'string', minLength: 1, pattern: '^\\[[\\s\\S]*\\]$' },
  },
  { name: 'read_skill', spec: { description: '按名读一个技能的正文：写打斗、写对话、写悬念。技能只给名与一句话描述常驻提示词，正文读到后当轮有效，写正文时照着用。', parameters: { type: 'object', properties: { name: { type: 'string', enum: ['写打斗', '写对话', '写悬念'], description: '技能名'}}, required: ['name']}}, exposure: 'direct', scope: '只读，按名读一个技能的正文，当轮有效', handler: readSkillHandler, phases: ['character', 'life'], outputSchema: { type: 'string', minLength: 1 }},
  { name: 'get_context_remaining', spec: { description: '【按需自查】查本轮上下文预算还剩多少字（字数档口径）：想得太多、调得太多之前先查剩余额度，剩得少就收着写、优先写出正文。算不出来时明确返回 unknown，不编数字。', parameters: { type: 'object', properties: {}, required: []}}, exposure: 'direct', scope: '只读，查本轮上下文剩余额度', handler: getContextRemainingHandler, phases: ['character', 'life'], outputSchema: { type: 'string', minLength: 1 }},
  { name: 'plan_update', spec: { description: '列自己的打算：每项一句目标加状态（待办/进行中/已完成），整表替换，每圈可更新；清单随存档走，下一轮能看到上一轮的打算。', parameters: { type: 'object', properties: { items: { type: 'array', items: { type: 'object', properties: { content: { type: 'string', description: '一句目标' }, status: { type: 'string', enum: ['待办', '进行中', '已完成'], description: '状态' } }, required: ['content', 'status'] }, description: '打算清单，最多 5 项；空数组清掉打算' } }, required: ['items'] }}, exposure: 'direct', scope: '写打算，列本轮要做的事、自己打勾', handler: planUpdateHandler, phases: ['character', 'life'], outputSchema: { type: 'string', pattern: '^已更新打算：[0-9]+ 项' }, writes: 'plan' },
];

/** 游戏注册表实例：23 个工具在模块载入时注册进全局层。 */
export const toolRegistry = new ToolRegistry();
for (const reg of GAME_TOOL_REGISTRATIONS) toolRegistry.register(reg);

/** 作用域键：修仙题材没有作用域层（全局层即全量），非修仙题材以题材 id 为作用域键。 */
export function genreScopeKey(genre: GenreId): ToolScopeKey | undefined {
  return isXianxia(genre)? undefined: genre;
}

/** tool_search 的执行入口（tools.ts 的 searchTools 与 tool_search 处理函数共用）：
注册表搜出匹配，投影成旧形状的 tools JSON。 */
export function searchToolsInRegistry(query: unknown, loadedNames: Set<string> | undefined, genre: GenreId, phase?: GameState['phase']): string {
  const matches = toolRegistry.search(query, { scope: genreScopeKey(genre), phase, loadedNames});
  return JSON.stringify(createToolsJson(matches.map(toLegacyDefinition)));
}

/* ═══════════ 旧形状导出（从注册表派生，tools.ts 与测试继续用） ═══════════ */

/** 旧 TOOL_DEFINITIONS 形状：注册表顺序即原 TOOL_CATALOG 顺序；output_schema 由
各工具的 outputSchema 派生（写工具 pattern、读工具 minLength，同一份投影）。
这份投影只给执行层校验用，createToolsJson 不把它发给模型。 */
export const TOOL_DEFINITIONS: readonly ToolDefinition[] = GAME_TOOL_REGISTRATIONS.map(toLegacyDefinition);

/** 旧 TOOL_STAGE_PHASES 形状：从各注册的 phases 派生；键与 TOOL_DEFINITIONS 的名字一一对应，
漏配会在测试里被发现（tests/kernelStagePermissions.test.ts）。 */
export const TOOL_STAGE_PHASES: Record<string, readonly GameState['phase'][]> = Object.fromEntries(
  GAME_TOOL_REGISTRATIONS.map(reg => [reg.name, reg.phases]),
);
