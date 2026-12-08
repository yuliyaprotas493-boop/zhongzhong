> **路线说明（2026-11-21 更新）**：本文档为立项阶段的规划稿（Vue 3 + Pinia 方向）。当前仓库主线（main）已定为 Vue 3 实现并完成合并；文档描述与实际代码不一致时，以代码为准。

# Second Chance

## 系统架构设计说明书（ARCHITECTURE.md）

| 项目 | 内容 |
| --- | --- |
| 文档版本 | V1.0 |
| 项目名称 | Second Chance |
| 项目定位 | AI 辅助的双时间线交互式人生决策模拟应用 |
| 部署平台 | Qoder Sites |
| 文档状态 | 初稿，待技术评审 |
| 编写依据 | 《Second Chance 软件需求规格说明书 V1.0》（`docs/SRS-Second-Chance-V1.0.md`） |

---

## 1. 文档概述

### 1.1 编写目的

本文档用于定义 Second Chance 项目的整体软件架构，明确系统分层、功能模块、模块间通信方式、核心数据结构、业务执行流程以及 AI 集成方案。

本文档以《Second Chance 软件需求规格说明书 V1.0》为主要依据，为后续编码实现、模块开发、测试和部署提供统一的技术指导。

### 1.2 架构设计原则

系统架构遵循以下原则：

| 原则 | 说明 |
| --- | --- |
| 前端优先 | 第一阶段采用纯前端架构，降低开发和部署成本 |
| 模块化 | 将叙事、决策、时间线、状态管理等功能独立拆分 |
| 核心逻辑独立 | 关键业务规则不依赖 AI 模型 |
| AI 松耦合 | AI 作为叙事辅助组件，不直接控制系统核心状态 |
| 数据驱动 | 故事内容、场景、选择和事件尽可能采用结构化数据 |
| 状态可恢复 | 支持快照、回溯、存档和历史分支恢复 |
| 可扩展 | 为未来后端服务、多用户和实时 AI 能力预留接口 |

### 1.3 第一阶段技术约束

第一阶段采用轻量级 Web 应用架构。

- 不建设独立后端服务。
- 不部署独立数据库。
- 不实现复杂用户认证系统。
- 使用浏览器本地存储保存用户进度。
- 通过 Qoder Sites 等静态托管平台部署。
- AI 能力采用可替换的服务接口，不与核心业务逻辑绑定。

特别说明：

纯前端部署不能安全地保存公共 AI API Key。任何需要实时调用第三方模型的功能，都必须考虑密钥保护。第一阶段可以采用预生成内容、开发期 AI 辅助，或者由用户自行配置受保护的本地调用环境。面向所有访问者开放的实时 AI 服务，应在后续引入安全的服务端代理。

---

## 2. 总体系统架构

### 2.1 架构概览

Second Chance 采用分层、模块化的前端架构。

系统划分为五个主要层次：

1. 展示层（Presentation Layer）
2. 应用协调层（Application Layer）
3. 核心业务层（Core Domain Layer）
4. AI 服务层（AI Service Layer）
5. 数据持久化层（Persistence Layer）

各层职责相对独立，通过明确的接口进行通信。

### 2.2 系统架构图

