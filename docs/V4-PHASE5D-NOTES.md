# Knowledge Space v4 · Phase 5D 说明：过程（Processes）一等对象与 2D/3D 可视化 + 大规模性能

> 范围：v4 独立应用。未修改旧 v3 任何文件/数据/测试/文档/zip/C#/exe，未修改启动器 `KnowledgeSpace.exe` / `v4/launcher`，未改 Phase 5B PDF/索引/缓存与 Phase 5C OneNote/过滤/路径/轻美化行为；无 npm 依赖、无外网/CDN/新库（复用本地 Three r128）。真实 `data/v4/` 未读写（哈希核对见 §7）。

## 1. 交付文件

新增：
- `v4/web/process-utils.js`：UMD 纯模块（类型/状态元数据、端口、派生连线、2D 质心/手动位置、3D 锚点、问题提示、性能模式判定）。
- `v4/tests/phase5d-process.test.js`、`v4/tests/phase5d-perf.test.js`、`v4/tests/phase5d-fixture.js`（合成大图生成器，测试专用）、`v4/tests/phase5d-smoke.js`。
- `v4/screenshots/63-process-2d.png`、`63b-process-2d-selected.png`、`64-process-modal.png`、`65-process-3d.png`、`66-process-3d-selected.png`、`67-process-readonly.png`、`68-perf-500-2d.png`、`69-perf-500-3d.png`、`70-perf-1000-2d.png`。
- `docs/V4-PHASE5D-NOTES.md`（本文件）。

修改：
- `v4/web/model.js`：Processes 校验/默认值/CRUD/`layouts[].processes` 校验与位置 CRUD/删除节点端口清理/导出。
- `v4/web/app.js`：2D 过程面板/弹窗/卡片/派生连线/拖拽/撤销/只读；2D 渲染缓存与 O(N+R) 预计算、性能模式 UI；3D 过程模型字段与回调；路径/详情/渲染面板缓存；性能计时。
- `v4/web/spatial3d.js`：3D 过程八面体标记/标签/连线/层开关/选中高亮/无锚点提示/射线拾取；大图实例化节点、合批关系/结构边、共享几何、按需渲染、标签上限与缓存、WebGL 参数调整。
- `v4/web/index.html`：顶栏「过程」按钮、性能标记、侧栏末尾「过程 Processes」「大图性能模式」面板、过程编辑弹窗、3D「过程层」开关、脚本引入顺序（`process-utils.js` 在 `spatial3d.js` 之前）、帮助说明、标题/副标题追加 `+5D`。
- `v4/web/styles.css`：末尾追加 Phase 5D 样式（过程卡片/派生连线/面板/弹窗/3D 标签/性能标记/性能模式视觉精简），未改旧选择器语义。
- `v4/README.md`：新增 §14。

未改：`v4/server.js`（沿用现有 knowledge GET/POST 校验/备份/原子写/只读；`validateKnowledge` 扩展后服务端自动生效）、`v4/web/spatial-scene.js`、`v4/web/path-utils.js`、`v4/web/spatial-layout.js`、`v4/web/section-geometry.js`、`v4/web/spatial-edit.js`、`v4/onenote-connector.js`、`v4/connectors/onenote.ps1`、`v4/launcher`、旧 v3。

## 2. 过程数据模型（向后兼容）

```jsonc
{
  "id": "proc-001",                 // processes 内唯一；与节点/关系 ID 冲突时 addProcess 拒绝
  "name": "推导：A+B → C",
  "type": "deduction",              // deduction | experiment | synthesis | causal | other（缺省 other）
  "status": "active",               // draft | active | supported | refuted | archived（缺省 draft）
  "inputs":  [{ "nodeId": "n-a", "role": "前提" }],
  "outputs": [{ "nodeId": "n-c", "role": "结论" }],
  "note": "",                       // 字符串（缺省 ""）
  "evidence": [],                   // 数组：字符串或普通对象（缺省 []）
  "createdAt": 1766707200000,
  "updatedAt": 1766707200000
}
```

