# Knowledge Space v4 · Phase 5E 说明：多 SpatialMap 与空间视图（Multiple Spatial Maps / Views）

> 范围：v4 独立应用。未改旧 v3 任何文件/数据/测试/文档/zip/C#/exe；未改启动器 `KnowledgeSpace.exe`/`v4/launcher`、`v4/server.js`、OneNote connector、Phase 5B PDF/索引/缓存行为；未改 Phase 5D 过程模型/性能阈值（仅让其随 active map 取 3D 锚点与问题提示）。无 npm 依赖/无外网/CDN/新库。真实 `data/v4` 与旧 v3 数据未读写（哈希核对见 §7）。

## 1. 交付文件

新增：
- `v4/tests/phase5e-multimap.test.js`（16 checks：模型/多 map 纯函数、校验、隔离、布局/几何/Workspace/过程锚点 map 作用域、旧文档兼容）
- `v4/tests/phase5e-smoke.js`（无头 Edge 全流程 smoke，临时 data/端口/profile + 合成数据，`process.exit` 兜底）
- `v4/screenshots/71-multimap-3d-main.png`、`72-multimap-3d-second.png`、`73-multimap-empty-map.png`、`74-multimap-new-modal.png`、`75-multimap-duplicated.png`、`76-multimap-section-workspace.png`、`77-multimap-readonly.png`、`78-multimap-single.png`（8 张，新编号 71+，未覆盖旧图）
- `docs/V4-PHASE5E-NOTES.md`（本文件）

修改：
- `v4/web/model.js`：`spatialMapOf(doc, mapId)`、`resolveActiveMapId`、`createSpatialMap`、`renameSpatialMap`、`deleteSpatialMap`、`duplicateSpatialMap`；`setSpatialPosition/setSpatialLocked/setSpatialMode/spatialPositionStatus` 支持 mapId；`getSpatialPosition` 原已支持 mapId；导出新函数。
- `v4/web/spatial-scene.js`：`positionOf(doc,id,mapId)`、`placedNodeIds/unplacedNodeIds/stats(doc,{mapId})`、`buildViewGraph(doc,{mapId})`（返回 `mapId`、`placedVisibleIds` 按目标 map）。
- `v4/web/section-geometry.js`：`positionsOf(doc,mapId)`、`sectionsOf(doc,mapId)`、`nodeSectionMembership/sectionMembership/sectionRelations/projectAllNodes/allNodeIdsOf` 按 section 自身 map；`classifyNode(nodeId,doc,{mapId})` 按 map 分组、禁止跨 map 交点；`analyzeIntersections(doc,{mapId})`；`computeSectionImpact(before,after,{mapId})`；导出 `positionsOf/sectionsOf`。
- `v4/web/section-workspace.js`：`buildWorkspace` 使用 section 的 map 做交点/所属截面判断。
- `v4/web/spatial-layout.js`：`resolveMapId`、`mapSnapshotOf(doc,mapId)`、`docWithSpatialMap(doc,map,mapId)`；`initializeLayout`/`previewGlobalOptimize`/`previewLocalOptimize`/`validatePreview`/`applyPreview`/`undoTransaction`/`redoTransaction` 支持并保持 `mapId`；`validateDoc` 校验所有 map；旧无 mapId 调用仍操作第一个 map。
- `v4/web/process-utils.js`：`spatialMapOf(doc,mapId)`；`processAnchor3D/processIssues` 支持 `opts.mapId`（默认首 map 兼容）。
- `v4/web/spatial3d.js`：`activeMapIdOf()`（`model.mapId` 优先）；位置/视图图/截面/交点/过程锚点/焦点/fit/拖拽/HUD/`getInfo().mapId`/`getSectionOriginScreen` 均按 active map；`setCamera/getCamera`；`filterSigOf` 含 `mapId`（切换 map 重建场景）。
- `v4/web/app.js`：`state.activeMapId`、`state.mapModal`；active map 解析/切换/安全取消；侧栏空间管理 + 3D 快捷切换栏；地图管理弹窗与校验；空 map 提示与显式初始化；3D 编辑/锁定/应用位置/模式/布局/截面/Workspace/节点选中全部使用 active map；截面对话框「所属空间」；切换/删除 map 时取消拖动、关闭预览/弹窗/Workspace 并清失效选中；撤销/只读/保存/重载适配。
- `v4/web/index.html`：标题/品牌 `+5E`；3D 画布空空间提示 `#sp3MapEmpty`；3D 快捷切换栏 `#sp3QuickMapBar`；侧栏空间管理 `#mapBlock`（置于 `#spatialPanel` 末尾以保持旧侧栏布局/旧 smoke 点击可见性）；`#mapModal`；截面弹窗 `#secMapId`；帮助新增 5E 说明。
- `v4/web/styles.css`：末尾追加地图管理/列表/弹窗错误/空空间提示/快捷切换栏样式；未改旧选择器语义。
- `v4/README.md`：新增 §15。