```mermaid
flowchart TB

    User["用户"]

    subgraph Frontend["Second Chance Web Application"]

        subgraph Presentation["展示层 Presentation Layer"]
            Pages["页面组件 Pages"]
            Components["通用组件 Components"]
            Views["时间线与结果视图"]
        end

        subgraph Application["应用协调层 Application Layer"]
            StoryController["故事流程协调器"]
            DecisionController["决策协调器"]
            SaveController["存档协调器"]
        end

        subgraph Core["核心业务层 Core Domain Layer"]
            StoryEngine["故事引擎"]
            DecisionEngine["决策引擎"]
            TimelineEngine["双时间线引擎"]
            StateEngine["状态管理引擎"]
            CausalityEngine["因果关系引擎"]
            EndingEngine["结局计算引擎"]
            ReplayEngine["回溯引擎"]
        end

        subgraph AI["AI 服务层 AI Service Layer"]
            NarrativeService["叙事生成服务"]
            ContextManager["上下文管理器"]
            PromptManager["提示词管理器"]
            AIAdapter["AI Provider Adapter"]
        end

        subgraph Data["数据持久化层 Persistence Layer"]
            StoryData["故事静态数据"]
            LocalStorage["localStorage"]
            IndexedDB["IndexedDB（预留）"]
        end

    end

    ExternalAI["外部 AI 模型服务"]

    User --> Pages
    Pages --> StoryController
    Pages --> DecisionController
    Pages --> SaveController

    StoryController --> StoryEngine
    DecisionController --> DecisionEngine

    DecisionEngine --> TimelineEngine
    TimelineEngine --> StateEngine
    TimelineEngine --> CausalityEngine

    StoryEngine --> EndingEngine
    TimelineEngine --> ReplayEngine

    StoryEngine --> NarrativeService
    NarrativeService --> ContextManager
    NarrativeService --> PromptManager
    NarrativeService --> AIAdapter
    AIAdapter -.->|运行时调用，第一阶段默认不启用| ExternalAI

    StoryEngine --> StoryData
    SaveController --> LocalStorage
    SaveController -.-> IndexedDB
```

### 2.3 各层职责

#### 2.3.1 展示层

负责用户界面与交互体验。

主要功能：

- 首页和故事选择。
- 故事场景展示。
- 用户决策交互。
- 双时间线可视化。
- 角色和世界状态展示。
- 结局展示。
- 历史分支和回溯界面。
- 存档管理。

展示层不直接执行复杂业务规则。

例如，用户点击一个决策选项时，页面只负责将选择提交给应用协调层，不自行修改时间线状态。

#### 2.3.2 应用协调层

负责组织一次完整的用户操作。

主要功能：

- 启动故事。
- 加载当前场景。
- 接收用户选择。
- 协调两条时间线推进。
- 请求 AI 生成叙事。
- 保存用户进度。
- 恢复历史存档。

这一层负责协调不同业务模块，但不负责实现具体的状态计算规则。

#### 2.3.3 核心业务层

这是整个系统最重要的部分。

核心业务层不依赖 Vue 组件，也不直接依赖具体 AI 服务。

主要包含：

- 故事引擎。
- 决策引擎。
- 时间线引擎。
- 状态管理引擎。
- 因果关系引擎。
- 结局计算引擎。
- 回溯引擎。

核心业务层必须保证：即使 AI 服务不可用，系统仍然能够按照预定义规则完成故事推进、状态更新和结局计算。

#### 2.3.4 AI 服务层

负责所有与 AI 模型交互的功能。

主要包括：

- 叙事生成。
- 人物对话生成。
- 场景描述生成。
- 决策结果解释。
- 历史上下文整理。
- 提示词管理。
- 模型接口适配。

AI 服务层不拥有核心业务状态的最终修改权。

#### 2.3.5 数据持久化层

负责故事数据和用户进度的保存。

分为两类：

**静态故事数据**

保存预先设计的故事内容：

- 故事基本信息。
- 场景定义。
- 决策选项。
- 事件定义。
- 状态变量定义。
- 分支规则。
- 结局条件。

**用户运行数据**

保存用户实际体验产生的数据：

- 当前故事进度。
- 两条时间线状态。
- 用户决策记录。
- 事件触发记录。
- 历史快照。
- 当前分支。
- 已解锁结局。

第一阶段使用浏览器本地存储，不依赖远程数据库。

---

## 3. 核心业务模块设计

### 3.1 故事引擎 Story Engine

故事引擎负责管理整个故事的运行过程。

主要职责：

1. 加载故事配置。
2. 初始化故事运行环境。
3. 创建初始时间线。
4. 获取当前可用场景。
5. 组织场景推进。
6. 管理故事结束条件。
7. 协调其他业务模块。

故事引擎是业务流程的主要入口，但不应该承担所有具体计算。

建议接口：

```typescript
interface StoryEngine {
  initialize(storyId: string): Promise<StorySession>;

  getCurrentScene(sessionId: string): Scene | null;

  advance(sessionId: string, decisionId: string): Promise<AdvanceResult>;

  getStoryProgress(sessionId: string): StoryProgress;
}
```

### 3.2 决策引擎 Decision Engine

决策引擎负责处理用户选择。

主要职责：