语义与规则：
- **一等对象、不是节点/关系**：过程不参与节点卡片计数、节点搜索、父子结构树、布局引擎、路径探索、Section 几何成员/Workspace/端口/`sectionImpact`；不会自动生成或修改 `relations`，不改 `mapParentId`、节点、资源、`researchSections`、`spatialMaps`。过程输入/输出连线完全由端口派生，只用于 2D/3D 显示。
- **端口策略**：端口为 `{nodeId, role?}`，`nodeId` 必须指向已存在节点；`role` 若存在必须为字符串（空串/空白保存时省略）。**同一侧**（inputs 或 outputs）同一 `nodeId` 不可重复（校验与 CRUD 都拒绝，错误可读，如 `inputs duplicate nodeId: n-a`）；**同一节点可同时作为输入与输出**（表示转化）。
- **至少一个端口**：`addProcess` 强制至少 1 个端口；`updateProcess` 允许移除到 0 个端口（用于清理/编辑），因为删除节点会清空端口而空过程不自动删除；校验允许空端口以兼容旧 `{id,name}` 保留条目与删除节点后的空过程。UI 对无端口过程显示警告，不静默删除。
- **旧文档兼容**：Phase 1–5C 文档中 `processes: []` 或仅 `{id,name}` 的保留条目继续通过校验；缺省 `type/status/inputs/outputs/note/evidence` 读取时按默认值处理；`normalizeProcess()` 可在保存/导出时按新模型输出（不修改旧数据文件本身）。真实数据 `processes` 当前为 0。
- **删除节点**：`deleteNode` 从所有过程 `inputs/outputs` 移除该节点端口并更新过程 `updatedAt`；空过程保留、不自动删除；撤销恢复原快照（模型纯函数，不修改输入文档）。
- **删除过程**：`deleteProcess` 只删过程与其 2D 位置（`layouts[].processes[id]`），不删节点/关系/资源；撤销可恢复过程与位置。
- **2D 位置**：`layouts[0].processes = { "<processId>": { "x": number, "y": number } }`（可选）。校验：必须是对象；key 必须存在对应过程；`x/y` 必须有限数值；旧文档无该字段仍有效。未手动放置时按端口节点 2D 位置质心自动定位（只读显示、不写入）；单端口/质心与端口节点重合时 2D 显示位置向上偏移 112px 以免卡片遮住节点（仅显示偏移，不写数据）；无端口时回退到固定显示位置并在面板提示。拖拽过程卡片写入 `layouts[0].processes`（一次拖动一个撤销项），不改 `layouts[0].nodes`。
- **3D 位置**：不新增 `processPositions`，不改 `SpatialMap.nodePositions`/布局/截面/路径。3D 锚点 = 已放置且可见（受 3D「显示隐藏」影响）的端口节点 3D 坐标质心；无已放置可见端口的过程不绘制，侧栏列出「无 3D 锚点（未放置/隐藏/缺失）」原因。3D 只读，不可拖拽，3D 编辑工具（移动节点/截面）忽略过程标记。
- **ID 策略**：默认生成 `proc-001` 起（跳过已占用）；显式 ID 与已有过程、节点或关系 ID 冲突时 `addProcess` 拒绝。

模型 API（`V4Model`）：`PROCESS_TYPES`、`PROCESS_STATUSES`、`PROCESS_DEFAULT_TYPE/STATUS`、`findProcess`、`normalizeProcess`、`processPortCount`、`addProcess(doc, input, now)`、`updateProcess(doc, id, patch, now)`、`deleteProcess(doc, id, now)`、`setProcessPosition(doc, id, x, y)`、`clearProcessPosition(doc, id)`（均纯函数，返回 `{ok, doc}` 或 `{ok:false, error}`）。

纯辅助（`V4ProcessUtils`）：`typeMeta/statusMeta`、`processPorts/processPortCounts/processPortNodeIds`、`processLinks`（派生连线：输入=节点→过程 蓝色虚线，输出=过程→节点 琥珀实线；支持可见集合/缺失标记）、`processAutoPosition2D/processPosition2D`、`processAnchor3D`（返回质心、已放置/未放置/被隐藏/缺失端口列表，不写数据）、`processIssues`（无端口/缺失节点/无 3D 锚点，可读提示）、`perfModeFor(doc, preference)`。

## 3. 2D UI 与可视化

