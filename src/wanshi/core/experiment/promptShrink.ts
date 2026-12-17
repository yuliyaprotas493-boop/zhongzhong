/** Prompt-shrink experiment adapter (default off, settings toggle). Old-semantics
 * exact-match rows (好感/[选]5–7/出身天赋容貌/凡品默认/[关系]固定卡/交互块限量)
 * were removed 2026-12-15: their sources no longer exist in the current contract
 * and their targets would re-teach retired formats if they ever hit again. */

export interface PromptShrinkSignals {
  adaptationMissing?: boolean;
  riskSignal?: boolean;
  publicAction?: boolean;
  newMajorCharacter?: boolean;
  endingPhase?: boolean;
  fullRevisionRequested?: boolean;
  chartRequested?: boolean;
  /** 本轮有交易信号：07.8 记账指针保留不压缩（[账] 掉档根治）。 */
  transactionSignal?: boolean;
}

export interface PromptShrinkOptions {
  enabled?: boolean;
  /** Keep each exact final-view clause once, at its existing final position. */
  singleCopyFinal?: boolean;
  /** Gate sections by runtime signals */
  gateBySignal?: boolean;
  /** Compress redundant clusters to pointers */
  compressRedundancy?: boolean;
  /** Transfer programmable facts to code, keep only semantics */
  transferProgrammable?: boolean;
  /** Shrink toolGuide projection (keep stage/permission summary only) */
  shrinkToolGuide?: boolean;
}

/** contractFinal 单份化（默认去重，不等 shrink 开关）：末段三条是主合同原样
 * 摘录，整包里只留末尾一份，合同正文里的同文删掉，省约 820 字且红线仍在
 * 最末端。全有全无精确匹配：任一条在正文里不是恰好出现一次（消融变体、
 * 已去重、文本已改）就整份恒等返回，绝不删改过的合同。 */
export function dedupeContractFinal(contract: string, contractFinal: string): string {
  if (!contract || !contractFinal) return contract;
  const clauses = contractFinal.split('\n\n').filter(clause => contract.split(clause).length === 2);
  if (!clauses.length) return contract;
  let out = contract;
  for (const clause of clauses) out = out.replace(clause, '');
  return out.replace(/\n{3,}/g, '\n\n').trim();
}

/** Gate contract sections by runtime signals. Returns modified contract or original if gating disabled. */
export function shrinkContractByGating(contract: string, signals: PromptShrinkSignals): string {
  let result = contract;

  // 08.1 Adaptation table instructions (789 chars) - gate when adaptation exists
  if (!signals.adaptationMissing && result.includes('## §08')) {
    const adaptationSection = /1\.\s*\*\*开局适配表\*\*[^]*?(?=\n2\.\s*\*\*|$)/;
    result = result.replace(adaptationSection, '');
    // round9: 08.1 已门控掉，节标题不再提开局适配（适配缺失轮标题原样）
    result = result.replace('## §08 开局适配与游戏运行禁令', '## §08 运行禁令');
  }

  // 授权、人物建档、终局与修订规则是必需能力，信号只能决定展开详细说明，不能删节。
  return result;
}