- 获取当前场景的决策选项。
- 验证选择是否合法。
- 确定另一条时间线对应的选择。
- 将决策提交给双时间线引擎。
- 记录用户决策历史。

决策映射分为三种方式：

| 类型 | 说明 |
| --- | --- |
| 明确相反选项 | 用户选择 A 后，另一条时间线执行预定义的相反选项 |
| 预定义映射 | 故事设计者提前定义两条时间线的对应选择 |
| 独立分支映射 | 两条时间线根据各自状态选择不同的可行决策 |

需要注意：

两条时间线并不要求始终存在完全对应的选项。

例如，Timeline A 中的某个选择可能导致人物离开，而 Timeline B 中对应的情境可能已经发生变化，因此需要使用不同的决策映射。

决策引擎必须保证选择经过规则校验后，才能进入状态更新阶段。

### 3.3 双时间线引擎 Timeline Engine

双时间线是 Second Chance 最核心的业务模块。

系统维护两条具有共同历史起点、但拥有独立状态和事件历史的时间线。

#### 3.3.1 时间线定义

**Timeline A：实际选择路径**

代表用户在交互过程中主动选择的路径。

**Timeline B：另一种可能路径**

代表在同一决策时刻，采用另一种合理选择后所形成的模拟路径。

两条时间线在初始阶段共享相同的历史背景。

首次产生分歧后，分别维护自己的状态。

#### 3.3.2 时间线数据结构

```typescript
interface Timeline {
  id: string;

  type: "A" | "B";

  currentSceneId: string;

  currentState: WorldState;

  decisionHistory: DecisionRecord[];

  eventHistory: EventRecord[];

  causalityGraph: CausalityNode[];

  snapshotHistory: TimelineSnapshot[];

  status: "active" | "completed";
}
```

#### 3.3.3 双时间线推进机制

当用户在 Timeline A 中作出选择时：

1. 决策引擎接收用户选择。
2. 校验当前决策是否合法。
3. 根据决策映射规则确定 Timeline B 对应的选择。
4. 分别向两条时间线提交决策。
5. 两条时间线独立计算状态变化。
6. 分别检查事件触发条件。
7. 分别确定下一场景。
8. 保存两条时间线的新状态。
9. 返回结果供展示层渲染。

双时间线推进流程：

```mermaid
flowchart TD

    A["用户作出选择"]
    B["决策合法性校验"]
    C["决策映射"]
    D["Timeline A 决策"]
    E["Timeline B 对应决策"]

    F["A 状态更新"]
    G["B 状态更新"]

    H["A 事件检查"]
    I["B 事件检查"]

    J["保存两条时间线"]
    K["展示双线结果"]

    A --> B
    B --> C

    C --> D
    C --> E

    D --> F
    E --> G

    F --> H
    G --> I

    H --> J
    I --> J

    J --> K
```

#### 3.3.4 时间线独立性

必须遵守以下规则：

- A 和 B 拥有独立的状态对象。
- A 的状态变化不能直接修改 B。
- 两条时间线分别记录决策历史。
- 两条时间线分别记录事件历史。
- 同一次用户决策可以同时触发两条时间线更新。
- 两条时间线可以出现不同的场景、事件和人物关系。
- 两条时间线可以在叙事层面出现相似或汇合的情境，但不自动合并历史状态。

特别强调：

**同步推进不等于同步演化。**

两条时间线可以由同一次用户操作触发，但必须根据各自的历史和当前状态独立演化。

### 3.4 状态管理引擎 State Engine

状态管理引擎负责维护故事世界中的结构化数据。

状态可以包括：

- 人物关系。
- 角色属性。
- 经济状况。
- 职业发展。
- 地理位置。
- 重要物品。
- 社会关系。
- 当前事件状态。
- 其他故事特定变量。

建议采用可扩展的状态结构：

```typescript
interface WorldState {
  variables: Record<string, number | string | boolean>;

  characterStates: Record<string, CharacterState>;

  relationshipStates: Record<string, number>;

  flags: Record<string, boolean>;
}
```

状态变化必须由预定义规则或经过验证的业务指令执行。

不允许 AI 直接修改 WorldState。

数值型状态应定义合法范围并施加约束（见 SRS 4.6.4 与附录 A.2）。

状态更新需要支持：