- **入口**：顶栏「过程」按钮（滚动定位侧栏过程面板）；侧栏末尾「过程 Processes」面板：新建/编辑/删除、2D 显示开关、派生连线显示开关、统计、过程列表（名称/类型/状态/端口数/警告）、选中过程详情（类型/状态/2D 位置来源/备注/证据/输入输出端口按钮可跳转节点/问题提示/只读提示）。
- **新建/编辑弹窗**：名称、类型 5 枚举、状态 5 枚举、备注、证据（每行一条；`{...}` 行解析为对象，其余为字符串）、端口编辑（按标题/ID/类型过滤节点下拉 + 可选角色 + 「+ 输入 / + 输出」；端口行可编辑角色、⇄ 移到另一侧（目标侧已有同节点时拒绝并提示）、× 移除；显示节点标题与 ID）。保存前用模型纯函数预校验，错误显示在弹窗内（不关闭、不写历史、不脏）；成功保存进入现有撤销栈、关闭弹窗并选中新过程；取消/×/Esc/点击遮罩关闭且不写；只读模式禁止打开新建/编辑/删除/拖拽。
- **画布过程卡片**：与节点卡片明显区分（菱形图标、斜切圆角 `16px 4px`、类型色边框、状态色 chip、输入/输出摘要、无端口警告），显示名称/类型/状态/端口数/前 3 个端口标题与角色；选中过程高亮并淡化其它过程派生连线；端口节点加 `.process-port` 高亮。
- **派生连线**：在 `#edges` 中绘制（`path.process-edge[data-proc-edge][data-proc-id][data-node-id]`），输入蓝色虚线（箭头指向过程）、输出琥珀实线（箭头指向节点）；**不是 relations**，不写入数据，不参与关系类型/layer 过滤（过滤全部关系后仍显示），不进入路径探索/结构边计数；受独立「显示过程输入/输出连线」开关控制。
- **选择协调**：选择过程不改变当前节点选中（`state.selectedId` 保留）与关系；选择节点会清除过程选中；从过程详情点击端口节点跳转并保留过程选中（2D 定位/3D 聚焦，必要时打开 3D「显示隐藏」）。过程选中与 3D 同步（同一 `state.processes.selectedId`）。
- **拖拽**：仅过程卡片可拖，更新 `layouts[0].processes`（四舍五入像素坐标），单撤销项，toast 提示；不改节点布局/3D 坐标；只读模式忽略拖拽。
- **删除**：确认弹窗说明只删过程与其 2D 位置，不删节点/关系/资源；撤销恢复过程与位置。

## 4. 3D 行为

- **标记**：八面体（`OctahedronGeometry(0.36)`），类型颜色（`MeshPhongMaterial`），位于已放置可见端口节点质心；标签 `.process-label3d[data-process-id]`（菱形色点 + 名称 + 类型 chip），可点击选择（与 2D 过程选中同步）。
- **连线**：每个已放置可见端口一条：输入蓝色虚线（`LineDashedMaterial`）、输出琥珀实线（`LineBasicMaterial`），节点→过程或过程→节点；不参与关系过滤/结构层。
- **层开关**：3D 面板新增「过程层」复选框（`#sp3ShowProcesses`）；关闭后标记/连线/标签全部移除；独立于关系类型/layer/结构/截面层。
- **选中/高亮**：选中过程标记放大 1.35、emissive 紫色、其余过程标记/连线/标签淡化；端口节点标签加 `.is-process-port`；选中节点不并入过程邻域（过程不参与 `neighborhood`）；过程选中不改变节点邻域高亮规则。
- **无锚点/无端口**：不绘制；侧栏过程详情显示「无 3D 锚点（未放置/隐藏/缺失 N）」或「无端口」提示；`get3dInfo()` 新增 `processMarkerCount / processLinkCount / processLabelCount / processAnchoredCount / processUnanchoredIds / processUnanchored / processSelectedId / perfMode`。
- **只读与编辑工具**：3D 过程层只读，不可拖拽；`move-node` / `move-section` / `rotate-section` 工具不拾取/拖动过程；不写 `spatialMaps`/`nodePositions`；3D 编辑忽略过程。

## 5. 大规模性能

### 5.1 合成基准数据（测试/临时 data，仅内存）
`tests/phase5d-fixture.js` 生成有效 v4 文档：
- 500 节点 + 1000 条逻辑关系（8 类型循环，部分带标签）+ 4 叉父子结构（499 条结构边）+ 9 个过程（8 个有端口 + 1 个仅未放置端口/无 3D 锚点）+ 2 个研究截面 + 3D 位置（497 已放置、3 未放置）。
- 1000 节点 + 2000 条关系 + 13 个过程 + 2 截面（压力/降级）。

