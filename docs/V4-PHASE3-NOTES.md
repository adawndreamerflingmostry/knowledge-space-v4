# Knowledge Space v4 · Phase 3 说明（新增文档，不改旧 docs）

> 对应实现：`OneNoteMindMap/v4/`（`web/model.js`、`web/spatial-layout.js`、`web/spatial-scene.js`、`web/spatial3d.js`、`web/vendor/three.min.js`、`web/index.html`、`web/styles.css`、`web/app.js`、`server.js`、新增 tests、README、screenshots）。
> 回执：`E:\project\软件设计\OneNoteMindMap-WorkBuddy-receipt-v4-phase3.md`。
> 本文件记录 Phase 3 的 SpatialMap 数据模型、布局引擎、3D 视图、集成、安全/只读、验证与限制。旧 v3 文档/代码/数据未修改；`data/v4` 未创建。

## 1. 范围与边界

- 在 Phase 1/2 基础上增量实现：SpatialMap（3D 视觉位置）、3D 视图（Three.js r128 本地 vendored）、9 类逻辑关系 3D 样式/过滤/邻域高亮/标签、结构/父子层（`mapParentId` 独立样式）、坐标轴/网格/轨道相机/适应/聚焦、未放置列表、3D 侧栏、手动位置/锁定/mode、布局引擎（初始化/局部/全局预览确认/回滚/撤销）、只读与保存/刷新整合。
- 不重写 2D 导图；不修改旧 v3 任何文件/数据；不迁移旧数据；不连接/不写 OneNote；不引入 npm/外网/CDN；不做 Research Section / 截面 / PDF 内嵌阅读 / 文本索引 / 缩略图。
- 布局引擎只操作 `SpatialMap.nodePositions`（视觉布局），**不把距离/高度解释为知识属性**；不修改节点内容/标题/资源/关联、`mapParentId/mapOrder`、`relations`、2D `layouts`（坐标/隐藏）、`researchSections`、`settings`、`processes`、`resources`、`sections`。
- 测试只使用 `os.tmpdir()` 临时 data 目录 + 随机端口 + 临时 Edge profile；不读写真实 `data/v4/`；不停止用户占用 48830 的服务；v3 数据/代码/测试零改动。
- 向后兼容：无 `spatialMaps` 或 `spatialMaps: []` 的 Phase 1/2 文档可加载/校验/保存/操作；打开不写盘；首次保存或 3D 编辑时前端 `ensureSpatialMap` 补默认 `map-main`；旧测试全部通过。

## 2. 数据模型（`v4/web/model.js`）

### 2.1 SpatialMap 结构

```jsonc
{
  "id": "map-main",
  "name": "Knowledge Universe",
  "coordinateSystem": "cartesian3", // 右手系：X 水平 / Y 深度 / Z 垂直（场景 Z 向上）
  "nodePositions": {
    "n-001": { "x": 0, "y": 0, "z": 0, "mode": "auto", "locked": false, "status": "placed" }
  },
  "sections": [],  // Phase 4 预留；Phase 3 恒为空，引擎不触碰
  "camera": {}     // 可选；Phase 3 相机仅内存视图状态，不写盘、不标 dirty
}
```

- 新空文档 `createEmptyKnowledge`：`spatialMaps: [createDefaultSpatialMap()]`（`map-main`）。
- `mode`：`auto`（初始化/自动布局输出）| `manual`（用户显式输入/应用）。
- `locked`：`true` 时不可编辑，自动布局**永不移动**；`locked:true` ⇔ `status:"locked"`。
- `status`：`unplaced` | `placed` | `locked`。
- **未放置**：`nodePositions[id]` 缺失（优先）或 `{status:'unplaced'}`；未放置节点不能锁定；若 unplaced 条目带坐标必须全部有限（忽略坐标）。
- 校验（`validateKnowledge`）：
  - `spatialMaps` 可选、必须数组（`[]` 有效）；每个 map 为对象，`id` 非空唯一；`coordinateSystem` 缺省或 `cartesian3`；`name` 字符串；`sections` 数组；`camera` 对象；`nodePositions` 必须对象。
  - `nodePositions` key 必须是存在的节点 id（悬空拒绝）；条目必须对象；`status` 合法；`mode` 若存在合法；`locked` 若存在布尔。
  - placed/locked：`mode` 必填、`locked` 必填布尔、`x/y/z` 必填有限数字；`locked:true` 必须 `status:'locked'`；`status:'locked'` 必须 `locked:true`；`placed` 不可 `locked:true`。
  - unplaced：不可 `locked:true`；坐标若出现必须三个全有限。
  - 未知 mode/status/locked 类型、非有限坐标（含 JSON `1e999` → Infinity）、缺失坐标、半坐标均拒绝。