未改：旧 v3；`v4/server.js`（`validateKnowledge` 扩展后服务端自动接受多 map）；`spatial-edit.js`、`path-utils.js`、`spatial-scene` 的 2D/关系/邻域语义；Phase 5D 过程模型/性能模式阈值；OneNote connector；启动器。

## 2. 数据模型与语义

```jsonc
// knowledge.spatialMaps[]（多个；旧文档 0/1 个仍有效）
{
  "id": "map-main",                  // 必填，spatialMaps 内唯一；新建默认 map-001...
  "name": "主空间",                   // 字符串；新建/重命名要求非空（trim）
  "coordinateSystem": "cartesian3",
  "nodePositions": { "n-a": { "x": 0, "y": 0, "z": 0, "mode": "auto", "locked": false, "status": "placed" } },
  "sections": [],                    // 兼容保留字段；真实截面在顶层 researchSections（按 mapId 绑定）
  "camera": {}                       // 可选：{target:{x,y,z}, radius, yaw, pitch}；仅读取用于切空间恢复，不自动回写
}
```

- **active map 是视图状态**：`state.activeMapId` 不写入 `knowledge.json`、不标脏、不自动保存；刷新/重启后默认回到 `spatialMaps[0]`（旧文档无 maps 时为 `map-main`）。切换只重建 3D 视图，不修改任何文档字段。
- **默认/旧兼容**：无 `spatialMaps` 的旧文档继续通过校验与所有旧 API（默认首 map / `map-main`）；旧 `initializeLayout` 无 mapId 调用仍写第一个 map；旧 `sections` 无 mapId 视为 `map-main`。
- **createSpatialMap(doc, {name?, id?}, now)**：新增空白 map（`nodePositions:{}`、`sections:[]`、`camera:{}`、`coordinateSystem:'cartesian3'`），默认名 `空间 N`，默认 id `map-NNN`（跳过占用）；名称空/空白、显式 id 非法或与已有 map 冲突拒绝；不复制任何坐标/截面/相机；不改节点/关系/过程/资源/2D 布局/其它 map。
- **renameSpatialMap(doc, mapId, name, now)**：仅改目标 map 的 `name`（非空 trim）；不改坐标/截面/相机/active；更新 `doc.updatedAt`。
- **duplicateSpatialMap(doc, mapId, {name?, id?}, now)**：复制源 map 的 `nodePositions`（深拷贝独立）、`camera`（深拷贝）、绑定到源 map 的所有顶层 `researchSections`：为每个截面生成新唯一 id（`section-NNN`）、`mapId=新 mapId`、`createdAt/updatedAt=now`，其余字段深拷贝；新 map `sections:[]`；默认名 `源名 副本`；不复制节点/关系/过程/资源/其它 map；源 map 与源截面逐字段不变。
- **deleteSpatialMap(doc, mapId, now)**：**禁止删除最后一个 map**（返回 `cannot delete the last spatialMap`）；删除目标 map 及所有绑定到它的顶层截面（`(s.mapId||'map-main')===mapId`，含旧无 mapId 且删 map-main 的截面），返回 `deletedSectionIds`、`remainingMapIds`；不删节点/关系/过程/资源/2D 布局/其它 map/其它 map 的截面；删除后 active 解析到剩余首 map（视图状态）。
- **setSpatialPosition(doc,nodeId,coords,opts,now)**：`opts.mapId` 指定目标 map（缺省首 map）；显式 mapId 不存在返回 `spatialMap not found: ...`；只写该 map 的 `nodePositions`。
- **setSpatialLocked(doc,nodeId,locked,now,mapId)**、**setSpatialMode(doc,nodeId,mode,now,mapId)**、**spatialPositionStatus(doc,nodeId,mapId)**：均支持可选 mapId；缺省首 map 兼容旧调用。
- **删除节点**：既有 `deleteNode` 清理所有 `spatialMaps[].nodePositions` 与所有 pinned 引用（Phase 5E 复核通过）；不删除 map。
- **校验**：`validateKnowledge` 校验所有 `spatialMaps[i]` 结构与 `nodePositions`（重复 map id、非法坐标、非法坐标字段拒绝）；`researchSections.mapId` 必须引用存在 map；`camera` 允许普通对象（可选字段，读取时验证有限数值）。
- **截面绑定**：`researchSections[].mapId` 为顶层字段（与既有结构一致）；`addResearchSection` 支持 payload.mapId（旧调用默认 `map-main`，无 map 时自动创建默认 map）；`updateResearchSection` 支持改绑 mapId（校验存在）；截面弹窗新建默认当前 active map，可显式选择其它已存在 map；编辑可改绑。
- **隔离**：map 操作只改 `spatialMaps`（及 duplicate/delete 的绑定截面）；节点/关系/过程/资源/2D `layouts`/`hiddenNodeIds`/其它 map 逐字节不变（Node 测试与 smoke 校验）。