/** Compress redundant clusters to pointers. Returns modified contract. */
export function compressRedundantClusters(contract: string, keepLedgerPointer = false): string {
  let result = contract;

  // Item 3: Compress preamble (151 chars) to ~60 chars
  // Keep semantics: hard constraints from contract, world facts don't override, manual only supplements
  result = result.replace(
    /规则书归属与执行索引：通用硬约束以 `CORE_CONTRACT` 为准；世界专属事实以对应世界定义为准，但不得覆盖硬约束；手册只补充其被加载领域；fallback 只能是主合同的明确降级子集，不另立规则。开局／旧档先完成 §08\.1；常规轮次按 §07；运行禁令与收笔红线仍留 §08 末尾。/,
    '规则书归属：硬约束以本合同为准，世界专属事实不覆盖硬约束；手册只补充被加载领域；fallback 只是主合同降级子集。开局／旧档先 §08.1，常规轮次按 §07。'
  );

  // Item 4: Delete 01.8 and 05.3 (pure pointer clauses that leak filenames)
  result = result.replace(/8\.\s*\*\*独占式恋爱规则按需加载\*\*[^]*?(?=\n## §02)/, '');
  result = result.replace(/3\.\s*\*\*策略规则按需加载\*\*[^]*?(?=\n4\.\s*\*\*)/, '');

  // Item 5: Delete 02.2, merge unique sentence to 07.2 if not present
  const has022unique = /计划不是正文结构/.test(result);
  result = result.replace(/2\.\s*\*\*四行计划\*\*[^]*?(?=\n3\.\s*\*\*)/, '');
  if (has022unique && !/计划不是正文结构/.test(result)) {
    // Merge unique sentence into 07.2 if 02.2 existed and 07.2 doesn't have it
    result = result.replace(
      /(2\.\s*\*\*`\[计\]`\s*四行计划\*\*[^]*?)(?=\n3\.)/,
      '$1计划不是正文结构，不预演后续选项。'
    );
  }

  // Cluster 6: State/ledger don't dominate prose
  // Keep 01.2, delete 05.6 entirely (pure restatement), compress 08.2 mention
  // FIX: 只删 05.6 本条，不误删整个 §06（lookahead 到 §06 标题而非 §07）
  result = result.replace(/6\.\s*\*\*文学性优先于事务推进效率\*\*[^]*?(?=\n## §06)/, '');

  // 事实一致性与风险、交易的正式语法不得按信号裁掉。
  // 08.2 Total prohibition list (489 chars) - compress to pointer
  result = result.replace(
    /2\.\s*\*\*运行总禁止清单\*\*[^]*?(?=\n3\.\s*\*\*|$)/,
    '2. **运行禁令**：服从 §01–§06 全部约束，不降智、不外挂、不后台出戏、不替玩家决定、不硬造冲突。'
  );

  // 02.1 Silent anchor回锚 (83 chars) + 02.5 Return choice after settlement (134 chars) - delete
  result = result.replace(/1\.\s*\*\*静默回锚\*\*[^]*?(?=\n2\.\s*\*\*四行计划|\n3\.\s*\*\*写并推进)/, '');
  result = result.replace(/5\.\s*\*\*结算后交还选择\*\*[^]*?(?=\n## §03)/, '');

  // Item 7: Compress 04.5 tail sentence about tj_upsert_entry (duplicates toolGuide)
  // Keep unknown/aliases/cleanup semantics, compress registration timing + grade

  // Item 8: 07.9 只压交互块 bullet（创角句人生轮无用），[终]/[定] 格式保留

  // Item 9: Compress 08.3 header + delete 07.10 redundant sentence
  result = result.replace(/禁止擅自替玩家作出重大决定[。；]?/, '');

  // round4 机制段精确压缩（承重创作口径不动，文本变了不命中即恒等）：
  // 07.10 删与相邻句重复的两句，5–7/格式/tone/input/方向语义全保留
  result = result.replace('选项服务于玩家自主权，不决定小说的叙事节奏。', '');
  result = result.replace('没有重大决定需要交还时，允许自然收束或提供继续入口。', '');
  result = result.replace('避免虚假分支、无意义微动作及硬凑选项。', '避免虚假分支与微动作。');
  // 07.4 程序内部事实（解析次数）模型无须知道
  // 07.2 [计] 压尾句，隐藏/非推理/非[思]语义保留
  result = result.replace(
    '程序解析并隐藏。`[计]` 是四标签、各一句的隐藏控制元数据，不得包含推理过程、理由展开、自我评价或正文剧透；它不是 `[思]`。',
    '程序隐藏；不得含推理、理由、自我评价或剧透，不是 `[思]`。'
  );

  // round5 机制段精确压缩（承重不动，不命中恒等）：
  // 07.1 删「块是数据接口」比喻句，结算只记事实保留
  result = result.replace(
    '块是数据接口，不是正文场景模板；结算和摘要只记正文实际事实，不另造剧情。',
    '结算和摘要只记正文实际事实，不另造剧情。'
  );
  // 07.6 事实所有权压字：各册不互抄、摘要不覆盖主账、大事记不双写全保留
  // 07.11 编号分配是程序事实，压成一句：不写最终号/兑现只引用已有保留
  result = result.replace(
    '创建轮模型不写最终 `#N`，程序在结算时分配；下一轮由程序把已分配编号注入；兑现轮只引用已有编号，禁止模型新造。新建与兑现共用悬钩册中的同一标识。',
    '编号由程序分配注入，模型不写最终 `#N`、不新造，兑现只引用已有编号。'
  );
  // 08.4 末句是程序装配位置事实，模型无须知道
  result = result.replace('本节红线应处在整包提示词最末端，工具列表与世界、存档信息不得置于其后。', '');
  // 07.5 [境] 示例与 [角色] 压字（全开下不被改写吞，格式语义保留）
  result = result.replace('（示例：[境] 初阶·三层 :: 寿元120 :: 年岁16 :: 状态蓄势 :: 突破中阶 :: 差一步）', '');

  // round6 机制段精确压缩（承重不动，不命中恒等）：
  result = result.replace(
    '- [计] 经营／篇幅／人物／主角所知 :: 一句话：正文前四行，每项一行，只写本轮有效重点；知识边界仅记新增或当前决策所需，无新增可写“沿用”，不重列稳定事实或刷新未变化的未决事项；程序隐藏；不得含推理、理由、自我评价或剧透，不是 `[思]`。',
    '- [计] 经营／篇幅／人物／主角所知 :: 一句话：正文前四行，只写本轮重点；知识边界仅记新增/决策所需，无新增写“沿用”，不重列稳定事实；程序隐藏，不得含推理/理由/自评/剧透，不是 `[思]`。'
  );
  result = result.replace(
    '- [境] 阶位·阶段 :: 年岁/状态/突破：首段写本局 [能力体系] 的当前阶位与阶段，后续各段可选、按标签以 :: 分隔（寿元N :: 年岁N :: 状态… :: 突破目标 :: 进度描述），仅更新实际变化项，未变不出；突破达成新阶位时自动销账，也可写 突破完成 清空。',
    '- [境] 阶位·阶段 :: …：首段写当前阶位阶段，后续可选段以 :: 分隔（寿元N :: 年岁N :: 状态… :: 突破目标 :: 进度），仅更新变化项；突破达成自动销账，或写 突破完成 清空。'
  );

  result = result.replace(
    '2. **运行禁令**：服从 §01–§06 全部约束，不降智、不外挂、不后台出戏、不替玩家决定、不硬造冲突。',
    '2. **运行禁令**：服从 §01–§06，不降智/外挂/后台出戏/替玩家决定/硬造冲突。'
  );

  // round8 机制段精确压缩（承重不动，不命中恒等）
  result = result.replace(
    '关系/情感/态度/价值/生活方向、等待/拒绝/暂不表态也可成立，不强求收益风险。避免虚假分支与微动作；方向生于目标/动机/处境，可偏离细纲不越权。',
    '关系/情感/态度/价值/等待/拒绝也可成立，不强求收益风险，避免虚假分支/微动作；方向生于目标/动机/处境，可偏离细纲不越权。'
  );

  // round9 机制段精确压缩（承重不动，不命中恒等）：
  // §07 节标题压字（02.5 引用句已删，无悬空引用）
  result = result.replace('## §07 完整输出与结算协议', '## §07 输出与结算');
  // 07.2 [计] 标题与行合并压字：四键/沿用/隐藏/禁推理剧透/非[思]全保留
  result = result.replace(
    '2. **`[计]` 四行计划**：\n- [计] 经营／篇幅／人物／主角所知 :: 一句话：正文前四行，只写本轮重点；知识边界仅记新增/决策所需，无新增写“沿用”，不重列稳定事实；程序隐藏，不得含推理/理由/自评/剧透，不是 `[思]`。',
    '2. **`[计]`**：正文前四行，每项一行 经营/篇幅/人物/主角所知 :: 一句话，只写本轮重点；所知仅记新增/决策所需，无新增写“沿用”，不重列稳定事实；程序隐藏，不得含推理/理由/自评/剧透，非 `[思]`。'
  );
  // 07.5 [时]/[境] 压字：半天0.5/可选段/仅变化/销账全保留
  result = result.replace(
    '- [时] 推进N天：按实际经过；半天写 0.5。',
    '- [时] 推进N天（半天0.5），按实际。'
  );
  result = result.replace(
    '- [境] 阶位·阶段 :: …：首段写当前阶位阶段，后续可选段以 :: 分隔（寿元N :: 年岁N :: 状态… :: 突破目标 :: 进度），仅更新变化项；突破达成自动销账，或写 突破完成 清空。',
    '- [境] 阶位·阶段 :: …：首段当前阶位阶段，后续可选::段（寿元N :: 年岁N :: 状态… :: 突破目标 :: 进度），仅更新变化；突破达成自动销账，或写突破完成清空。'
  );

  // round10 机制段精确压缩（承重不动，不命中恒等）
  result = result.replace(
    '2. **`[计]`**：正文前四行，每项一行 经营/篇幅/人物/主角所知 :: 一句话，只写本轮重点；所知仅记新增/决策所需，无新增写“沿用”，不重列稳定事实；程序隐藏，不得含推理/理由/自评/剧透，非 `[思]`。',
    '2. **`[计]`**：正文前四行 经营/篇幅/人物/主角所知 :: 一句话，只写本轮重点；所知仅新增/决策所需，无新增写“沿用”，不重列稳定事实；程序隐藏，禁推理/理由/自评/剧透，非`[思]`。'
  );
  result = result.replace('5. **`[时]`、`[境]` 与 `[角色]`**：', '5. **`[时]`/`[境]`/`[角色]`**：');

  // round11 机制段精确压缩（承重不动，不命中恒等）
  result = result.replace(
    '规则书归属：硬约束以本合同为准，世界专属事实不覆盖硬约束；手册只补充被加载领域；fallback 只是主合同降级子集。开局／旧档先 §08.1，常规轮次按 §07。',
    '归属：硬约束以本合同为准，世界事实不覆盖；手册只补充被加载领域；fallback只是降级子集。开局/旧档先§08.1，常规按§07。'
  );
  result = result.replace('5. **图鉴／账本登记与清理原则**：', '5. **图鉴/账本登记清理**：');
  result = result.replace(
    '只写本轮重点；所知仅新增/决策所需，无新增写“沿用”，不重列稳定事实；程序隐藏，禁推理/理由/自评/剧透，非`[思]`。',
    '只写本轮重点；所知仅新增/决策所需，无新增“沿用”，不重列稳定事实；隐藏，禁推理/理由/自评/剧透，非`[思]`。'
  );
  result = result.replace(
    '- [境] 阶位·阶段 :: …：首段当前阶位阶段，后续可选::段（寿元N :: 年岁N :: 状态… :: 突破目标 :: 进度），仅更新变化；突破达成自动销账，或写突破完成清空。',
    '- [境] 阶位·阶段 :: …：首段阶位阶段，后续可选::段（寿元N::年岁N::状态…::突破目标::进度），仅更新变化；突破达成自动销账，或写突破完成清空。'
  );
  // 07.9 标题与 bullet 同词合并（终局轮标题形不同，不命中恒等）
  result = result.replace(
    '2. **运行禁令**：服从 §01–§06，不降智/外挂/后台出戏/替玩家决定/硬造冲突。',
    '2. **运行禁令**：服从§01–§06，不降智/外挂/后台出戏/替玩家决定/硬造冲突。'
  );

  // round12 程序段压字（承重创作口径不动，不命中恒等）：
  // 节标题只作标签，正文语义全保留
  result = result.replace('## §01 优先级与授权', '## §01 优先级/授权');
  result = result.replace('## §02 每轮唯一线性执行流', '## §02 执行流');
  result = result.replace('## §04 世界运行与长篇连续性', '## §04 世界与连续性');
  result = result.replace('## §06 表达、文风与收束去噪', '## §06 表达与文风');
  // 01.4 多选/输入不符是程序性授权处理，规则一条不少
  result = result.replace(
    '4. **多项选择与输入不符处理**：多项选择能并行就都做；互斥时依玩家明确的优先顺序及当场条件处理，若仍须代作重大决定则交还玩家，不为琐事重复停问。输入与场景不符时，一句话说明缺少条件或眼前阻碍，随即回到当前场景；不硬执行、不展开权衡、不产生新局面、钩子或结算。性别与身份冲突以性别为准，将身份改为最近的同性可用项并简述；玩家自选互相冲突时，直接定最接近的可用版本并继续。',
    '4. **多选与输入不符**：多选能并行都做；互斥依玩家优先顺序与当场条件，仍须代作重大决定则交还，不为琐事停问。输入与场景不符：一句说明缺的条件/阻碍即回当前场景，不硬执行/展开权衡/生新局面钩子结算。性别与身份冲突以性别为准，身份改最近同性可用项并简述；自选互斥定最接近可用版继续。'
  );
  // 04.5 登记清理压字（已发生/重要会再用/未知/事件支撑/别名/清理时机全保留）
  // 07.10 再压（5–7/自由输入/不编造/不截断/终局禁选/方向多步/依据后果/tone/开放行全保留）
  return result;
}

/** Transfer programmable facts to code, keep only semantics. Returns modified contract. */
export function transferProgrammableToCode(contract: string): string {
  let result = contract;

  // 章名、卷宗与摘要的线协议保留原文，避免依赖没有提供的手册。
  return result;
}

/** 双投影合并（2026-12-12 真落地）：schema 只常驻 tool_search，其余工具按名
 * 自动加载——toolGuide 是唯一发现面，名与权限范围不能删（删了模型不知有
 * 什么工具）。合并只删与自身/ schema 重复的投影：①标题与尾句同说「直接
 * 按名调、系统自动加载」，留一处；②每行相同的阶段后缀提到标题只说一次；
 * ③技能尾句与 read_skill 行重复，删。结构不认（标题/尾句对不上）整段
 * 恒等返回，宁可不省不静默丢信息。 */
export function shrinkToolGuideProjection(toolGuide: string): string {
  const lines = toolGuide.split('\n');
  if (!lines[0]?.startsWith('# 本圈工具调用')) return toolGuide;
  const tail = '想用哪个工具，直接按名调就行，系统收到就自动加载、当圈执行；tool_search 只是按描述找工具的办法，不用它也能调。';
  if (lines[lines.length - 1] !== tail) return toolGuide;
  const body = lines.slice(1, -1);
  // 工具行形如 name：scope；阶段。阶段后缀全行一致才提取，混杂则逐行保留。
  const toolLine = /^([a-z_]+)：(.+)；(创角\/人生|仅创角|仅人生)$/;
  const phases = new Set(body.map(l => l.match(toolLine)?.[3]).filter(Boolean));
  const sharedPhase = phases.size === 1 ? [...phases][0] : null;
  const out = [`# 工具（名：权限${sharedPhase ? `；${sharedPhase}` : ''}；按名调自动加载，tool_search非必经）`];
  for (const line of body) {
    if (line === '想用哪个技能，用 read_skill 按名读正文，当轮有效。') continue;
    if (line === '技能（只列名与一句话描述；正文按需加载，不常驻）：') { out.push('技能：'); continue; }
    const m = sharedPhase ? line.match(toolLine) : null;
    let processedLine = m ? `${m[1]}：${m[2]}` : line;
    // Item 12: Strip redundant name prefixes in toolGuide rows
    processedLine = processedLine.replace(/^(写打斗)：写打斗、/, '$1：');
    processedLine = processedLine.replace(/^(写对话)：写对话：/, '$1：');
    // round6: 程序内部事实与重复说明压字，工具名/权限/时机保留
    processedLine = processedLine.replace('ev_query：查事件与事实，命中事件提取计数+1（走批提交），正文前查', 'ev_query：查事件与事实，正文前查');
    processedLine = processedLine.replace('tj_upsert_entry：写图鉴，正文写完后才注册，只注重要且会再登场的', 'tj_upsert_entry：写图鉴，正文后注册重要会再登场者');
    processedLine = processedLine.replace('inspire：写灵感库，只记带钩子的新点子或标已用', 'inspire：写灵感库，记带钩子点子或标已用');
    processedLine = processedLine.replace('plan_update：写打算，列本轮要做的事、自己打勾', 'plan_update：写打算，列本轮事并打勾');
    // round7: 只读行与权限行压字，工具名/只读/时机保留
    processedLine = processedLine.replace(/^(read_(?:story|plot|components|world_logic))：只读，查(.+)，按需$/, '$1：只读查$2');
    processedLine = processedLine.replace('ev_record：写事件，只记正文里已发生的事实', 'ev_record：写事件，只记已发生事实');
    processedLine = processedLine.replace('tj_upsert_state：写修行页的值，只登修行页上有的项', 'tj_upsert_state：写修行页值，只登页上项');
    processedLine = processedLine.replace('tool_search：只读，按名搜工具，拿完整用法', 'tool_search：只读，按名搜工具用法');
    processedLine = processedLine.replace('read_skill：只读，按名读一个技能的正文，当轮有效', 'read_skill：只读，按名读技能正文，当轮有效');
    processedLine = processedLine.replace('get_context_remaining：只读，查本轮上下文剩余额度', 'get_context_remaining：只读，查上下文余额');
    // round9: 时机/权限行再压字+技能重复前缀（同打斗/对话口径），名与时机保留
    processedLine = processedLine.replace('ev_query：查事件与事实，正文前查', 'ev_query：查事件/事实，正文前');
    processedLine = processedLine.replace('tj_upsert_entry：写图鉴，正文后注册重要会再登场者', 'tj_upsert_entry：写图鉴，正文后注重要再登场者');
    processedLine = processedLine.replace(/^(写悬念)：写悬念与钩子：/, '$1：');
    // round10: 权限行再压字，工具名/时机/范围保留
    processedLine = processedLine.replace('ev_record：写事件，只记已发生事实', 'ev_record：写事件，只记已发生');
    processedLine = processedLine.replace('inspire：写灵感库，记带钩子点子或标已用', 'inspire：写灵感库，记钩子点子/标已用');
    processedLine = processedLine.replace('plan_update：写打算，列本轮事并打勾', 'plan_update：写打算，列本轮事打勾');
    // round11: 只读行去冗余动词，只读权限与对象保留
    processedLine = processedLine.replace(/^(read_(?:story|plot|components|world_logic))：只读查/, '$1：只读');
    processedLine = processedLine.replace('tool_search：只读，按名搜工具用法', 'tool_search：只读按名搜工具用法');
    processedLine = processedLine.replace('read_skill：只读，按名读技能正文，当轮有效', 'read_skill：只读按名读技能正文，当轮有效');
    processedLine = processedLine.replace('get_context_remaining：只读，查上下文余额', 'get_context_remaining：只读查上下文余额');
    // round12: 权限行再压字，工具名/只读/时机/当轮有效保留
    processedLine = processedLine.replace('read_skill：只读按名读技能正文，当轮有效', 'read_skill：只读按名读技能，当轮有效');
    processedLine = processedLine.replace('plan_update：写打算，列本轮事打勾', 'plan_update：写打算并打勾');
    out.push(processedLine);
  }
  return out.join('\n');
}

/** Input/output required map fits requestContext, before buildNamedSections.
 * Default/creation are identity. All-or-nothing exact matching avoids silently
 * deleting a modified contract, minimal route, or differently scoped final view.
 */
export function shrinkPromptRequired(
  required: Record<string, string>,
  phase: 'character' | 'life',
  options: PromptShrinkOptions = {},
  signals: PromptShrinkSignals = {}
): Record<string, string> {
  if (options.enabled !== true || phase !== 'life') return required;
  const out = { ...required };

  // Single copy final (already implemented)
  if (options.singleCopyFinal === true && out.contract) {
    out.contract = dedupeContractFinal(out.contract, out.contractFinal ?? '');
  }

  // Gate by signal
  if (options.gateBySignal && out.contract) {
    out.contract = shrinkContractByGating(out.contract, signals);
  }

  // Compress redundancy
  if (options.compressRedundancy && out.contract) {
    out.contract = compressRedundantClusters(out.contract, signals.transactionSignal === true);
  }

  if (options.compressRedundancy) {
    if (out.bookIndex) out.bookIndex = out.bookIndex.replace('# 按需资料目录（精简索引；细读哪章就调对应读工具，一次一章）', '# 按需资料目录（细读调对应读工具，一次一章）');
    if (out.adaptation) out.adaptation = out.adaptation.replace('# 第一部分：题材适配表（开局已填，本局规则，照表走）', '# 题材适配表（既定事实与参考节奏）');
  }

  // Transfer programmable
  if (options.transferProgrammable && out.contract) {
    out.contract = transferProgrammableToCode(out.contract);
  }

  // Shrink toolGuide
  if (options.shrinkToolGuide && out.toolGuide) {
    out.toolGuide = shrinkToolGuideProjection(out.toolGuide);
  }

  return out;
}

/** Shrink tier headings when enabled - only compress pure assembly facts
 * and duplicates with toolGuide. Keep semantic guards unchanged.
 * Item 13 from round3 task. Returns identity when disabled.
 */
export function shrinkTierHeadings<T extends { key: string; heading: string; lines: string[] }>(
  tiers: T[],
  enabled: boolean
): T[] {
  if (!enabled) return tiers;

  return tiers.map(tier => {
    let heading = tier.heading;

    // scenario: compress program assembly fact
    if (tier.key === 'scenario') {
      heading = heading.replace('（程序按情境注入的相关章节，只读）', '');
    }

    // mechanism: compress pure assembly fact
    if (tier.key === 'mechanism') {
      heading = heading.replace('（世界之外，故事按什么结构走；没选玩法就没有这一节）', '');
    }

    // world: "玩家启用" is structural, can shorten
    if (tier.key === 'world') {
      heading = heading.replace('（玩家启用）', '');
    }

    // workingBooks: compress toolGuide duplicate
    if (tier.key === 'workingBooks') {
      heading = heading.replace('（资料节选）', '');
    }

    // chronicle: compress index explanation, keep semantic guards
    if (tier.key === 'chronicle') {
      heading = heading.replace('（相关细节用 read_chronicle 按需核对）', '');
    }

    // cleanup: compress preview explanation
    if (tier.key === 'cleanup') {
      heading = heading.replace('（非紧急事项用 read_cleanup 分页核对）', '');
    }

    if (tier.key === 'modelPlan') {
      heading = heading.replace('（模型自己列的备忘，照着推进）', '（照着推进）');
    }

    // Keep semantic guards unchanged: style isolation, ledger "未知不作零",
    // registeredWorld aliases/missing items, lore non-facts, pendingLedger not in balance, etc.

    return { ...tier, heading };
  });
}