### 2.2 纯函数

- `createDefaultSpatialMap()`、`spatialMapOf(doc)`（无 map 返回 null，不修改）、`ensureSpatialMap(doc)`（返回补默认 map 的克隆；输入不变）。
- `getSpatialPosition(doc, nodeId)` → `{x,y,z,mode,locked,status}` 或 `null`（缺失/unplaced/非有限均 null）；`spatialPositionStatus(doc,nodeId)`。
- `setSpatialPosition(doc,nodeId,{x,y,z},opts,now)`：节点存在、坐标有限、未锁定；写 `{x,y,z,mode:'manual',locked:false,status:'placed'}`；可选 `opts.mode:'auto'` 仅用于测试/辅助；只改 `spatialMaps[0].nodePositions`（缺 map 时补默认 map）并更新 `updatedAt`；不触碰 2D/节点/关系。
- `setSpatialLocked(doc,nodeId,locked,now)`：仅已放置节点；锁定保留 mode → `locked:true,status:'locked'`；解锁保留 mode → `locked:false,status:'placed'`；unplaced 拒绝。
- `setSpatialMode(doc,nodeId,mode,now)`：仅已放置/已锁定节点；只改 mode 不移动坐标；unplaced/非法 mode 拒绝。
- `deleteNode`：除 2D 位置/隐藏/关系/资源关联/子节点回退外，删除所有 `spatialMaps[].nodePositions[id]`；模型纯函数 + 前端撤销快照可恢复（验证：删除前快照仍含位置）。
- 2D 操作（`setNodePosition`/`hideNodes`/`showNodes`/父子等）不改 `spatialMaps`；3D 操作不改 `layouts`/`nodes`/`relations`。

## 3. 布局引擎（`v4/web/spatial-layout.js`，纯 UMD）

### 3.1 API

| 函数 | 说明 |
|---|---|
| `ALGORITHM_VERSION` | `ks-layout-v4-1.0.0`；记录在每个 preview/apply/initialize 结果 |
| `DEFAULT_OPTIONS` / `normalizeOptions(raw)` | 默认参数/权重；严格校验并返回归一化 options（seed `>>>0`、迭代/超时/上限整数化） |
| `validateDoc(doc)` / `validatePreview(doc, preview)` | 输入/预览校验，返回 `{ok, errors}` |
| `initializeLayout(doc, options)` | 仅给缺失/unplaced 节点分配位置；已有有效坐标逐字节不变；确定性球壳分布；幂等；返回 `{ok, applied:true, doc, changes, changedIds, before, after, metricsBefore, metricsAfter, ...}` |
| `previewLocalOptimize(doc, {seedNodeIds, hops:1\|2\|'all', options})` | ego 邻域（逻辑关系 + 结构边，BFS）；邻域外不动；返回 preview（不写 doc） |
| `previewGlobalOptimize(doc, options)` | 全部已放置节点；返回 preview（不写 doc） |
| `applyPreview(doc, preview, confirm)` | 必须显式确认；校验 preview 未被篡改；失败整笔回滚；成功仅写 `spatialMaps[0].nodePositions` |
| `runLocalOptimize(doc, opts, confirm)` / `runGlobalOptimize(doc, options, confirm)` | 便捷组合（preview + apply） |
| `neighborhoodIds(seedIds, doc, hops)` | 无向逻辑关系 + `mapParentId` 结构边 BFS |
| `computeMetrics(doc, positionsOverride?, baseline?, options?)` | 指标 + energy |
| `snapshotSpatialMap` / `restoreSpatialMap` / `rollbackTransaction` / `undoTransaction` / `redoTransaction` | 快照/回滚/撤销/重做辅助（前端另用整文档快照栈） |
| `stableNodeIds` / `placedIds` / `hierarchyEdges` | 确定性排序/放置集合/父子边 |