- 状态初始化。
- 状态修改。
- 状态查询。
- 条件判断。
- 状态快照。
- 状态恢复。

### 3.5 因果关系引擎 Causality Engine

因果关系引擎负责记录重要决策与后续事件之间的关联。

例如：

```
选择离开原来的城市
        ↓
失去原有工作机会
        ↓
进入新的职业环境
        ↓
结识新的合作伙伴
        ↓
形成不同的人生发展路径
```

系统应区分：

- 直接结果：选择直接导致的变化。
- 间接结果：由前序事件进一步引发的变化。
- 延迟结果：经过若干场景后才触发的变化。
- 偶发事件：在特定条件下出现的非必然事件。

因果关系节点建议包含：

```typescript
interface CausalityNode {
  id: string;

  timelineId: string;

  sourceId?: string;

  targetId?: string;

  type: "decision" | "event" | "state_change";

  description: string;

  timestamp: number;
}
```

该模块主要负责建立结构化关联。

AI 可以帮助解释这些关联，但不能凭空修改已经记录的因果关系。

### 3.6 结局计算引擎 Ending Engine

结局计算引擎负责判断故事是否满足结束条件。

主要职责：

- 检查故事结束条件。
- 检查关键状态。
- 判断结局触发规则。
- 计算不同时间线的结局。
- 生成结局所需的结构化数据。

结局由规则决定，而不是让 AI 自由判断（与 SRS 4.11.5 一致）。

AI 可以负责结局文案的表达和补充说明。

两条时间线应独立计算结局。

系统不应使用单一总分评价哪一种人生更好。

### 3.7 回溯引擎 Replay Engine

回溯引擎负责恢复历史状态并重新推进故事。

回溯作用于**两条时间线**：恢复目标决策节点之前 A、B 各自的状态快照，并清理其后派生数据（与 SRS 4.10.3 一致）。

核心机制：

1. 用户选择需要回溯的历史节点。
2. 系统读取两条时间线对应的历史快照。
3. 恢复该时间点的世界状态。
4. 清理该节点之后的派生状态和事件。
5. 保留必要的历史版本信息。
6. 允许用户重新作出选择。
7. 重新计算后续发展。

回溯不应该直接删除所有历史记录。

系统需要区分：

- 当前有效路径。
- 已放弃的历史分支。
- 历史快照。
- 新生成的分支。

这样才能支持未来的分支对比和历史回顾。

---

## 4. AI 服务架构

### 4.1 AI 的定位

AI 是 Second Chance 的叙事辅助模块，而不是核心业务引擎。

AI 主要负责：

1. 场景叙事生成。
2. 人物对话生成。
3. 事件描述。
4. 决策后果解释。
5. 时间线差异总结。
6. 上下文理解。
7. 语言表达优化。

AI 不负责：

- 决定用户是否可以作出某项选择。
- 直接修改世界状态。
- 自行创建未经验证的核心事件。
- 修改历史决策记录。
- 决定状态变量的真实数值。
- 擅自改变时间线历史。
- 绕过规则触发结局。

### 4.2 AI 服务模块

AI 服务层建议拆分为四个部分。

#### 4.2.1 Narrative Service

负责生成最终展示给用户的叙事内容。

输入：

- 当前场景。
- 时间线状态摘要。
- 当前事件。
- 已验证的状态变化。
- 人物信息。
- 叙事要求。

输出：

- 场景描述。
- 人物对话。
- 事件说明。
- 决策结果叙述。

#### 4.2.2 Context Manager

负责管理 AI 所需的上下文。

不建议每次请求都传递完整故事历史。

上下文应包括：

- 故事背景。
- 当前场景。
- 当前时间线摘要。
- 重要人物信息。
- 最近发生的事件。
- 关键历史决策。
- 当前任务要求。

对于较长的故事，可以采用摘要与关键事件组合的方式管理上下文。

需要注意：

**Timeline A 和 Timeline B 的上下文必须严格隔离**，不能将一条时间线的独有经历误传给另一条时间线。

#### 4.2.3 Prompt Manager

负责统一管理提示词。

建议按照功能划分：

