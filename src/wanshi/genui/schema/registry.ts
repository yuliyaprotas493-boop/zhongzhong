// GenUI v2 的组件能力目录，来自 H3 注册表第 4 节。
// description 只写短用途（签名行取首句 gist）；Scene/FChart 的细节供给
// 由唯一表达内核编译（text/egiProtocol sceneReference + structuralDetail），
// 注册表不再抄第二份长说明，避免与真供给漂移。
export const COMPONENT_REGISTRY = [
  {
    "type": "Container",
    "category": "layout",
    "description": "区域包裹与内边距的唯一入口：划分页面区块、统一边缘留白。用它分区域，不要给每段文字、每个字段单独套一层。",
    "props": {
      "gap": [0, 1, 2, 3, 4],
      "padding": [
        0,
        1,
        2,
        3,
        4
      ],
      "surface": [
        "none",
        "paper",
        "surface"
      ],
      "artifactTitle": "string",
      "border": "boolean",
      "maxWidth": [
        "full",
        "prose",
        "narrow",
        "wide"
      ],
      "grow": [
        1,
        2,
        3
      ],
      "span": [
        1,
        2,
        3,
        4
      ]
    },
    "children": true,
    "actions": []
  },
  {
    "type": "Row",
    "category": "layout",
    "description": "把若干元素排成一行：字段名与数值、图标与文字、并排按钮。一行超过三四个元素、或需要换行阅读时改用 Column 或 Grid。",
    "props": {
      "gap": [
        0,
        1,
        2,
        3,
        4
      ],
      "align": [
        "start",
        "center",
        "end",
        "baseline"
      ],
      "justify": [
        "start",
        "center",
        "end",
        "between"
      ],
      "wrap": "boolean",
      "grow": [
        1,
        2,
        3
      ],
      "span": [
        1,
        2,
        3,
        4
      ]
    },
    "children": true,
    "actions": []
  },
  {
    "type": "Column",
    "category": "layout",
    "description": "纵向堆叠，是绝大多数组合的默认骨架。子元素按阅读顺序排，本身不提供边框和底色，不需要额外卡片。",
    "props": {
      "draftRowFields": "string[]",
      "gap": [
        0,
        1,
        2,
        3,
        4
      ],
      "align": [
        "start",
        "center",
        "stretch"
      ],
      "justify": [
        "start",
        "center",
        "end"
      ],
      "grow": [
        1,
        2,
        3
      ],
      "span": [
        1,
        2,
        3,
        4
      ]
    },
    "children": true,
    "actions": []
  },
  {
    "type": "Grid",
    "category": "layout",
    "description": "等宽分栏：同口径的短对象或数值对齐，长内容不强挤在同一行。",
    "props": {
      "columns": [
        1,
        2,
        3,
        4
      ],
      "gap": [
        0,
        1,
        2,
        3,
        4
      ],
      "align": [
        "start",
        "center",
        "stretch"
      ]
    },
    "children": true,
    "actions": []
  },
  { "type": "Stack", "category": "layout", "description": "在同一区域层叠子项。", "props": { "align": ["start", "center", "end", "stretch"] }, "children": true, "actions": [] },
  { "type": "Flow", "category": "layout", "description": "按可用宽度换行排列子项。", "props": { "gap": [0, 1, 2, 3, 4], "align": ["start", "center", "end", "stretch"] }, "children": true, "actions": [] },
  { "type": "ScrollArea", "category": "layout", "description": "在限定区域内滚动内容。", "props": { "maxHeight": ["sm", "md", "lg"], "direction": ["vertical", "horizontal"] }, "children": true, "actions": [] },
  { "type": "AspectRatio", "category": "layout", "description": "按预设媒体比例约束区域。", "props": { "ratio": ["1:1", "3:4", "2:3", "4:3", "16:9", "21:9", "Original"] }, "children": true, "actions": [] },
  {
    "type": "Divider",
    "category": "layout",
    "description": "分隔两组信息，表达层级或话题切换。不要拿它画装饰线；相邻元素之间已有明显间距时再加就是多余。",
    "props": {
      "orientation": [
        "horizontal",
        "vertical"
      ],
      "space": [
        0,
        1,
        2,
        3,
        4,
        5,
        6
      ],
      "tone": [
        "line",
        "muted"
      ]
    },
    "children": false,
    "actions": []
  },
  {
    "type": "Spacer",
    "category": "layout",
    "description": "在布局里推开距离，替代空白占位。只有间距档位，不接受自定义像素；能靠 gap 解决的问题不要塞 Spacer。",
    "props": {
      "size": [
        0,
        1,
        2,
        3,
        4,
        5,
        6
      ],
      "grow": "boolean"
    },
    "children": false,
    "actions": []
  },
  {
    "type": "Carousel",
    "category": "layout",
    "description": "同一位置轮换展示多屏内容：多张图示、多步说明、多版本方案。内容彼此独立且顺序有意义时才用；两屏以内直接并排。",
    "props": {
      "index": "number",
      "loop": "boolean",
      "controls": "boolean",
      "height": [
        "auto",
        "sm",
        "md"
      ]
    },
    "children": true,
    "actions": [
      "updateLocalState"
    ]
  },
  {
    "type": "Collapse",
    "category": "layout",
    "description": "把次要或较长的内容折起来，只留一行标题。用于详情、附录、进阶说明；会影响判断的关键信息不要折叠。",
    "props": {
      "label": "string",
      "open": "boolean",
      "icon": ["check", "close", "info", "warning", "help", "search", "chevron-left", "chevron-right", "chevron-down", "plus", "minus"]
    },
    "children": true,
    "actions": [
      "updateLocalState"
    ]
  },
  {
    "type": "Text",
    "category": "typography",
    "description": "组件内部的普通段落或说明；小说正文可直接写在围栏之外，避免重复。",
    "props": {
      "format": ["plain", "inline"],
      "size": ["sm", "md", "lg"],
      "weight": ["normal", "medium", "strong"],
      "textAlign": ["start", "center", "end"],
      "text": "string",
      "tone": [
        "default",
        "muted",
        "accent"
      ]
    },
    "children": false,
    "actions": []
  },
  {
    "type": "Title",
    "category": "typography",
    "description": "一个区块的标题，全篇不超过三级。同级只表达同一层含义；正文里想强调一句，用 Emphasis，不要升级成标题。",
    "props": {
      "textAlign": ["start", "center", "end"],
      "text": "string",
      "level": [
        1,
        2,
        3
      ],
      "tone": [
        "default",
        "muted"
      ]
    },
    "children": false,
    "actions": []
  },
  {
    "type": "Caption",
    "category": "typography",
    "description": "标题之下、数值旁边的次要说明：来源、条件、时间、补充口径。信息量小、可省略，不承载关键结论。",
    "props": {
      "textAlign": ["start", "center", "end"],
      "text": "string",
      "tone": [
        "muted",
        "default"
      ]
    },
    "children": false,
    "actions": []
  },
  {
    "type": "Label",
    "category": "typography",
    "description": "短字段名或分类标签，紧邻相关对象；重要条件用普通文字。",
    "props": {
      "text": "string",
      "tone": [
        "default",
        "muted",
        "accent"
      ]
    },
    "children": false,
    "actions": []
  },
  {
    "type": "Value",
    "category": "typography",
    "description": "单个数值或短值的展示位，可带单位与变化量。需要进度感用 Progress，需要比较多个值用 Table 或 Chart。数值必须来自已存在的状态，不得编造。",
    "props": {
      "value": "string|number",
      "unit": "string",
      "delta": "number",
      "tone": [
        "default",
        "muted",
        "accent"
      ]
    },
    "children": false,
    "actions": []
  },
  {
    "type": "Quote",
    "category": "typography",
    "description": "引用他人的话、文书片段或旁白摘录。只包被引内容，出处放 source；大段叙述整段套引用等于没有引用。",
    "props": {
      "text": "string",
      "format": ["plain", "inline"],
      "source": "string"
    },
    "children": false,
    "actions": []
  },
  {
    "type": "Emphasis",
    "category": "typography",
    "description": "正文内的一处强调：关键词、数字、专名。一句里最多一两处；整句都要强调，说明该拆段或改用 Title。",
    "props": {
      "text": "string",
      "style": [
        "bold",
        "accent",
        "muted",
        "underline"
      ]
    },
    "children": false,
    "actions": []
  },
  {
    "type": "Button",
    "category": "input",
    "description": "执行明确操作：variant 区分主次，平等选择保持平等，不把只读信息做成按钮。涉及世界状态只提交意图，不在界面内结算。",
    "props": {
      "label": "string",
      "variant": [
        "primary",
        "secondary",
        "ghost"
      ],
      "size": [
        "sm",
        "md"
      ],
      "disabled": "boolean",
      "action": "Action"
    },
    "children": true,
    "actions": [
      "updateLocalState",
      "submitIntent"
    ]
  },
  {
    "type": "Input",
    "category": "input",
    "description": "单行短输入，长回答用 Textarea；创角用文本输入并绑定授权键。",
    "props": {
      "label": "string",
      "name": "string",
      "value": "string|number",
      "placeholder": "string",
      "type": [
        "text",
        "number"
      ],
      "maxLength": "number",
      "required": "boolean",
      "disabled": "boolean"
    },
    "children": false,
    "actions": [
      "updateLocalState"
    ]
  },
  {
    "type": "Textarea",
    "category": "input",
    "description": "多行自由输入：较长的自述、备注、方案描述。行数可预期时给 rows；输入只是文本，不参与任何数值结算。",
    "props": {
      "label": "string",
      "name": "string",
      "value": "string",
      "placeholder": "string",
      "rows": [
        2,
        3,
        4,
        5,
        6,
        8
      ],
      "maxLength": "number",
      "required": "boolean",
      "disabled": "boolean"
    },
    "children": false,
    "actions": [
      "updateLocalState"
    ]
  },
  {
    "type": "Radio",
    "category": "input",
    "description": "少量互斥选项里选一个，选项全部可见。超过六个或要省空间改 Select；可多选取 Checkbox。选项文案由模型按当前情境现写。",
    "props": {
      "label": "string",
      "name": "string",
      "options": "Option[]",
      "value": "string",
      "layout": [
        "column",
        "row"
      ],
      "disabled": "boolean"
    },
    "children": false,
    "actions": [
      "updateLocalState"
    ]
  },
  {
    "type": "Checkbox",
    "category": "input",
    "description": "少量选项里选多个，也可作单个开关式确认。互斥选择用 Radio；关键确认不要藏进多选列表。",
    "props": {
      "label": "string",
      "name": "string",
      "options": "Option[]",
      "value": "string[]",
      "layout": [
        "column",
        "row"
      ],
      "disabled": "boolean"
    },
    "children": false,
    "actions": [
      "updateLocalState"
    ]
  },
  {
    "type": "Slider",
    "category": "input",
    "description": "在一段连续区间里取值：比例、投入、强度。宿主已给定的 min / max / step 必须遵守；未给范围时仅为合法局部试算定义合理范围，不冒充世界事实；要精确数字用 Input。",
    "props": {
      "name": "string",
      "label": "string",
      "min": "number",
      "max": "number",
      "step": "number",
      "value": "number",
      "unit": "string",
      "disabled": "boolean"
    },
    "children": false,
    "actions": [
      "updateLocalState"
    ]
  },
  {
    "type": "Select",
    "category": "input",
    "description": "紧凑的单项选择，若选项差异需要并排阅读则用 Radio。",
    "props": {
      "label": "string",
      "name": "string",
      "options": "Option[]",
      "value": "string",
      "placeholder": "string",
      "disabled": "boolean"
    },
    "children": false,
    "actions": [
      "updateLocalState"
    ]
  },
  {
    "type": "Segmented",
    "category": "input",
    "description": "两到四个互斥选项平铺，用于切换视图或口径。选项名要短且等长；超过四个改 Select。",
    "props": {
      "label": "string",
      "name": "string",
      "options": "Option[]",
      "value": "string",
      "disabled": "boolean"
    },
    "children": false,
    "actions": [
      "updateLocalState"
    ]
  },
  {
    "type": "Icon",
    "category": "visual",
    "description": "语义图标，帮助扫读。只在有公认含义时用，name 必须取自宿主图标集；纯装饰不加图标，图标不单独承担信息。",
    "props": {
      "name": ["check", "close", "info", "warning", "help", "search", "chevron-left", "chevron-right", "chevron-down", "plus", "minus"],
      "size": [
        "sm",
        "md",
        "lg"
      ],
      "tone": [
        "default",
        "muted",
        "accent"
      ],
      "label": "string"
    },
    "children": false,
    "actions": []
  },
  {
    "type": "Image",
    "category": "visual",
    "description": "展示宿主已有的图像资源：场景、人物、物件。src 只能引用已存在的资源，不得编造地址；没有合适的图就用文字，不要拿近似图凑。",
    "props": {
      "src": "string",
      "alt": "string",
      "ratio": [
        "auto",
        "1:1",
        "4:3",
        "16:9"
      ],
      "fit": [
        "cover",
        "contain"
      ],
      "caption": "string"
    },
    "children": false,
    "actions": []
  },
  {
    "type": "Shape",
    "category": "visual",
    "description": "极简矢量示意：连线、箭头、节点、简单几何，用来画关系与空间示意。只提供语义形状，不接受任意路径数据；复杂图形用 Chart 或 Image。",
    "props": {
      "kind": [
        "line",
        "arrow",
        "circle",
        "rect",
        "triangle",
        "dot"
      ],
      "tone": [
        "line",
        "muted",
        "accent"
      ],
      "label": "string"
    },
    "children": false,
    "actions": []
  },
  {
    "type": "Progress",
    "category": "visual",
    "description": "表达单一维度的当前值与上限：进度、占比、强度。多值比较用 Chart，纯数值用 Value；同一屏不要排超过三条进度条。",
    "props": {
      "label": "string",
      "value": "number",
      "max": "number",
      "unit": "string",
      "tone": [
        "default",
        "accent"
      ],
      "showValue": "boolean"
    },
    "children": false,
    "actions": []
  },
  {
    "type": "StatusBadge",
    "category": "visual",
    "description": "给对象贴一个短状态词：进行中、已完成、受阻、待定。它是标签不是按钮，不要做成可点；需要解释状态来由用 Caption。",
    "props": {
      "label": "string",
      "tone": [
        "neutral",
        "positive",
        "negative",
        "pending"
      ],
      "icon": ["check", "close", "info", "warning", "help", "search", "chevron-left", "chevron-right", "chevron-down", "plus", "minus"]
    },
    "children": false,
    "actions": []
  },
  {
    "type": "Chart",
    "category": "visual",
    "description": "多值对比或趋势：柱、折线、饼、雷达。数据必须来自已存在的状态；只有两三个值时用 Table 或 Progress 更清楚，不要为了好看上图。",
    "props": {
      "kind": [
        "bar",
        "line",
        "pie",
        "radar"
      ],
      "data": "Series[]",
      "labels": "string[]",
      "max": "number",
      "height": [
        "sm",
        "md"
      ],
      "legend": "boolean"
    },
    "children": false,
    "actions": []
  },
  {
    "type": "List",
    "category": "organized",
    "description": "同类条目按顺序排列，每条是一个子组件（行、卡片、折叠）。条目多且字段一致时改 Table；不足三条用 Column，别为两条数据造一个列表。",
    "props": {
      "ordered": "boolean",
      "dense": "boolean",
      "divider": "boolean"
    },
    "children": true,
    "actions": []
  },
  {
    "type": "Table",
    "category": "organized",
    "description": "多行多列的结构化数据，用于对比与核对。列不超过五列、行不超过十余行；单元格只放短值，长文本改 List + Card。",
    "props": {
      "columns": "Column[]",
      "rows": "DataRow[]",
      "dense": "boolean",
      "caption": "string"
    },
    "children": false,
    "actions": []
  },
  {
    "type": "Popup",
    "category": "organized",
    "description": "临时浮层：补充说明、详情、二次确认。默认不打断叙事，必须能关闭；能就地用 Collapse 展开的不要用浮层，一屏只开一个。",
    "props": {
      "open": "boolean",
      "title": "string",
      "placement": [
        "sheet",
        "center"
      ],
      "dismissible": "boolean"
    },
    "children": true,
    "actions": [
      "updateLocalState"
    ]
  },
  {
    "type": "Card",
    "category": "organized",
    "description": "一组相关信息的边界，一个卡片只服务一个目的。不要卡片套卡片；纯文字段落不套卡片，正文已经说清的事不再做成卡片。",
    "props": {
      "padding": [
        0,
        1,
        2,
        3,
        4
      ],
      "surface": [
        "paper",
        "surface",
        "none"
      ],
      "border": "boolean"
    },
    "children": true,
    "actions": []
  },
  { "type": "Swatch", "category": "visual", "description": "一块颜色/纹理样本：布料、颜料、表面色。color 为 #RRGGBB 世界物理颜色，texture 只表表面纹理；不泄露成分真假。", "props": { "label": "string", "color": "string", "texture": ["plain", "linen", "wood", "crackle", "weave"] }, "children": false, "actions": [] },
  { "type": "Material", "category": "visual", "description": "微型材质样本观察：refId 写预设池标识（如 metal.bronze/mineral.jade/textile.silk，10族160种，族：metal/mineral/wood/textile/leather/ceramic/stone/paper/transparent/fantasy；也可写裸名或中文名如 obsidian/紫檀，程序补全）自动带颜色粗糙，显式 color/rough 覆盖；shape sphere/disc/tile，wear 0..1，seed 整数。只是可见近似，不是鉴定结论。", "props": { "label": "string", "refId": "string", "shape": ["sphere", "disc", "tile"], "color": "string", "rough": "number", "wear": "number", "seed": "number" }, "children": false, "actions": [] },
  { "type": "Inspect", "category": "visual", "description": "实物观察：views 每条「视图名|#RRGGBB|shape|texture|详情」多视图切换（正背面/纹样/底料，1-8个），regions 每条「名称：说明」或「视图名/名称：说明」。只写玩家已能看见的，未发现的信息不要提前放进来。", "props": { "label": "string", "note": "string", "detail": "string", "color": "string", "texture": ["plain", "linen", "wood", "crackle", "weave"], "shape": ["sphere", "disc", "tile"], "regions": "string[]", "views": "string[]" }, "children": false, "actions": [] },
  { "type": "FChart", "category": "visual", "description": "数据编码图：多值关系与变化编码，数据须来自已知状态，不给人性打分。", "props": { "label": "string", "kind": ["waterfall", "matrix", "network", "tree", "ring", "flow", "treemap", "units", "interval", "mirror", "radial", "vector", "strata", "intersection", "rank", "stack"], "unit": "string", "data": "Series[]", "labels": "string[]", "start": "number", "source": "string", "compact": "boolean", "palette": ["spectrum", "mineral", "crystal"], "group": "string", "slice": "Slice", "name": "string", "value": "string", "disabled": "boolean" }, "children": false, "actions": ["updateLocalState"] },
  { "type": "Scene", "category": "visual", "description": "几何示意：对象、空间与变化的局部造形，只画示意不冒充世界事实。", "props": { "label": "string", "presentation": ["illustration", "explore"], "framing": ["canvas", "content"], "palette": ["spectrum", "mineral", "crystal", "tonal"], "annotation": ["plain", "halo"], "legend": "string[]", "objects": "string[]", "mesh3d": "Mesh3D", "params": "string[]", "handles": "string[]", "signals": "string[]", "ink": "boolean", "lens": "boolean", "spots": "string[]", "wipe": "string", "brush": "string", "tracks": "string[]", "readouts": "string[]", "relations": "string[]", "input1": "number", "input2": "number", "input3": "number", "input4": "number", "input5": "number", "input6": "number", "input7": "number", "input8": "number" }, "children": false, "actions": [] },
  { "type": "Media", "category": "visual", "description": "媒体原件声明：asset 为宿主已授权资源 id，不是网址；仅 audio 的 model-score 可携带短谱。alt、transcript 保留等价文字。不自动播放。", "props": { "label": "string", "kind": ["image", "audio", "video"], "asset": "string", "alt": "string", "transcript": "string[]", "score": "ShortScore" }, "children": false, "actions": [] },
  { "type": "Metric", "category": "display", "description": "名值紧邻的独立读数：direction vertical 时名在上值在下，unit 紧邻数值且字号较小，note 写口径，delta 写带符号变化；deltaTone 可指定 neutral/positive/negative，符号不等于利弊。多个同口径短读数可用 Row/Grid。", "props": {
      "size": ["sm", "md", "lg"],
      "tone": ["default", "muted", "accent"], "label": "string", "value": "string|number", "unit": "string", "note": "string", "delta": "number", "deltaTone": ["neutral", "positive", "negative"], "direction": ["horizontal", "vertical"] }, "children": false, "actions": [] },
  { "type": "Switcher", "category": "layout", "description": "切换同一对象的几面内容：labels 与子节点一一对应，只显示选中一面。切换是本地操作；只是选一个值用 Radio。", "props": { "labels": "string[]", "index": "number" }, "children": true, "actions": ["updateLocalState"] },
  { "type": "Levels", "category": "layout", "description": "同一信息的详略层级（A 地基 P12）：labels 从简到详（如 一行/详情/全貌），子节点逐级更全，默认最简一层，玩家自己展开看。不同主题并排用 Switcher，不要拿 Levels 装无关内容。", "props": { "labels": "string[]", "index": "number" }, "children": true, "actions": ["updateLocalState"] },
  { "type": "Motif", "category": "visual", "description": "抽象母题装饰（J 形韵）：facet/ring/flow/weave/network/strata/wave/domain 八种固定母题，纯装饰不承载数据与事实，不要用它冒充图表；size compact 放大一档，vivid 0..100 调饱和度（默认100）。", "props": { "name": ["facet", "ring", "flow", "weave", "network", "strata", "wave", "domain"], "size": ["micro", "compact"], "vivid": "number" }, "children": false, "actions": [] },
  { "type": "Glyph", "category": "visual", "description": "语义图标（C 微象 glyph）：name 取宿主语义图标集（currency/key/letter/book/person/house/moon/sun/rain/water/leaf/fire/bag/clock/compass/mountain/lock/document/fabric/stone/tool/sword/food/pin 及 check/close/info/warning/help/search/chevron-left/chevron-right/chevron-down/plus/minus），只表语义不表风格；label 写给读屏，纯装饰不加，图标不单独承担信息。", "props": { "name": ["currency", "key", "letter", "book", "person", "house", "moon", "sun", "rain", "water", "leaf", "fire", "bag", "clock", "compass", "mountain", "lock", "document", "fabric", "stone", "tool", "sword", "food", "pin", "check", "close", "info", "warning", "help", "search", "chevron-left", "chevron-right", "chevron-down", "plus", "minus"], "size": ["sm", "md", "lg"], "tone": ["default", "muted", "accent"], "label": "string" }, "children": false, "actions": [] },
  { "type": "Mark", "category": "visual", "description": "状态标记（C 微象 mark）：status 只写已知状态 normal/active/caution/damaged/unknown，label 写短状态词；它是标记不是按钮，不要做成可点，未知就写 unknown 不猜。", "props": { "label": "string", "status": ["normal", "active", "caution", "damaged", "unknown"] }, "children": false, "actions": [] },
  { "type": "Gauge", "category": "visual", "description": "可计量数值（C 微象 gauge）：value/max 真实可计量，form bar/ring/ticks 三形同义；多值比较用 FChart，纯数值用 Metric。数值必须来自已存在的状态。", "props": { "label": "string", "value": "number", "max": "number", "form": ["bar", "ring", "ticks"], "unit": "string", "showValue": "boolean" }, "children": false, "actions": [] },
  { "type": "Disclosure", "category": "organized", "description": "就地展开（A 地基 P10 disclosure）：label 是展开前可见的一行摘要，子节点是展开后的已知内容；展开是本地操作不调模型，不代替真实游戏行动。能就地展开的不要用 Overlay。", "props": { "label": "string", "open": "boolean" }, "children": true, "actions": ["updateLocalState"] },
  { "type": "DataGrid", "category": "organized", "description": "文本格数据表：多行多列对比核对。短单元格、长文另行；source 写口径。多项数字不必凑成表。", "props": { "columns": "Column[]", "rows": "DataRow[]", "dense": "boolean", "caption": "string", "source": "string", "view": ["table","list"], "explore": "boolean", "orderBy": "string", "descending": "boolean", "filterBy": "string" }, "children": false, "actions": [] },
  { "type": "Sequence", "category": "organized", "description": "有序条目序列：每条一个子组件；ordered 时编号从 start 起。仅在顺序有意义时显示编号。", "props": { "ordered": "boolean", "dense": "boolean", "divider": "boolean", "start": "number" }, "children": true, "actions": [] },
  { "type": "Overlay", "category": "organized", "description": "临时浮层：补充说明、详情、二次确认。默认不打断叙事，必须能关闭（×/Esc/外点）；能就地用 Disclosure 展开的不要用浮层，一屏只开一个。", "props": { "open": "boolean", "title": "string", "placement": ["sheet", "center"], "dismissible": "boolean" }, "children": true, "actions": ["updateLocalState"] }
] as const;