## 3. 视图与交互

### 3D / 空间选择器与管理
- **侧栏「空间管理（多 SpatialMap）」**（`#mapBlock`，位于 3D 侧栏 `#spatialPanel` 末尾；3D 模式可见，2D 隐藏）：当前空间下拉 `#mapSelect`、新建/重命名/复制当前/删除按钮、当前摘要（名称/id/已放置/未放置/截面数/坐标系统）、全部 map 列表（名称、已放置/未放置/截面数、id、active 标记；点击行切换）、说明文字。
- **3D 快捷切换栏**（`#sp3QuickMapBar`，画布左上方工具栏下方）：当前空间下拉 `#sp3QuickMap`（与侧栏同步）+「管理」按钮（滚动侧栏到管理区块）。3D 与 2D 切换时仅 3D 显示。
- **新建/重命名/复制弹窗**（`#mapModal`）：名称输入、模式说明、inline 校验错误；空名称不关闭不写；保存走 `commitOp`（单撤销项、标脏、需显式保存）；新建/复制成功后自动切换 active 到新 map（视图状态）；重命名保持 active。
- **删除**：确认弹窗列出将删除的绑定截面名称；确认后删除并切到剩余首 map；可撤销（撤销恢复 map + 截面 + 位置；active 保持现有有效 map）；只读禁止。
- **空空间**：active map 已放置节点为 0 时显示 `#sp3MapEmpty` 覆盖提示（说明未放置数、不自动初始化）；按钮「初始化当前空间布局」（调用既有 `initializeLayout` 仅针对当前 map，进入撤销栈/需保存）、「切换到其它空间」（优先有已放置节点的其它 map）。切换 map 绝不自动初始化。
- **切换行为**：`setActiveMap` 先 `prepareMapTransition`：取消进行中的 3D 编辑拖动（恢复拖动前文档/状态）、关闭布局预览并清 `state.view3d.preview`、关闭截面弹窗、关闭 map 弹窗、关闭 Workspace、清除 `sectionSelectedId`；再设置 active、回到 3D 视图、重建场景；相机恢复规则：目标 map 有合法 `camera`（target/radius/yaw/pitch 均有限数）则应用；否则 reset；若该 map 有已放置节点则 fit（空 map 保持 reset）。切换不写文档、不标脏。
- **首次进入 3D**：active map 有合法 camera 则应用；否则沿用既有行为（有已放置节点 fit / 否则 reset）；旧文档 camera 为空 → 行为与 Phase 3 一致。
- **3D 渲染范围**：节点/关系/结构边/截面平面/标签/交点/过程标记与连线/编辑句柄/拾取/聚焦/适应/拖拽/HUD/未放置列表/统计/邻域高亮（全局关系）全部只针对 active map 的 `nodePositions`；`get3dInfo()` 新增 `mapId`；场景签名含 `mapId`，切换即重建。
- **3D 编辑**：移动节点/锁定/数值应用/改为 auto/拖动事务都写入 active map；不会写到其它 map；只读禁用。
- **过程层**：过程仍是全局对象；3D 锚点按 active map 的已放置可见端口节点质心计算；无锚点提示随 active map 变化（Node 测试覆盖）。