### 3.2 约束与保护

- **locked 永不移动**（即使 `includeManual:true`）。
- **manual 默认保护**；只有 `options.includeManual === true` 才可移动 manual；被自动布局移动后输出 `mode:'auto', locked:false, status:'placed'`。
- 局部优化：仅种子 ego 邻域内、已放置、非保护节点可动；邻域外节点坐标逐字节不变（preview.after 与 apply 结果均验证）。`hops` 必须是 1–50 整数或 `'all'`；至少一个有效种子。
- 全局优化：仅已放置节点；未放置不参与（需先初始化/设置坐标）。
- 隐藏节点（2D `hiddenNodeIds`）不阻止布局参与（隐藏仅显示层；引擎不读取 hidden）。
- 输入 doc 永不被修改（所有函数克隆/返回新文档；失败返回原文档副本）。

### 3.3 目标函数与指标

- 权重（`DEFAULT_OPTIONS.weights`，可配置、经校验 0–100，未知权重键拒绝）：
  - `relation: 1`：逻辑关系拉向 `idealRelationLength`（默认 1.4）；
  - `collision: 3`：近距排斥（`collisionRadius` 默认 0.9，范围 `collisionRadius*1.4`；碰撞数统计距离 `< collisionRadius`）；
  - `hierarchy: 0.5`：`mapParentId` 父子拉向 `idealHierarchyLength`（默认 1.1）；
  - `distribution: 0.3`：向目标球壳（`distributionRadius` 默认 2.6）分布；
  - `stability: 0.35`：贴近本次操作基线（局部/全局均以操作前坐标为基线），限制漂移。
- 参数范围：`seed` 任意有限数（`>>>0`）；`iterations`/`localIterations` 1–1000；`stepSize (0,1]`；`maxStep (0,10]`；`idealRelationLength/idealHierarchyLength (0,100]`；`collisionRadius (0,50]`；`distributionRadius (0,100]`；`timeoutMs [1,60000]`；`maxNodes [1,5000]`（默认 1000）；`includeManual` 必须布尔。
- 指标（`metricsBefore/After`）：`nodeCount`、`relationCount`、`relationLength{mean,max,total}`、`hierarchy{count,mean,max}`、`collisions` + `collisionPairs`（前 20）、`distribution{bbox,size,centroid,rmsRadius}`、`stability{meanDisplacement,maxDisplacement}`、`energy`（加权和）+ `energyNote`。
- `energy` 只在**同一场景、同一权重**下前后可比（预览弹窗与 README 明示）。
- 实测：30 节点预览 ~38ms；100 节点预览 ~378ms、应用 ~7ms（本机，含 80 轮碰撞松弛）。

### 3.4 确定性

- 显式 `seed`；所有节点 id 排序（`localeCompare`）；`ALGORITHM_VERSION`；完整 `options/weights` 记录在每个 preview/apply/initialize 中；`transactionId` 由 op/seed/iterations/scope/变更节点集合哈希确定性生成。
- 仅用 `mulberry32(seed)` 确定性 RNG（初始化球壳角度/半径抖动；优化主循环的 Gauss-Seidel 遍历顺序由 seed 确定性排列），**不使用 `Math.random`**。
- 同输入 + 同 seed + 同版本 → preview/apply 结果逐字节一致（测试 `deepStrictEqual`）；初始化不同 seed 产生不同分布；优化器对同一场景通常收敛到同一局部最优（seed 仍记录在 options/transactionId；初始化对 seed 敏感）。
- 不做全局最优保证；`timeoutMs` 是安全守卫（超时返回错误并回滚，非确定性测试不使用极短超时）。

### 3.5 预览与确认 / 防篡改