### 5.2 Node 侧基准（`node tests/phase5d-perf.test.js`，同一开发机；数值随机器负载波动，取该次运行/多次最优）
- 500 节点：校验 **3.1ms**；`visibleNodeModel` **0.8ms**；`buildViewGraph` **1.34ms**；`filterRelations` **0.57ms**；`neighborhood` 深度 2 **1.38ms**；`findPaths` 6 跳 **6.63ms**；标签布局 500 项 **2.11ms**；9 过程 3D 锚点 **0.47ms**；9 过程 2D 位置 **0.05ms**；`initializeLayout` 500 未放置节点 **479ms**；局部布局预览 hops=1 **1142ms**。
- 1000 节点：校验 **5.45ms**；`buildViewGraph` **2.27ms**；标签布局 1000 项 **1.03ms**；自动性能模式判定为 compact。
- 断言阈值宽松（校验 500 < 3s / 1000 < 8s、视图图 < 2.5s/5s、过滤 < 1s、路径 < 3s、标签布局 < 1.5s、初始化布局 < 15s），结果远低于阈值。

### 5.3 浏览器端（无头 Edge + SwiftShader 软件 WebGL，Windows；`node tests/phase5d-smoke.js`）
| 指标 | 500 节点实测 | 目标 | 1000 节点实测 |
|---|---|---|---|
| 2D 加载→可交互（应用内 `loadMs`，含 fetch/解析/首次渲染） | **271ms**（多次 162–271ms） | ≤ 5s | **391ms**（降级 compact） |
| 无头墙钟到 `state.ready`（含浏览器/Edge 启动/合成开销） | 4.1s | 记录 | 5.4s |
| 2D 节点选择（复用缓存，仅更新 class） | **437ms** | 不整图卡死 | 未单测（同机制） |
| 2D 关系过滤切换（隐藏 references：1000→875 条） | **1.15s** | < 2.5s | — |
| 2D 路径搜索（n-0001→n-0018，含高亮） | **1.01s** | < 4s | — |
| 切换 3D 应用侧首帧（`renderAll` 含场景构建 + 首次 WebGL 提交） | **2.5–3.1s**（build 0.8–1.7s + 首帧 render 0.5s + 其余面板/截面） | ≤ 8s | 未切换 3D（2D 可打开 + 明确性能模式提示） |
| 无头 rAF 首帧墙钟（含软件合成器帧延迟，小文档基线同样数秒） | 9.6–10.3s（其中 rAF 等待 7.7s） | 记录/说明 | — |
| 3D 场景规模（compact） | 497 节点 / 988 条已绘制关系 / 8 过程标记 / 20 过程连线；**49 draw calls、28,188 三角形、42 几何体、7 着色程序** | 不创建数千材质/几何 | — |
| 3D 选中（不重建场景） | **368ms** | < 1.5s | — |
| 3D 关系过滤切换（重建 compact 场景） | **1.23s** | < 6s | — |
| 3D 轨道旋转 | yaw 0.72 → 0.048（可旋转，无冻结） | 可 orbit | — |
| 手动切换「详细」模式（1000 节点） | — | 可切换、不写数据 | 1.73s，恢复 1000 摘要 + 2000 关系标签 |
| 只读/脏标记/外网/错误 | dirty 保持 false、0 外网、0 console.error/异常 | — | 同左 |

> 说明：无头 SwiftShader 环境合成一帧本身耗时数秒（小文档切 3D 同样如此），因此 3D 首帧验收采用应用侧指标（`renderAll` 含场景构建 + 首次 `renderer.render` 提交），并同时记录无头 rAF 墙钟，未伪造。真实 GPU 浏览器会显著更快；本机未在独立 GPU 环境复测。