### 截面 / Workspace / 布局
- **截面面板**：只列 active map 的截面；统计/交点/成员只按 active map 的坐标计算；无截面提示说明当前空间。
- **节点截面面板**：只显示 active map 截面与交点。
- **截面弹窗**：新增「所属空间（SpatialMap）」选择（默认 active；只读禁用；旧文档无 maps 时固定 map-main）；保存校验 mapId 存在；改绑后截面移到新空间（原空间列表/3D/Workspace 不再包含，新空间包含）。
- **Workspace**：只能打开 active map 的截面；`#wsSectionSelect` 只列 active map 截面；截面内成员/交点/关系端口目标截面均按该截面所属 map；打开后切换 active map 会安全关闭 Workspace 并回到新 map 的 3D；跨空间截面不参与交点/端口。
- **布局引擎**：初始化/全局预览/局部预览/应用/撤销/重做都带 `mapId`（默认 active map）；预览仅针对 active map 位置与 active map 截面计算 `sectionImpact`；应用只写该 map 的 `nodePositions`；预览弹窗显示空间 chip；预览期间切换 map 自动取消预览（不写数据）；无 mapId 的旧 API 调用保持操作首 map 兼容。
- **2D 导图**：节点/关系/过程/2D 布局/隐藏/过滤/路径/资源/搜索全局共享，不随 active map 切换改变；2D 模式不显示空间管理面板。
- **只读**：允许切换 active map 与浏览（下拉/列表/快捷栏可用、空空间提示可见）；新建/重命名/复制/删除/初始化/编辑/应用位置/截面编辑/布局应用/保存均禁用；只读会话不写服务器文件（smoke 校验文件哈希）。
- **保存/刷新**：保存后所有 map/位置/相机/截面/active?（active 不保存）持久化；刷新后 active 默认回到第一个 map，map 列表/各 map 位置与截面完整恢复。

## 4. 测试与回归

新增：
- `v4/tests/phase5e-multimap.test.js`（16 checks 通过）：默认/旧文档兼容；create/rename/duplicate/delete；最后 map 保护；重复 id/坏坐标/坏 section mapId 校验；CRUD 隔离（节点/关系/过程/2D 布局/其它 map 逐字节不变）；duplicate 深拷贝独立性；spatial-scene stats/unplaced/buildViewGraph map 作用域；processAnchor3D/processIssues map 作用域；section-geometry positionsOf/sectionsOf/membership/classify 按 map 且无跨 map 交点；sectionRelations 端口目标只列同 map 截面；Workspace 使用 section map 且未放置 pinned 判定按 map；initializeLayout(mapId) 只写目标 map 且 sectionImpact 仅目标 map 截面；previewGlobal/Local + validate + apply + undo/redo map 隔离；篡改/缺失 mapId 拒绝；旧无 mapId 预览兼容；截面改绑 mapId。
- `v4/tests/phase5e-smoke.js` 通过（无头 Edge + SwiftShader，临时 data/端口/profile + 合成数据）：2D 全局不变；3D 主空间（6 节点/4 关系/1 截面/1 过程锚点/3 过程连线）与相机恢复；快捷栏/侧栏下拉同步；切换第二空间（3 节点/3 关系/sec-2/相机恢复/2D 不变/不脏）；空空间提示不自动初始化；显式初始化只写 map-003（7 节点/2 过程锚点/4 连线）且主/二空间不变；保存→服务器文件 3 maps/位置正确→刷新 active 回到首 map 且 map-003 位置恢复；新建弹窗空名校验/新建 map-004/重命名；复制 map-main→map-005（坐标/相机/截面新 id 独立）；编辑副本节点坐标只改副本并可撤销；删除副本（删除其绑定截面、回退首 map、节点/关系/过程/其它截面不变）并撤销恢复；截面弹窗默认 active mapId、新建截面、改绑到 map-003；Workspace 仅列 active 截面、切换 map 自动关闭；布局预览仅 active map、切换 map 取消预览、应用只写目标 map、撤销只还原目标 map；截面弹窗在切换 map 时关闭；只读（切换可用、管理/初始化禁用、不写文件）；单 map 文档删除按钮禁用；0 console.error/异常/外网；真实数据哈希前后一致。
- 回归（全部通过）：
  - v4 全部 Node 测试 **21 个**（新增 phase5e-multimap）：`model`、`phase2-model/preview/server`、`phase3-layout/model/server/view`、`phase4-geometry/layout/model/server/view`、`phase5a-edit`、`phase5b-pdf-index`、`phase5c-onenote/path`、`phase5d-perf/process`、`phase5e-multimap`、`server`。
  - 旧浏览器 smoke **9 个**：`browser-smoke`、`phase2-smoke`、`phase3-smoke`、`phase4-smoke`、`context-menu-smoke`、`phase5a-smoke`、`phase5b-smoke`、`phase5c-smoke`、`phase5d-smoke`（均未改旧测试文件）。
  - 旧 v3 测试 **23 个**通过。