- 预览返回：`ok, preview:true, applied:false, op, transactionId, algorithmVersion, seed, options, changes:[{nodeId,before,after,displacement,modeBefore,modeAfter}], changedIds, scopeNodeIds, protectedIds, protectedDetails:[{nodeId,reason}], metricsBefore, metricsAfter, sectionImpact:[], before:{spatialMap}, after:{spatialMap}, proposedNodePositions`；局部另含 `scopeAllNodeIds, hops, seedNodeIds`。
- `applyPreview` 未确认 → `confirmation-required`，文档不变；确认后逐项校验：
  1. preview 标志（`ok:true, preview:true, applied:false`）、`op` ∈ {global-optimize, local-optimize}；
  2. `algorithmVersion === ALGORITHM_VERSION`；`options` 存在且可归一化；`seed` 与 `options.seed` 一致；
  3. `sectionImpact` 为数组；`changes` 数组；`changedIds` 与 changes 顺序/内容一致；无重复 nodeId；
  4. 每个 change：节点存在、当前已放置、`before` 有限且与当前坐标一致（1e-6）；`after` 有限且 `|coord| <= 1e6`；
  5. 当前节点不是 locked；manual 且未 `includeManual` 拒绝；changed 节点不得出现在 `protectedIds` 或 `protectedDetails`（防止篡改 options.includeManual 但保护清单过期）；
  6. `after.spatialMap.nodePositions` 与每个 change.after 一致；未列出的节点坐标与 before 快照一致（不允许偷偷改未列出节点）；快照不得含未知节点；before 快照不得含未知节点。
- 任一失败 → `{ok:false, applied:false, rolledBack:true, error, errors?, doc:原文档副本}`；输入文档不被修改；整笔回滚。
- 成功 → 克隆 doc，必要时补默认 map，仅对 changes 写 `spatialMaps[0].nodePositions[nodeId] = {x,y,z,mode:'auto',locked:false,status:'placed'}`；不触碰 `updatedAt/revision` 及其他字段；返回 `{ok:true, applied:true, preview:false, doc, changes, changedIds, before, after, metricsBefore, metricsAfter, sectionImpact:[]}`。
- 测试覆盖 18 类篡改：算法版本、seed、options.seed、删除 options、op、applied 标志、sectionImpact 类型、changedIds 不一致、before 不匹配、after 非有限、after 越界、after 快照不匹配、after 快照被改、after 快照未知节点、before 快照未知节点、changes 未知节点、after 快照改未列出节点、locked 节点、受保护 manual、翻转 includeManual 但 protectedIds 过期、重复 change、未放置节点。

## 4. 3D 纯辅助（`v4/web/spatial-scene.js`，纯 UMD，无 Three/DOM 依赖）

- `RELATION_STYLES`（9 类型颜色/虚实/箭头/宽度/标签，与 2D 协调）、`STRUCTURE_STYLE`（`#7dd3fc` 细虚线 + 小箭头 + opacity 0.55）、`TYPE_COLORS`、`nodeColor(node)`（`metadata.nodeColor` 覆盖）。
- `hiddenIds(doc)`、`isHidden`、`positionOf`、`visibleNodeIds(doc,{showHidden})`、`placedNodeIds`、`unplacedNodeIds`、`stats(doc)`（total/placed/unplaced/locked/manual/auto/hidden）。
- `filterRelations(doc,{visibleIds, relationTypes, enabled})`：类型对象为显式 allowlist（`relationTypes[type] === true`），数组/Set 包含判断；`enabled:false` 返回 `[]`。
- `structureEdges(doc, visibleIds?)`：仅 `mapParentId` 父子边（`struct:<childId>`），隐藏/不可见端点跳过；与逻辑关系独立。
- `neighborhood(doc, selectedId, depth, {includeStructure})`：无向 BFS（逻辑关系 + 结构边），返回 `nodeIds/relationIds/structureEdgeIds`；depth `1|2|...|'all'`。
- `computeLabelLayout(items, {width,height,enabled,maxLabels,margin})`：优先级（selected 1000 > neighbor 500 > emphasis 300 > 普通 100 > 关系标签 60，或显式 `priority`）；估算宽度；屏幕外/重叠（除选中外）/超上限隐藏；选中始终保留；`shownCount/total`。
- `buildGridGeometry({extent,step,z})`：XY 平面网格 + X/Y/Z 轴（`coordinateSystem:'cartesian3', upAxis:'z'`）。
- `cameraFit(points, {minRadius,maxRadius,defaultRadius})`：质心 + 最大距离半径，clamp。
- `buildViewGraph(doc, {showHidden, showRelations, showStructure, relationTypes})`：合并可见/放置/关系/结构边/隐藏集合；不改数据。

## 5. 3D 渲染（`v4/web/spatial3d.js`）