```
prompts/
├── system/
│   ├── narrative-system.md
│   └── character-system.md
│
├── tasks/
│   ├── scene-generation.md
│   ├── dialogue-generation.md
│   ├── consequence-explanation.md
│   └── timeline-comparison.md
│
└── templates/
    ├── timeline-context.md
    └── story-context.md
```

提示词不应该散落在 Vue 组件或业务逻辑中。

不同故事可以使用不同的叙事风格配置，但必须遵守统一的系统规则。

#### 4.2.4 AI Provider Adapter

负责屏蔽不同 AI 模型之间的接口差异。

建议定义统一接口：

```typescript
interface AIProvider {
  generate(request: AIRequest): Promise<AIResponse>;
}
```

未来可以根据需要接入不同模型服务。

业务模块不应该直接依赖某个具体模型厂商的 SDK。

### 4.3 AI 数据处理流程

```mermaid
flowchart TD

    A["业务模块产生叙事请求"]
    B["Context Manager 获取上下文"]
    C["Prompt Manager 组合提示词"]
    D["AI Provider Adapter"]
    E["外部 AI 模型"]
    F["接收模型输出"]
    G["输出格式校验"]
    H["内容安全与业务约束检查"]
    I["返回叙事内容"]
    J["前端展示"]

    A --> B
    B --> C
    C --> D
    D --> E
    E --> F
    F --> G
    G --> H
    H --> I
    I --> J
```

AI 输出应尽量采用结构化格式。

例如：

```typescript
interface NarrativeResponse {
  title: string;

  description: string;

  dialogues: Dialogue[];

  eventExplanation?: string;

  timelineId: string;
}
```

如果输出不符合预期格式，应进行有限次数的修复或回退到预设文案。

AI 输出不能直接作为核心状态更新指令执行。

### 4.4 AI 不可用时的降级机制

系统必须考虑 AI 服务不可用的情况。

包括：

- 网络连接失败。
- 请求超时。
- 模型服务异常。
- 输出格式错误。
- 请求额度不足。

降级方案：

1. 优先使用预设叙事内容。
2. 保留已经完成的状态更新。
3. 不重复执行已经提交的决策。
4. 允许用户重新请求叙事内容。
5. 明确告知用户当前使用的是预设内容。

AI 服务失败不能导致整个故事进度丢失。

---

## 5. 数据架构设计

### 5.1 数据分类

系统数据划分为三类：

| 数据类别 | 内容 | 存储方式 |
| --- | --- | --- |
| 故事静态数据 | 场景、决策、人物、事件和结局规则 | JSON / TypeScript 数据 |
| 运行时数据 | 当前状态、时间线、事件和决策记录 | 内存状态 |
| 持久化数据 | 存档、快照、历史分支和用户设置 | localStorage（第一阶段）/ IndexedDB（预留） |

### 5.2 核心数据实体

建议建立以下核心数据实体：

```
Story
  ├── Scene
  │     ├── Decision
  │     └── Event
  │
  ├── Character
  ├── StateDefinition
  ├── EventDefinition
  └── EndingDefinition

StorySession
  ├── Timeline A
  │     ├── WorldState
  │     ├── DecisionHistory
  │     ├── EventHistory
  │     └── SnapshotHistory
  │
  └── Timeline B
        ├── WorldState
        ├── DecisionHistory
        ├── EventHistory
        └── SnapshotHistory
```

### 5.3 存档结构

建议采用版本化存档结构（字段与 SRS 附录 A.3 对齐）：

```typescript
interface SaveData {
  saveVersion: string;      // 存档结构版本，用于迁移判断

  saveId: string;

  storyId: string;

  storyVersion: string;     // 故事内容版本，用于兼容性检查

  createdAt: number;

  updatedAt: number;

  finished: boolean;        // 当前存档对应的故事是否已完成

  session: StorySession;
}
```

版本化设计用于支持未来数据结构调整。

当读取旧版本存档时，应先检查版本，再决定是否需要迁移。

存档损坏或版本不兼容时，应明确告知原因并提供「重新开始」入口，不得出现白屏或崩溃（见 SRS 4.13.5）。

### 5.4 存储方案

第一阶段以 **localStorage** 承载全部本地数据（用户设置与完整存档），与 SRS 4.13.3 的「优先采用 localStorage」保持一致。