### 5.4 已实施优化
2D：
- 节点/边渲染缓存：文档引用 + 可见集合/折叠 + 过滤/资源状态 + 性能模式签名不变时跳过重建，仅按 ID 更新选中/路径/过程端口 class（选择/高亮不重建 500 卡片与 1000 SVG 边）。
- O(N+R) 预计算：资源链接/关系/过滤后关系计数一次构建 Map，消除每节点全表扫描。
- SVG 边改为字符串批量构建（一次 `innerHTML`），关系/结构/过程派生边分组；路径/过滤变更才重建边。
- 路径节点下拉与详情面板按文档/签名缓存，避免每次 `renderAll` 重建 500–1000 个 `<option>`。
- 性能模式（自动阈值：节点 > 300 或关系 > 600 或过程 > 100；可手动 自动/详细/性能）：compact 下省略节点摘要/徽章与关系标签，禁用卡片重阴影/背景点阵与过渡；显示顶栏性能徽标与侧栏计数/原因；仅视图状态，不写数据、不改语义/坐标、不自动保存；只读可用。
3D：
- 节点：共享几何（每场景一套球/环几何）；compact 下所有节点球合并为单个 `InstancedMesh`（逐实例颜色表达选中/邻域/路径/悬停，1 次 draw call），低多边形球（7×5 段）、`MeshBasicMaterial`、单选中环；全模式保留原逐节点 Mesh/材质/发光规则（旧测试/视觉不变）。
- 关系/结构边：compact 下按关系类型合批为 `LineSegments`（曲线 + 箭头线段，逐顶点颜色用于淡化，最多 9+1 个 draw call），不再为每条关系创建 `TubeGeometry`/锥体/标签；全模式保留原 Tube/箭头/标签。
- 过程：共享八面体几何；每过程标记/连线/标签（数量少）；不参与合批节点邻域。
- 按需渲染：仅相机/高亮/模型/尺寸变化时渲染，空闲不持续占用软件 WebGL；标签上限 compact 36 / full 80，标签样式写入去重，邻域计算缓存。
- 画布缓冲预分配：按 2D 容器尺寸初始化 3D 画布，避免首次 2D→3D 切换的缓冲重分配停顿（实测该重分配在软件 WebGL 下 8–13s）；`antialias:false`、`preserveDrawingBuffer:false` 降低软件光栅成本。
- 保留全部旧功能：关系类型/layer 过滤、结构层、截面、Workspace、3D 编辑、路径高亮、标签、相机 fit/focus；无新依赖。

### 5.5 性能模式与降级
- 阈值判定在 `process-utils.perfModeFor`；顶栏 `#perfBadge` 与侧栏「大图性能模式」面板显示当前模式、计数、阈值触发原因、加载/2D 首帧/3D 首帧耗时；可手动切 自动/详细/性能（不写 knowledge、不标脏、不自动保存）。
- 1000 节点：2D 以 compact 打开，1000 卡片 + 2000 关系边，0 丢数据（`docNodes=1000`、`docRels=2000`）、0 崩溃/白屏、dirty=false；可手动切详细模式（1.73s）并切回自动。未对 1000 节点 3D 做专项优化/验收（列为限制）。

## 6. 测试与回归

新增：
- `v4/tests/phase5d-process.test.js`（17 checks 通过）：默认值/旧 `{id,name}` 兼容/`normalizeProcess`/字段枚举与类型/端口存在性/同侧重复拒绝/跨侧允许/ID 冲突/校验错误/layout.processes 校验/CRUD 隔离（节点、关系、`mapParentId`、资源、Section、SpatialMap、节点布局逐字节不变）/删除节点清理端口且保留空过程/撤销快照/2D 位置 CRUD 与删除清理/派生连线/2D 质心与手动覆盖/3D 锚点与不写坐标/未放置/隐藏/缺失提示/与 `spatial-scene` 统计、过滤、邻域、结构边、视图图完全一致/性能模式阈值/元数据覆盖。
- `v4/tests/phase5d-perf.test.js`（19 checks 通过）：500/1000 合成图校验与 Node 侧基准（结果见 §5.2）。
- `v4/tests/phase5d-smoke.js`：无头 Edge 全流程（见 §5.3 与下）。
  - 小文档：初始 2D 卡片/派生边/关系不变/未标脏；选节点后选过程（不改节点选中、3 端口高亮、3 派生边高亮、详情）；端口跳转；关系过滤全关/恢复与路径探索（派生边不受影响、路径边仅逻辑关系）；新建过程弹窗（名称/类型/状态/备注/证据对象解析/端口角色/校验错误不关闭不写历史/取消不写）；编辑（改名/状态/交换侧/新增输入/端口重排）；真实鼠标拖拽过程卡片写 `layouts[0].processes`（节点布局/3D 坐标不变、单撤销）；撤销/重做；确认删除（清理位置、撤销恢复过程与位置）；删除节点清理端口并撤销恢复；3D 标记/连线/标签/射线拾取（真实鼠标点击八面体）/标签点击/选中高亮/端口节点标签/无锚点提示/过程层开关/3D 编辑工具不拖过程不写坐标/3D 关系过滤独立；`?readonly=1` 按钮禁用、拖拽无效、只读提示；无自动保存（文件哈希不变）。
  - 500 节点：2D 加载/选择/过滤/路径/切换 3D/首帧/orbit/3D 选择/3D 过滤/性能模式；1000 节点：打开/降级提示/手动详细与自动切换。
  - 截图 63–70（+63b）。
  - 断言 0 console.error/异常、0 外部网络请求；真实 `data/v4` 与旧 v3 哈希前后一致；临时目录/进程清理；`process.exit` 兜底。