- Three.js r128 本地 vendored：`v4/web/vendor/three.min.js`（从 `prototype/ks-v4-poc/vendor/three.min.js` 复制，SHA256 一致；无 CDN/外网）。`index.html` 在 `spatial3d.js`/`app.js` 之前加载。
- 初始化：`WebGLRenderer({antialias:true, alpha:false, preserveDrawingBuffer:true})`；失败或缺少 `THREE` 或 `?nowebgl=1` → 降级（`canvas.hidden=true`、`labelsEl.hidden=true`、显示 `#webglFallback` 文案），不抛异常；2D 不受影响。
- 场景：背景 `#070b16`；Ambient + 2 Directional；`PerspectiveCamera(45, aspect, 0.05, 500)`，`camera.up = (0,0,1)`；Z 轴向上。
- 节点：球体（半径 0.22）；类型色/自定义色；emphasis 金色环；locked 红色环；selected 白色环（billboard 朝向相机）；hover 放大 1.28；隐藏节点（显示隐藏时）opacity 0.35 + 虚线标签 + 「隐藏」徽标；未放置不绘制。
- 逻辑关系：9 类型按 `RELATION_STYLES`；曲线为二次贝塞尔（中点侧向偏移 + Z 抬升）；实线用 TubeGeometry（半径=style.width），虚线用 LineDashedMaterial（dash/gap + computeLineDistances）；箭头为 ConeGeometry（end/both）；非空 `label` 生成 DOM 关系标签（优先级 60，被节点标签避让）。
- 结构/父子层：`structureEdges` 画独立细虚线 + 小箭头，与逻辑关系颜色/线宽/箭头不同；可开关；选中时不在邻域的变暗。
- 坐标轴/网格：`buildGridGeometry({extent:8, step:1})`；网格 `#1c2740`；X 红/Y 绿/Z 蓝。
- 相机：`{target, radius, yaw, pitch}`；初始 yaw 0.72 / pitch 0.42 / radius 12；左键拖动旋转（pitch clamp ±1.45）；右键或 Shift 拖动平移；滚轮缩放 clamp 2.5–90；`fit()` 用 `cameraFit`；`focusNode(id)` 将 target 移到节点并缩小半径；首次进入 3D 且有放置节点时自动 fit；相机只内存。
- 拾取/交互：`Raycaster` 对可见节点球体；点击（移动 < 5px）选中/空白取消；悬停改变 cursor + hover 放大；标签 click 选中、dblclick 聚焦；指针事件 `pointerdown/move/up/cancel` + `wheel`（passive:false）；右键菜单阻止。
- 高亮：选中节点的 `V4SpatialScene.neighborhood`（含结构边）；邻域外节点 opacity 0.14、关系/结构 opacity 0.07；选中环显示；标签 class `is-selected/is-neighbor/is-dim/is-hover/is-hidden-node`。
- 标签：HTML 覆盖层 `#labels3d`；每帧投影 → `computeLabelLayout`（maxLabels 80）→ 显示/隐藏与 left/top；标签开关关闭时全部隐藏并 `visibleLabelCount=0`；`edge-label3d` 独立 class。
- 预览幽灵：`model.preview` 存在时在 after 坐标画黄色线框球（半径 0.16）+ 从 before 到 after 的黄色连线（只对 placed before）。
- 性能：rAF 循环仅在 `active`（3D 视图）时渲染/更新标签；2D 视图暂停；`setModel` 仅在 doc 引用变化/过滤签名变化/preview 变化时重建场景，仅选中/高亮变化时只更新高亮；重建时释放旧 geometry/material 并清空标签 DOM。
- `getInfo()`（供 smoke/调试）：available/fallbackReason/active/nodeCount/relationCount/structureCount/edgeLabelCount/visibleLabelCount/ghostCount/hasSelection/camera/graph 统计。

## 6. 主应用集成（`v4/web/app.js` / `index.html` / `styles.css`）