理由：单次体验的存档体积小（状态、记录与快照序列化后通常远小于浏览器限额），实现简单，调试直观。

**IndexedDB** 作为预留升级路径，出现以下情况时启用：

- 快照与历史分支数量显著增长，序列化体积接近存储限额。
- 需要缓存大量 AI 叙事内容。
- localStorage 写入出现性能或配额压力。

降级要求（与 SRS 4.13.7 一致）：当浏览器不支持或禁用本地存储（隐私模式、配额受限）时，系统以内存模式继续运行当次体验，并明确提示进度不会被保存。

具体存储策略应根据实际数据规模确定。

---

## 6. 前端技术架构

### 6.1 技术选型

| 技术 | 用途 |
| --- | --- |
| Vue 3 | 前端框架 |
| TypeScript | 类型系统 |
| Vite | 构建工具 |
| PNPM | 包管理工具 |
| Vue Router | 页面路由（Hash 模式，适配静态托管） |
| Pinia | 全局状态管理（按实际需要采用） |
| 原生 CSS | 样式和视觉系统 |
| localStorage | 轻量级本地配置与第一阶段存档 |
| IndexedDB | 复杂存档持久化（预留） |
| Vitest | 单元测试 |
| Playwright | 端到端测试（可选，视项目周期取舍） |

不建议为了追求技术复杂度而引入不必要的框架。

第一阶段不要求使用 SCSS、微前端或复杂状态管理框架。

### 6.2 建议项目目录

```
SecondChance/
│
├── public/
│   └── assets/
│
├── src/
│   │
│   ├── app/
│   │   ├── router/
│   │   └── providers/
│   │
│   ├── components/
│   │   ├── common/
│   │   ├── story/
│   │   ├── timeline/
│   │   ├── decision/
│   │   └── ending/
│   │
│   ├── pages/
│   │   ├── HomePage.vue
│   │   ├── StoryPage.vue
│   │   ├── TimelinePage.vue
│   │   ├── EndingPage.vue
│   │   └── SettingsPage.vue
│   │
│   ├── engines/
│   │   ├── story/
│   │   ├── decision/
│   │   ├── timeline/
│   │   ├── state/
│   │   ├── causality/
│   │   ├── ending/
│   │   └── replay/
│   │
│   ├── services/
│   │   ├── ai/
│   │   │   ├── AIProvider.ts
│   │   │   ├── NarrativeService.ts
│   │   │   ├── ContextManager.ts
│   │   │   └── PromptManager.ts
│   │   │
│   │   └── storage/
│   │       ├── SaveService.ts
│   │       └── IndexedDBAdapter.ts
│   │
│   ├── stores/
│   │
│   ├── data/
│   │   ├── stories/
│   │   └── schemas/
│   │
│   ├── types/
│   │
│   ├── utils/
│   │
│   ├── styles/
│   │
│   └── main.ts
│
├── prompts/
│   ├── system/
│   ├── tasks/
│   └── templates/
│
├── tests/
│   ├── unit/
│   ├── integration/
│   └── e2e/
│
├── docs/
│   ├── SRS-Second-Chance-V1.0.md
│   ├── ARCHITECTURE.md
│   └── CONTENT-DESIGN.md
│
├── package.json
├── pnpm-lock.yaml
├── tsconfig.json
├── vite.config.ts
└── README.md
```

以上目录为建议结构，具体目录可以随着实现调整。

### 6.3 模块依赖约束

为避免项目逐渐变成相互依赖的代码集合，需要明确依赖规则：

1. 页面组件不能直接修改核心业务状态。
2. 核心业务引擎不能依赖 Vue 组件。
3. 核心业务引擎不能直接调用 AI 模型。
4. AI 服务不能直接修改时间线状态。
5. 存档模块不能自行决定故事业务规则。
6. 静态故事数据不能依赖具体页面组件。
7. 公共类型应统一维护，避免重复定义。

建议依赖方向：

```
Pages / Components
        ↓
Application Layer
        ↓
Core Domain Layer
        ↓
Types / Domain Contracts

Application Layer
        ↓
AI Services / Storage Services
```

核心业务层应尽可能保持纯 TypeScript，减少对浏览器环境和框架的依赖。

---

## 7. 关键业务流程

### 7.1 故事初始化流程