- 回归（全部通过）：
  - v4 全部 Node 测试 20 个（含新增 2 个）：`model`、`phase2-model/preview/server`、`phase3-layout/model/server/view`、`phase4-geometry/layout/model/server/view`、`phase5a-edit`、`phase5b-pdf-index`、`phase5c-onenote/path`、`phase5d-perf/process`、`server`。
  - 旧浏览器 smoke 8 个：`browser-smoke`、`phase2-smoke`、`phase3-smoke`、`phase4-smoke`、`context-menu-smoke`、`phase5a-smoke`、`phase5b-smoke`、`phase5c-smoke`。
  - 旧 v3 测试 23 个通过（未修改旧 v3 文件/测试）。

## 7. 真实数据保护与清理
- 测试全程仅使用 `%TEMP%\v4-phase5d-smoke-*` 临时 data + 随机端口 + 临时 Edge profile + 合成数据；未启停 48830/启动器，未读写真实 OneNote/PDF，未碰真实 `data/v4` 与旧 v3。
- 前后哈希（一致）：
  - `data/v4/knowledge.json`：SHA256 `13F3531493D98C81D52C378C52D2C545976AB84F0CE0AC37C48E02EE8EE0FA87`，3426 B。
  - `data/v4/backups/knowledge-20261226-140823-057.json`：SHA256 `402BC444F4ED8EABDE5CD62A7E901E7FB21D2121AD1853F2B3261FF2C06781C6`。
  - 旧 v3 `data/knowledge.json`：SHA256 `BBBCB14635FC97D49DC523EDE84ACADCEF7072CD179F29EF407694F16AA1DC35`，383851 B。
- 已清理 `%TEMP%\v4-*`（本阶段及遗留测试临时目录/脚本/输出）与测试进程；未杀用户常规 msedge。

## 8. 限制与未做（后续）
- 未做多 SpatialMap/切换/更多视图（5E）；过程不进入 Research Section/Workspace/ports/`sectionImpact`、不参与路径探索/自动推导/OCR/语义、不做过程到过程连线/子过程/嵌套。
- 过程 3D 位置仅质心只读，不支持手动 3D 放置/拖拽；`showHidden` 打开时隐藏节点也参与质心（按可见集合），隐藏过程只在面板提示。
- 过程搜索未并入全局搜索（可在过程面板按列表浏览；如需搜索可在 5E 加独立分组）。
- 2D 过程派生连线不逐帧随节点拖动实时更新（节点拖动松开提交后随 `renderAll` 更新）；过程卡片拖拽中连线在松开后更新。
- 1000 节点仅验证 2D 打开/降级/手动详细切换；未验证 1000 节点 3D 首帧/orbit；>1000 未做专项优化。
- 无头 SwiftShader 合成帧延迟较大，3D 首帧/轨道帧率不代表真实 GPU；未在独立 GPU 机器复测。3D compact 节点使用低多边形 `MeshBasicMaterial` 平涂（无高光/逐节点透明度），选中/路径/邻域用颜色与标签表达；3D 关系/结构边在 compact 下为合批线段（无管状体积/逐边独立透明度），全模式保留原样。
- 过程弹窗证据仅支持每行文本或 `{...}` 单行 JSON 对象；不支持富文本/附件/多行对象编辑；不支持拖拽端口排序（用 ⇄/× 与重新添加）。
- 不自动保存；保存仍需 Ctrl+S/按钮；只读模式仅浏览。