- 顶栏：`2D 导图 / 3D 空间` 切换（`btnView2D`/`btnView3D`）；2D 专用按钮（新建根/子/同级）在 3D 隐藏；`btnFit` 在 3D 下 fit 3D；撤销/重做/保存/重新加载/隐藏节点/资源库/说明保留。标题/品牌更新为 `v4 · Phase 3`。
- 视图切换 `switchView(mode)`：只改 `state.viewMode` + DOM `hidden` + `body.view-3d` + 3D active/resize/fit（首次）；不写文档、不标 dirty；2D 与 3D 共享 `state.selectedId`；切回 2D 恢复变换。
- 3D 侧栏 `#spatialPanel`（`.only-3d`）：统计 chips、显示过滤（显示隐藏/结构层/关系层/标签/邻域深度/9 类型复选）、布局引擎（seed/局部 hops/includeManual/初始化/局部预览/全局预览/算法版本/说明）、未放置列表、选中节点 3D 位置（status/mode/locked 文案、X/Y/Z 输入、应用位置、锁定/解锁、改为 auto、说明）。
- 3D 手动编辑事件：
  - 应用位置：校验三值非空且有限 → `commitOp(d => M.setSpatialPosition(...))` → toast「3D 位置已更新（mode=manual）；需保存」。
  - 锁定/解锁：未放置拒绝并提示；`commitOp(setSpatialLocked)`；锁定后输入/应用禁用；解锁保留 mode。
  - 改为 auto：`commitOp(setSpatialMode)`；仅 manual 且未锁定时可用。
- 布局事件：
  - 初始化：`guardEdit` → `initializeLayout` → 无变化提示；有变化 `applyEngineResult`（push 整文档快照到 history、清 future、替换 doc、dirty、清 preview、afterChange、toast）。
  - 局部预览：需选中节点；`previewLocalOptimize(state.doc,{seedNodeIds:[selected], hops, options:{seed, includeManual}})` → `openLayoutPreview`。
  - 全局预览：`previewGlobalOptimize` → `openLayoutPreview`。
  - 预览弹窗：`renderLayoutPreview` 渲染 op/tx/算法/seed/权重/范围/概要、指标表（前后/变化/颜色）、变化表（标题/ID/旧新坐标/位移/mode）、保护清单（locked/manual 标签）、Phase 4 截面占位、说明；只读时确认按钮禁用 + 脚注；`btnLayoutConfirm` → `applyPreview(state.doc, preview, true)` → 失败 toast 回滚并关闭；成功关闭弹窗 + `applyEngineResult`；`btnLayoutCancel`/遮罩/Esc/× → `closeLayoutPreview`（清 preview + 3D 幽灵，不改文档）。
  - `afterChange` 自动清除 preview 并关闭弹窗；撤销/重做后 3D 重建。
- 搜索/选择：`selectNode(id, focus)` 在 3D 模式下不调用 `revealNode`（不改数据）；若节点在 2D 隐藏则自动打开视图级 `showHidden` 并 toast；聚焦已放置节点调用 `controller.focusNode(id)`；未放置提示先初始化/设置坐标。2D 行为不变（2D 搜索仍取消隐藏并定位）。
- 未放置列表行点击 → `selectNode(id, true)`；选中后在侧栏显示 unplaced 文案，锁定禁用，可直接输入 X/Y/Z 应用放置。
- 保存：`POST /api/knowledge` body 的 `knowledge` 经 `M.ensureSpatialMap(state.doc)`（旧文档保存补默认 map；已有 map 不变）；保存成功 `state.doc = data.knowledge`。相机/过滤/深度/标签开关/预览不入文档、不标 dirty。
- 只读：`guardEdit` 阻止初始化/应用/手动位置/锁定/mode；按钮/输入禁用；预览按钮仍可用，确认按钮禁用且点击不生效；`confirmLayoutPreview` 首行检查只读并 toast；服务端 `--readonly` 仍 403。
- 撤销/重做：整文档快照包含 `spatialMaps`；布局初始化/应用、手动位置、锁定、mode 变化均可 Ctrl+Z/Ctrl+Y；预览/取消/视图切换/相机/过滤不进入撤销栈。
- `window.__v4` 新增：`SL`、`SS`、`switchView`、`renderSpatial3D`、`renderSpatialPanels`、`get3dInfo`、`spatialStats`、`openLayoutPreview`、`closeLayoutPreview`、`confirmLayoutPreview`。

## 7. 服务端（`v4/server.js`）