```
用户选择故事
    ↓
读取故事静态配置
    ↓
创建 StorySession
    ↓
初始化 Timeline A
    ↓
初始化 Timeline B
    ↓
创建共同初始状态
    ↓
生成初始快照
    ↓
进入第一个场景
    ↓
展示故事内容
```

### 7.2 用户决策流程

```
用户阅读场景
    ↓
查看可选决策
    ↓
选择一个选项
    ↓
验证决策合法性
    ↓
确定 Timeline B 对应决策
    ↓
分别更新 A / B 状态
    ↓
分别检查事件和场景条件
    ↓
生成新的时间线状态
    ↓
请求叙事服务
    ↓
保存运行数据
    ↓
展示两条时间线的变化
```

### 7.3 回溯流程

```
用户选择历史节点
    ↓
读取 A / B 两条时间线的历史快照
    ↓
恢复目标时间点状态（双线同步恢复）
    ↓
清理后续派生数据
    ↓
创建新的有效分支
    ↓
重新作出选择
    ↓
重新推进两条时间线
    ↓
保存新分支
```

### 7.4 结局生成流程

```
时间线达到结束条件
    ↓
Ending Engine 检查状态
    ↓
匹配结局规则
    ↓
分别确定 A / B 结局
    ↓
请求 AI 生成结局叙事
    ↓
展示双线结局
    ↓
生成差异对照分析
```

---

## 8. 安全性与可靠性设计

### 8.1 AI 安全边界

AI 返回内容必须经过格式校验。

不得直接将模型返回的内容作为可执行代码或核心业务指令。

核心状态修改只能由业务引擎执行。

### 8.2 数据可靠性

- 关键决策完成后及时保存。
- 重要状态变更前后维护快照。
- 存档需要具备版本标识。
- 存档恢复前检查数据完整性。
- 对异常存档提供恢复或重置机制。

### 8.3 隐私保护

第一阶段尽量不收集用户个人信息。

本地存档默认保存在用户设备中。

不引入第三方统计或追踪脚本。

如果未来接入第三方 AI 服务，需要明确告知用户哪些故事内容和上下文会被发送给模型服务商。

### 8.4 异常处理

系统至少需要处理：

- 故事配置缺失。
- 决策选项无效。
- 状态更新失败。
- 时间线推进失败。
- 存档读取失败。
- 存档版本不兼容。
- 本地存储不可用（隐私模式、配额受限）：以内存模式降级运行并明确提示（见 SRS 4.13.7）。
- AI 请求失败。
- AI 输出格式异常。

对于关键状态更新，应避免出现只更新 A 而 B 更新失败，却仍然将本次决策标记为完整成功的情况。

建议采用事务式的推进流程：先计算两条时间线的候选结果，通过校验后再统一提交。

---

## 9. 部署架构

### 9.1 第一阶段部署

采用静态网站部署方式，目标托管平台为 **Qoder Sites**（不使用 GitHub Pages，不维护 gh-pages 分支，不依赖 CI 部署工作流）。

```
开发环境
    ↓
PNPM 安装依赖
    ↓
Vite Build（输出 dist 静态资源）
    ↓
发布至 Qoder Sites 站点
    ↓
冒烟验证（首页访问 / 路由刷新 / 静态资源 / 本地存档）
    ↓
用户浏览器访问
```

第一阶段不需要独立服务器和数据库。

静态托管适配要点：构建使用相对路径 base（兼容根路径与子路径部署）；路由采用 Hash 模式，保证刷新与深链接可用。

### 9.2 后续扩展架构

如果未来需要面向公众提供实时 AI 服务、跨设备同步或账号体系，可以扩展为：

```mermaid
flowchart TB

    User["用户浏览器"]

    subgraph Frontend["前端应用"]
        UI["Vue 3 Application"]
        Core["Core Business Engines"]
        Local["Local Storage"]
    end

    subgraph Backend["未来后端服务"]
        API["API Gateway"]
        Auth["Authentication"]
        StoryAPI["Story Service"]
        AIService["AI Proxy Service"]
        SaveAPI["Save Service"]
    end

    DB["Database"]
    AI["External AI Provider"]

    User --> UI
    UI --> Core
    Core --> Local

    UI --> API

    API --> Auth
    API --> StoryAPI
    API --> AIService
    API --> SaveAPI

    StoryAPI --> DB
    SaveAPI --> DB
    AIService --> AI
```