## 5. 真实数据保护与清理
- 全程仅 `%TEMP%\v4-phase5e-smoke-*` 临时 data + 随机端口 + 临时 Edge profile + 合成数据；未启停 48830/启动器，未读写真实 OneNote/PDF，未碰真实 `data/v4` 与旧 v3。
- 前后哈希一致：
  - `data/v4/knowledge.json`：SHA256 `13F3531493D98C81D52C378C52D2C545976AB84F0CE0AC37C48E02EE8EE0FA87`，3426 B。
  - `data/v4/backups/knowledge-20261226-140823-057.json`：SHA256 `402BC444F4ED8EABDE5CD62A7E901E7FB21D2121AD1853F2B3261FF2C06781C6`。
  - 旧 v3 `data/knowledge.json`：SHA256 `BBBCB14635FC97D49DC523EDE84ACADCEF7072CD179F29EF407694F16AA1DC35`，383851 B。
- 已清理 `%TEMP%\v4-*`（0 项）与测试进程（0 残留）；未杀用户常规 msedge。

## 6. 限制与未做
- active map 不持久化：刷新/重启默认回到 `spatialMaps[0]`（规格允许「按 localStorage 或首 map」；本实现选择首 map，避免 localStorage 引入隐式状态）。
- `camera` 仅读取用于切空间恢复，不在旋转/平移时自动回写 `map.camera`（保持 Phase 3「相机是视图状态、不写知识」语义；如需持久化相机可在后续版本显式保存）；旧文档 camera 为空时沿用 fit/reset。
- 2D 导图/布局/过程/资源/搜索全局共享，不按 map 分叉；过程 2D 卡片/派生边不随 map 改变（3D 锚点按 active map）。
- 跨 map 截面不计算交点、不互相投影/关联；关系端口目标截面只列同 map 截面；不支持跨 map 合并/链接/传送。
- Workspace 打开时切换 map 会关闭 Workspace 并回到新 map 3D（不自动在新 map 打开旧截面）。
- 空 map 初始化按现有布局引擎对全部未放置节点分配位置（只写当前 map）；不提供按节点子集初始化或每 map 独立布局引擎参数记忆。
- 3D 场景切换 map 时重建（使用既有 compact/性能模式）；未针对 1000 节点 × 多 map 做专项性能基准（Phase 5D 单 map 大图性能回归通过）。
- 删除 map 仅删除 map 与绑定截面，保留节点/关系/过程/资源（可能成为所有 map 均未放置）；不自动清理孤立节点/关系/过程。
- 未做 map 导入导出、重排/排序、颜色/图标、权限/共享、合并冲突 UI、快捷键切换 map；未在真实 GPU 机器复测（无头 SwiftShader 环境）。