- `GET /api/health`：保持 `phase: 2`（Phase 2 既有 smoke 断言）；`features` 新增 `spatial3d: true`、`layoutEngine: true`。
- 静态服务：`v4/web/` 下新增 `spatial-layout.js`、`spatial-scene.js`、`spatial3d.js`、`vendor/three.min.js` 均可直接 GET（JS Content-Type，`Cache-Control: no-store`，禁止路径穿越不变）。
- 保存校验：`POST /api/knowledge` 使用 `validateKnowledge`，因此自动校验 `spatialMaps`；非法 400 且不写文件；旧文档无 `spatialMaps`/`[]` 仍可保存；`--readonly` 403；`baseRevision` 409；覆盖保存前备份不变。
- 服务启动日志更新为 `Knowledge Space v4 · Phase 3`；默认端口/数据目录/CLI 参数不变（`--port --data --host --readonly --disable-picker --dry-open`）。

## 8. 测试与验收（本机实测）

- `node v4/tests/model.test.js` → 通过（Phase 1 回归）。
- `node v4/tests/server.test.js` → 通过（Phase 1 回归）。
- `node v4/tests/phase2-model.test.js` → 通过。
- `node v4/tests/phase2-server.test.js` → 通过（符号链接子测试本机权限跳过）。
- `node v4/tests/phase2-preview.test.js` → 通过。
- `node v4/tests/phase3-model.test.js` → 通过。
- `node v4/tests/phase3-layout.test.js` → 通过（规模实测见 §3.3）。
- `node v4/tests/phase3-view.test.js` → 通过。
- `node v4/tests/phase3-server.test.js` → 通过。
- `node v4/tests/browser-smoke.js` → 通过，0 error（Phase 1 回归；截图 01..05 更新）。
- `node v4/tests/phase2-smoke.js` → 通过，0 error（Phase 2 回归；截图 06..11）。
- `node v4/tests/phase3-smoke.js` → 通过，0 error；新增 7 张截图 `12-3d-overview.png`、`13-3d-show-hidden.png`、`14-3d-selection-neighborhood.png`、`15-3d-manual-edit.png`、`16-layout-preview-global.png`、`17-3d-after-layout-apply.png`、`18-readonly-layout-preview.png`（无头 Edge 软件 WebGL：`--enable-unsafe-swiftshader --use-angle=swiftshader --ignore-gpu-blocklist`）。
- 旧 v3：`OneNoteMindMap/tests/*.test.js` 23 个 → 23/23 通过。
- 真实数据隔离：测试均使用 `os.tmpdir()` 临时目录并在结束时清理；`data/v4` 未创建；旧 `data/knowledge.json` 383851 B、mtime `2026-12-26 11:15:09`、SHA256 `BBBCB14635FC97D49DC523EDE84ACADCEF7072CD179F29EF407694F16AA1DC35` 与基线一致；用户 48830 服务未被停止（PID 28500 仍在监听）。

## 9. 未做 / 已知限制

- Research Section / 截面 Workspace / 平面/交点/外端口/成员与交点变化清单（Phase 4）；`sectionImpact` 仅 `[]` 占位。
- 3D 拖拽编辑（当前侧栏 X/Y/Z 数值 + 应用）；多 `spatialMaps` 切换 UI；相机/过滤持久化；权重/高级参数 UI；大场景分块/WebWorker/LOD/实例化；3D 内部空间/分区渲染。
- 优化是启发式局部搜索，不保证全局最优；`energy` 仅同场景同权重可比；优化对相同输入/seed/版本确定性，但不同 seed 的全局优化通常收敛到同一局部最优（seed 仍影响初始化与事务记录）。
- `timeoutMs` 为安全守卫（超时中止并回滚）；`maxNodes` 默认 1000（可配至 5000），更大规模需后续优化。
- 标签避让为贪心矩形近似，密集场景会隐藏部分标签（可关闭标签或旋转/缩放到稀疏视角）。
- WebGL 不可用时 3D 降级为提示；无头 smoke 用软件 WebGL，真实 GPU 视觉可能略有差异。
- 无自动保存；3D 修改与布局应用均需显式保存；刷新后相机/过滤/标签开关重置，但 3D 位置/锁定/mode 已随文档持久化。
- `data/v4` 真实目录未被本任务创建或写入；真实使用需自行启动服务并保存。