未来后端可能承担：

- AI API 密钥保护。
- 用户认证。
- 云端存档。
- 多设备同步。
- 故事内容管理。
- 用户数据管理。
- AI 请求限流。
- 使用量统计。

但这些能力不属于第一阶段的必要实现范围。

---

## 10. 测试架构

测试应围绕核心业务逻辑优先展开。

### 10.1 单元测试

重点测试：

- 决策合法性判断。
- 决策映射。
- 状态更新。
- 时间线独立性。
- 事件触发条件。
- 因果关系记录。
- 结局条件。
- 快照恢复。

### 10.2 集成测试

重点测试：

- 双时间线完整推进。
- A/B 状态隔离。
- 不同分支的独立演化。
- AI 输出与业务引擎的协作。
- 存档和恢复。
- 回溯后的重新推进。

### 10.3 端到端测试

模拟完整用户流程：

1. 进入首页。
2. 选择故事。
3. 开始体验。
4. 作出多次决策。
5. 查看双时间线变化。
6. 回溯历史节点。
7. 重新作出选择。
8. 到达结局。
9. 查看双线对照分析。
10. 刷新页面并恢复存档。

端到端测试（Playwright）为可选项，视项目周期取舍。

---

## 11. 架构演进规划

建议将架构建设分为四个阶段。

> 本章阶段编号描述架构建设顺序，与 README 中产品开发路线（Phase 1–7）相互独立。

| 阶段 | 主要内容 | 目标 |
| --- | --- | --- |
| Phase 1 | 前端基础架构、故事引擎、状态管理 | 建立可运行的基础系统 |
| Phase 2 | 决策引擎、双时间线引擎、回溯机制 | 实现核心产品体验 |
| Phase 3 | AI 服务、上下文管理、提示词体系 | 增强动态叙事能力 |
| Phase 4 | 云端存档、后端代理、账号体系 | 支持进一步扩展 |

开发优先级应当是：

先保证双时间线机制正确，再引入 AI 增强叙事。

如果核心时间线和状态管理本身不可靠，即使 AI 能生成非常流畅的文字，也无法保证用户体验的一致性。

---

## 12. 待确认的架构决策

以下内容在进入正式开发前需要进一步确定。

| 编号 | 决策事项 | 当前建议 |
| --- | --- | --- |
| ADR-001 | 第一阶段是否建设后端 | 不建设 |
| ADR-002 | 核心业务逻辑是否独立于 Vue | 是 |
| ADR-003 | 双时间线是否独立维护状态 | 是 |
| ADR-004 | AI 是否拥有状态修改权限 | 否 |
| ADR-005 | AI 是否必须实时生成内容 | 否，允许预设内容降级 |
| ADR-006 | 本地存档采用什么方案 | localStorage 为主，预留 IndexedDB 升级（对齐 SRS 4.13.3） |
| ADR-007 | 是否支持回溯和历史分支 | 是 |
| ADR-008 | 是否预留多模型接口 | 是 |
| ADR-009 | 是否在第一阶段实现账号体系 | 否 |
| ADR-010 | 是否在第一阶段实现跨设备同步 | 否 |
| ADR-011 | 静态托管平台 | Qoder Sites（不使用 GitHub Pages） |

---

## 13. 架构总结

Second Chance 的核心并不是一个简单的 AI 聊天应用。

它本质上是一个由规则引擎驱动、由 AI 增强叙事、通过双时间线呈现不同人生发展路径的交互式模拟系统。

整个架构需要明确三个核心边界：

第一，**规则与叙事分离**。

规则决定发生了什么，AI 负责讲述发生了什么。

第二，**两条时间线独立演化**。

同一次用户决策可以触发两条时间线推进，但两条时间线必须分别维护状态、事件和历史。

第三，**核心系统不依赖 AI 存活**。

AI 可以增强体验，但不能成为故事运行的唯一基础。

最终目标是构建一个轻量、可靠、可扩展的系统，使 Second Chance 能够从一个简单的双线叙事 Demo，逐步发展为完整的 AI 辅助交互式决策模拟平台。
