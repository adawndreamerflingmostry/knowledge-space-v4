# Knowledge Space v4 · Phase 4 说明（Research Section / Section Workspace / sectionImpact）

- 日期：2026-12-26
- 范围：Knowledge Space v4 · Phase 4（Research Section 几何截面 / 共同交点 / Section Workspace / 截面外关系端口 / 布局 `sectionImpact`）
- 原则：v4 独立，**不修改旧 v3 任何文件/数据/文档/zip/C#/exe**，不迁移旧数据；不连接/不写 OneNote；无 npm/外网/CDN（Three.js r128 继续使用本地 vendored）；不改用户运行中的 48830 服务或真实 `data/v4`。
- 主要文件：
  - 新增 `v4/web/section-geometry.js`、`v4/web/section-workspace.js`
  - 修改 `v4/web/model.js`、`v4/web/spatial-layout.js`、`v4/web/spatial3d.js`、`v4/web/app.js`、`v4/web/index.html`、`v4/web/styles.css`、`v4/server.js`
  - 新增测试 `v4/tests/phase4-geometry.test.js`、`phase4-model.test.js`、`phase4-layout.test.js`、`phase4-view.test.js`、`phase4-server.test.js`、`phase4-smoke.js`
  - 新增截图 `v4/screenshots/19..28`
  - 更新 `v4/README.md`；新增本文件 `docs/V4-PHASE4-NOTES.md`

## 1. 数据模型与规范

### 1.1 单一真源

- 顶层 `researchSections[]` 是 Research Section 的**唯一数据源**。
- `spatialMaps[].sections` 必须保持 `[]`；`validateKnowledge` 对非空 `spatialMaps[i].sections` 直接拒绝（防止双写/重复）。
- 旧 Phase 1–3 文档（无 `researchSections` 或空数组）继续有效；打开不写盘，保存时按原样保留（不会自动补 section）。

### 1.2 ResearchSection 字段

```jsonc
{
  "id": "section-001",
  "name": "XY 认识论截面",
  "mapId": "map-main",               // 必须引用已存在 spatialMap；默认 map-main
  "plane": {
    "origin": [0, 0, 0],
    "normal": [0, 0, 1],             // 单位向量
    "basisU": [1, 0, 0],             // 单位，且与 normal 正交
    "basisV": [0, 1, 0],             // 单位，且与 normal/basisU 正交；右手系 U × V = N
    "thickness": 0.2,                // > 0
    "extent": { "u": 6, "v": 4.4 }   // 可选；半宽/半高，仅显示范围，不参与成员判定
  },
  "membership": {
    "mode": "hybrid",                // 仅允许 hybrid（几何 + pinned）
    "pinnedNodeIds": ["n-004"]       // 人工关联；必须存在、唯一；不改 3D 坐标；可关联多个截面
  },
  "color": "#5b8cff",
  "visible": true,
  "showExternalPorts": true,
  "showGhostNodes": true,
  "createdAt": 0,
  "updatedAt": 0
}
```

### 1.3 校验规则（`validateKnowledge` + `V4SectionGeometry.validatePlane`）

- 向量：`origin/normal/basisU/basisV` 必须是有限 3 分量（数组或 `{x,y,z}`）；`toVec` 仅接受 number 或非空字符串数字，拒绝 `null`/空串/布尔（避免 `Number(null)===0` 静默通过）。
- 单位/正交/右手系容差：`UNIT_TOL = ORTHO_TOL = HANDED_TOL = 1e-4`：
  - `|len(N)-1| <= 1e-4`、`|len(U)-1| <= 1e-4`、`|len(V)-1| <= 1e-4`
  - `|U·N| <= 1e-4`、`|V·N| <= 1e-4`、`|U·V| <= 1e-4`
  - `dot(U × V, N) >= 1 - 1e-4`（右手系 `U × V = N`）
- `thickness > 0`；`extent` 若存在必须 `u > 0 && v > 0`。
- Section：`id` 非空唯一；`name` 非空；`mapId` 非空且存在于 `spatialMaps`；`membership.mode === 'hybrid'`；`pinnedNodeIds` 数组、元素非空、无重复、引用真实节点；`color` 为 `#rrggbb`；`visible` 布尔；`showExternalPorts/showGhostNodes` 若存在为布尔；`createdAt/updatedAt` 有限。
- 节点删除：`deleteNode` 同步清理所有 `researchSections[].membership.pinnedNodeIds` 中的该节点引用并更新 `updatedAt`；撤销快照可完整恢复；删除 section 不删节点/位置/关系。

### 1.4 模型纯函数（`v4/web/model.js`）

- 导出：`researchSectionsOf`、`findResearchSection`、`nextSectionId`、`addResearchSection`、`updateResearchSection`、`deleteResearchSection`、`setSectionPinned`、`pinNodeToSection`、`unpinNodeFromSection`、`setSectionVisible`、`SECTION_MEMBERSHIP_MODE`、`SECTION_DEFAULT_COLOR`。
- `addResearchSection`：自动 `ensureSpatialMap`；默认 `map-main`、XY 平面（`origin [0,0,0]`、`normal [0,0,1]`、`basisU [1,0,0]`、`basisV [0,1,0]`）、`thickness 0.1`、`mode hybrid`、`#5b8cff`、`visible/showExternalPorts/showGhostNodes = true`。
- `updateResearchSection`：支持 `plane` 部分合并、`membership`/`pinnedNodeIds`、`name/mapId/color/visible/show*`；**绝不修改** `nodePositions`、`layouts`、`nodes`、`relations`；不自动把 pinned 升级为几何成员；不移动节点。
- `deleteResearchSection`：仅移除该 section。
- 前端所有截面操作走 `commitOp` → 进入现有整文档撤销/重做快照；仍需显式保存。

## 2. 几何 / 成员 / 交点 / 关系端口规则（`v4/web/section-geometry.js`）

### 2.1 坐标与投影

- 右手系 `U × V = N`；`u = (P - O)·U`、`v = (P - O)·V`、`d = (P - O)·N`（有符号距离）。
- 平面内投影：`P_proj = P - d·N`；`sectionProjection` 返回 `{u, v, d, projected, point}`；`sectionToWorld(u,v)` / `planeToWorld` 逆变换。
- 平面相交：`planeIntersection(a, b)` 返回 `intersecting`（交线点/方向/夹角）/`parallel`/`coincident`；`distanceToIntersectionLine` 提供点到交线距离。
- 仅用于显示与计算；**不写回节点 3D 坐标，不改 2D 导图布局**。

### 2.2 成员分类（`sectionMembership` / `nodeSectionMembership` / `classifyNode`）

- 已放置（placed/locked，有有限 3D 坐标）且 `|d| <= thickness / 2`（含等号；浮点等号容差 `MEMBER_EPS = 1e-9`）→ **geometric**。
- `unplaced`（缺失或 `{status:'unplaced'}`）→ **永不几何**。
- `pinnedNodeIds` 包含 → **pinned**；pinned 不会因几何距离近而自动升级，也不会因修改平面被改写。
- **associated** = `pinned && !geometric`。
- `projected` = `pinned && placed`（有 3D 位置可投影）；`unplacedPinned` = `pinned && !placed`。
- `members` = 几何 ∪ pinned（含未放置 pinned）；`workspaceMembers` = 已放置几何 ∪ 已放置 pinned 投影（Workspace 只绘制这些）。
- `extent` 仅用于 3D 平面/Workspace 的显示边界与适应视图；**不影响成员判定**。
- 2D `hiddenNodeIds` / `section.visible` 不影响成员、交点、端口、sectionImpact 计算；`sectionMembership` 另给出 `hiddenMemberIds` 供显示过滤。

### 2.3 共同交点（`analyzeIntersections`）

- **几何交点 `geometric`**：同一节点是 **≥2 个截面**的几何成员（各按自己的 thickness 判定）。
- **关联交点 `associated`**：不是几何交点、属于 **≥2 个截面**，且至少 1 个截面为「pinned 且非几何」；覆盖：
  - pinned 到 ≥2 个截面；
  - 1 个截面几何成员 + 另 1 个截面 pinned 非几何。
- 同一节点可能同时是多个截面的成员；`classifyNode` 返回每截面 `{geometric,pinned,associated,projected,unplacedPinned,uv,distance}` 及汇总 `geometricSectionIds/pinnedSectionIds/associatedSectionIds/memberSectionIds/intersection`。

### 2.4 截面内关系 vs 截面外关系端口（`sectionRelations`）

以 **workspaceMembers（已放置成员）** 为截面成员集：

- 两端都在 workspace 成员集 → `internal`（截面内关系；含端点关联标记 `associated/associatedIds`；沿用 9 类关系样式）。
- 恰一端在 workspace 成员集 → `external` / `ports` / `portsByNode`：
  - `direction: 'out'` 表示内→外（`from` 在截面内）；`'in'` 表示外→内（`to` 在截面内）。
  - 含 `relationId/from/to/type/label/note/insideId/outsideId/targetId/targetTitle/targetType/targetPlaced/targetHidden/targetSections/insideAssociated`。
  - 每个内部节点聚合为 `{nodeId, insideId, count, outCount, inCount, items[]}`。
  - **绝不**把外部关系画成截面内连线。
- 两端都在外 → 忽略。
- 未放置 pinned 不进入 workspace 成员集，因此不产生/不接收端口；其与成员的关系不会被当作内部关系。

### 2.5 性能与限制

- `computeSectionImpact`：`MAX_IMPACT_SECTIONS = 500`、`MAX_IMPACT_NODES = 5000`，超限抛 `section-impact-limit`。
- 100 节点/3 截面实测约 51ms（测试断言 < 2500ms）。

## 3. Section 管理 UI 与 3D 呈现

### 3.1 3D 侧栏「研究截面（Research Sections）」

- 列表：颜色点、名称、`几何 N · 关联 M · 交点 K · 厚度 · id`、可见性勾选；操作「进入 Workspace」「聚焦」「编辑」「删除」；顶部「+ 新建截面」。
- 新建/编辑弹窗 `#sectionModal`：
  - 名称、颜色、平面预设（XY / XZ / YZ / 自定义）、thickness、`按法向自动生成右手正交基`、origin/normal/basisU/basisV、`extent.u/v`（可选，半宽/半高仅显示）、visible、showExternalPorts、showGhostNodes、pinned 成员搜索/勾选。
  - 前端校验错误在弹窗内 `#secFormErrors` 列出，不保存；数值输入拒绝 NaN/空值。
  - 修改平面/厚度后几何成员/交点即时重算；不移动任何节点 3D 坐标；不修改 2D 布局；pinned 保持不变；进撤销栈。
  - 删除需确认；只删 section，节点/位置/关系/2D 布局保留。
- 选中节点详情新增「所属研究截面」：显示每截面几何/关联/交点标记、投影 `u/v`、距离，可点击进入对应 Workspace。
- 只读：新建/编辑/删除/显隐/关联按钮禁用并被拒绝。

### 3.2 3D 场景（`spatial3d.js`）

- 截面平面：半透明彩色平面（opacity 0.13、`depthWrite:false`、`renderOrder:1`、按 `extent` 半宽高；缺省 `{u:6,v:4.4}`）+ 彩色边框 + 名称标签（`.section-label3d`，可点击触发 `onSectionClick` 聚焦/进入）。
- 几何成员：节点处平面色环；几何交点金色大环；pinned 投影：真实位置→投影脚虚线 + 紫色菱形标记（**真实节点仍在原 3D 位置**，不画成几何节点）；交点相机朝向 torus 环。
- 标签徽标：`关联`（pinned 非几何）、`几何交点`、`关联交点`。
- 视图开关「显示截面」（默认开，不写盘）；3D 面板显示截面计数；`pickPlane` 在点击时节点优先、平面次之；`focusSection(sectionId)` 聚焦。
- 3D 仍沿用 Phase 3 隐藏规则（默认隐藏 2D hidden，可视图级显示隐藏）；隐藏不影响成员/交点/端口计算。
- `get3dInfo()` 新增：`sectionPlaneCount, sectionMarkerCount, pinnedProjectionCount, sectionLabelCount, intersectionMarkerCount`。

## 4. Section Workspace 与截面外端口

### 4.1 视图模型（`v4/web/section-workspace.js`，纯 UMD）

- `buildWorkspace(doc, sectionId, opts)`，`opts`：`{hideHiddenMembers, includeStructure, includeRelations, relationTypes, neighborDepth, selectedId, showExternalPorts}`。
- 返回：`{ok, section, sectionId, membership, members, visibleMembers, visibleMemberIds, unplacedPinned, internalRelations, externalPorts, portsByNode, structureEdges, neighborhood, intersections, bounds, stats, hiddenIds, hideHiddenMembers, extent, visibilityRule}`；缺 section 返回 `{ok:false, error:'section-not-found: ...'}`。
- `stats`：`memberCount/geometricCount/associatedCount/pinnedCount/unplacedPinnedCount/hiddenMemberCount/visibleMemberCount/internalRelationCount/externalRelationCount/externalPortCount/portItemCount/intersectionCount/geometricIntersectionCount/associatedIntersectionCount/structureEdgeCount`。
- `computeFitView(bounds, width, height, padding)` + `worldToScreen/screenToWorld`：`x = offsetX + u*scale`、`y = offsetY - v*scale`（v 向上）。
- 可见性规则（`VISIBILITY_RULE`）：成员/交点/端口按全量节点计算；Workspace 默认显示全部成员，勾选「隐藏 2D 隐藏成员」仅过滤绘制；3D 仍沿用 Phase 3 隐藏规则。

### 4.2 UI 交互（`#workspaceWrap` + `app.js`）

- 入口：截面列表「进入 Workspace」；全屏 2D 投影工作区（不写 3D/2D 数据）；顶部「返回」回到进入前视图（3D/2D）。
- 工具栏：切换当前截面、`隐藏 2D 隐藏成员`、`结构/父子边`、邻域深度（1 跳 / 2 跳 / 全部）、搜索定位、定位、适应视图。
- 画布：平移（拖动）、缩放（滚轮）、适应视图；节点按投影 `u/v` 绘制：
  - 几何成员：普通节点样式（类型色/自定义色/重点）；
  - 关联成员：紫色虚线环/菱形 + 投影脚 + 「关联」徽标；
  - 几何交点：金色大环 + 「几何交点」徽标；关联交点：紫色环 + 「关联交点」徽标；
  - 隐藏成员：`hideHiddenMembers` 未勾选时以半透明/虚线样式显示，勾选后不绘制；成员/交点/端口统计不变。
- 截面内关系：按 9 类关系样式绘制（曲线/虚线/箭头/标签）；含关联端点的关系带关联标记。
- 截面外端口：在成员节点旁绘制聚合短刺 + 计数徽标（`out` 橙 / `in` 青）；点击打开右侧「截面外关系端口」面板：
  - 列出方向（向外/向内）、关系类型、标签、目标标题/ID、目标是否已放置/隐藏、目标所属截面（几何/关联/投影标记）；
  - 按钮「在 3D 中定位目标」：关闭 Workspace、切回 3D、选中目标并聚焦；目标未放置时提示先初始化/设置坐标；目标隐藏时打开视图级「显示隐藏」（不修改 `hiddenNodeIds`）。
  - 外部关系不画成截面内连线。
- 结构/父子边：可选开关，独立样式（`#7dd3fc` 虚线 + 小箭头），仅当两端都是 Workspace 成员时显示。
- 邻域同步：选中节点后按 `neighborDepth` + 是否含结构边计算邻域（复用 `V4SpatialScene.neighborhood`）；Workspace 与 3D 共享选中，非邻域节点/边变暗；切换 Workspace 不改数据。
- 侧栏「截面信息」：成员/几何/关联/未放置/隐藏计数、截面内关系数、截面外端口节点数/条数、交点（几何/关联）、厚度/extent 说明；「未放置的关联成员」列表；「可见性规则」说明；无成员空状态提示。
- 只读：Workspace 可浏览/平移缩放/选端口/定位 3D；不可编辑任何位置或截面。

## 5. 布局引擎 × 截面：`sectionImpact`（C 方案）

### 5.1 原则

- 布局算法/优化目标不变；**Section 不进入目标函数**；不移动平面；不自动把 pinned 升级为几何；不修改 `researchSections`、`spatialMaps[].sections`、2D 布局、节点/关系/结构。
- 只改 `spatialMaps[0].nodePositions`；布局前后几何成员/交点变化通过 `sectionImpact` 展示，必须用户确认才应用（初始化例外见 5.4）。

### 5.2 纯函数与结构

`computeSectionImpact(beforeDoc, afterDoc)`：

- 使用 `beforeDoc` 的 section 定义；按 before/after 坐标分别计算成员与交点。
- 只返回**有变化的 section**；无 sections 或无变化 → `[]`。
- 输出按 `sectionId` 排序、id 排序，确定性。
- 条目结构：

```jsonc
{
  "sectionId": "section-001",
  "mapId": "map-main",
  "name": "XY 认识论截面",
  "before": { "geometricIds": [], "associatedIds": [], "pinnedIds": [], "memberIds": [], "workspaceMemberIds": [] },
  "after":  { "geometricIds": [], "associatedIds": [], "pinnedIds": [], "memberIds": [], "workspaceMemberIds": [] },
  "addedGeometricIds": [],
  "removedGeometricIds": [],
  "addedAssociatedIds": [],
  "removedAssociatedIds": [],
  "addedMemberIds": [],
  "removedMemberIds": [],
  "pinnedUnchanged": true,
  "intersectionsBefore": [
    { "nodeId": "n1", "kind": "geometric", "sectionIds": ["section-001","section-002"], "geometricSectionIds": ["section-001","section-002"], "pinnedSectionIds": [] }
  ],
  "intersectionsAfter": [],
  "intersectionChanges": [
    { "nodeId": "n1", "change": "removed", "before": { "kind": "geometric", "sectionIds": ["section-001","section-002"], "geometricSectionIds": ["section-001","section-002"], "pinnedSectionIds": [] }, "after": null }
  ]
}
```

- `intersectionChanges[].change`：`added` / `removed` / `type-changed`（geometric ↔ associated）/ `sections-changed`（类型相同但所属截面集合变化）。
- `summarizeSectionImpact` 返回：`hasChanges, changedSectionIds, changedSectionCount, addedGeometricCount, removedGeometricCount, changedGeometricMemberCount, addedAssociatedCount, removedAssociatedCount, addedIntersectionCount, removedIntersectionCount, typeChangedIntersectionCount, sectionsChangedIntersectionCount, intersectionChangeCount, affectedNodeIds`。
- `validateSectionImpact` 做结构校验；`MAX_IMPACT_SECTIONS=500`、`MAX_IMPACT_NODES=5000`。

### 5.3 预览与防篡改

- `buildPreview`：计算 `sectionImpact` 并写入 preview；`transactionId` 纳入 `sectionImpact.length`。
- `validatePreview`：在原有篡改校验之外：
  1. `G.validateSectionImpact(preview.sectionImpact)` 结构校验；
  2. 用 `docWithSpatialMap(doc, preview.after.spatialMap)` 重算 `G.computeSectionImpact(doc, afterDoc)`；
  3. 与 `preview.sectionImpact` **JSON 严格相等**，否则报含 `sectionImpact` 的错误（防伪造/篡改）。
- `applyPreview`：任一校验失败整笔回滚返回原文档副本；成功只写 `nodePositions`，返回 `sectionImpact`；应用后成员/交点按新坐标自然重算；撤销恢复坐标后成员/交点自然恢复。
- 无 sections 或坐标变化不影响成员/交点时 `sectionImpact: []`，Phase 3 行为与旧测试保持兼容。

### 5.4 初始化直接应用（与局部/全局的差异）

- 沿用 Phase 3：`initializeLayout` 直接应用（不弹预览），避免破坏既有 Phase 3 smoke 的初始化流程。
- `initializeLayout` 仍计算并返回 `sectionImpact`（只放置未放置节点，可能新增几何成员/交点）；前端在初始化结果 toast 追加「截面影响：N 截面 / M 成员 / K 交点（可撤销）」提示（有变化时），并进入撤销栈。
- 局部/全局优化必须经过预览弹窗：显示 `sectionImpact` 警示/列表 → 用户确认 → 应用 → 可撤销；取消不改。

### 5.5 预览弹窗展示

- 无变化：显示「无截面成员/交点变化」+ Phase 4 说明（保留旧 smoke 文本检查）。
- 有变化：红色警示条「⚠ 将改变 N 个截面成员 / M 个交点（涉及 K 个截面）」；按 section 列出：
  - 新增/移除几何成员（带节点标题与 ID）；
  - 新增/移除关联成员；
  - 交点变化（新增/移除/类型变化/所属截面变化，显示 before → after）；
  - `pinned 不变` 说明；
  - 说明布局只改 3D 位置，不改 section 定义/pinned/2D/知识结构。
- 确认按钮追加「截面影响：X 成员 / Y 交点」；只读时确认禁用并提示。

## 6. 测试与截图

### 6.1 Node 测试（本机实测全部通过）

| 测试 | 结果 | 说明 |
|---|---|---|
| `v4/tests/model.test.js` | 通过 | Phase 1 回归 |
| `v4/tests/server.test.js` | 通过 | Phase 1 回归 |
| `v4/tests/phase2-model.test.js` | 通过 | Phase 2 回归 |
| `v4/tests/phase2-server.test.js` | 通过 | Phase 2 回归（符号链接子测试本机权限跳过） |
| `v4/tests/phase2-preview.test.js` | 通过 | Phase 2 回归 |
| `v4/tests/phase3-model.test.js` | 通过 | Phase 3 回归 |
| `v4/tests/phase3-layout.test.js` | 通过 | Phase 3 回归 |
| `v4/tests/phase3-view.test.js` | 通过 | Phase 3 回归 |
| `v4/tests/phase3-server.test.js` | 通过 | Phase 3 回归 |
| `v4/tests/phase4-geometry.test.js` | 通过 | 178 checks，性能 51ms |
| `v4/tests/phase4-model.test.js` | 通过 | 99 checks |
| `v4/tests/phase4-layout.test.js` | 通过 | 106 checks |
| `v4/tests/phase4-view.test.js` | 通过 | 112 checks |
| `v4/tests/phase4-server.test.js` | 通过 | 保存/校验/只读/静态资源 |
| 旧 v3 `OneNoteMindMap/tests/*.test.js` | 23/23 通过 | 未改旧测试/旧代码/旧数据 |

### 6.2 浏览器 smoke（无头 Edge + 临时 data + 随机端口 + 临时 profile）

- `v4/tests/browser-smoke.js`：通过，0 异常 / 0 console.error。
- `v4/tests/phase2-smoke.js`：通过，0 异常 / 0 console.error。
- `v4/tests/phase3-smoke.js`：通过，0 异常 / 0 console.error。
- `v4/tests/phase4-smoke.js`：通过，0 异常 / 0 console.error。
  - 覆盖：health features；初始 2D；新建截面 A（预设/校验错误/归一化右手基/pinned 搜索勾选）；新建真正相交的截面 B；移动截面不改节点坐标、成员/交点重算、撤销；节点面板关联 n3/n4/n5/n10（n4 投影、n5 关联交点、n10 未放置）；3D 平面/成员环/pinned 虚线投影/交点徽标；Workspace A 成员/内部关系/外部端口/端口信息/在 3D 中定位目标/邻域/结构边/搜索定位；切换 Workspace B 关联成员/关联交点；空截面空状态；删除空截面保留节点/位置/关系；全局布局预览 `sectionImpact`（警示、列表、确认按钮文案）、取消不变、`applyPreview` 防篡改拒绝伪造 impact、确认应用仅 `nodePositions` 变化且 sections/pinned 不变、成员/交点重算、撤销/重做；初始化返回/提示 impact 且 pinned 保留；保存 rev2 刷新持久化；`?readonly=1` 浏览/Workspace/布局预览可用，编辑/应用/保存禁用且拒绝。
  - 说明：save 等待上限设为 30s（本机冷启动时写文件偶发 >8s，避免误判失败）。
- 截图（`v4/screenshots/`）：
  - `19-3d-section-plane-a.png`
  - `20-3d-sections-pinned-intersections.png`
  - `21-section-modal-edit-pinned.png`
  - `22-workspace-a-members-ports.png`
  - `23-workspace-port-info.png`
  - `24-workspace-b-pinned-assoc.png`
  - `25-workspace-empty-state.png`
  - `26-layout-preview-section-impact.png`
  - `27-3d-after-layout-section-changes.png`
  - `28-readonly-preview-section-impact.png`

## 7. 真实数据隔离

- 所有测试/smoke 使用系统临时目录（`fs.mkdtempSync(os.tmpdir()/v4-phase4-...)`）+ 随机空闲端口 + 临时 Edge profile，不读写真实 `data/v4` 或旧 `data/knowledge.json`。
- 不修改旧 v3 `web/`、`tests/`、`tools/`、`src/`、旧 docs/README/说明书/zip、C#/exe。
- 不连接/不写 OneNote；不启动/停止用户 48830 服务；无 npm 安装/外网/CDN。
- 交付时核对结果见回执 `OneNoteMindMap-WorkBuddy-receipt-v4-phase4.md`。

## 8. 设计决策 / 偏差

1. **`extent` 语义**：按“半宽/半高”处理（3D 平面与 Workspace 显示范围），不参与成员判定；UI 与 README 明确标注。
2. **Workspace 成员集**：只包含已放置成员（几何 ∪ 已放置 pinned 投影）；未放置 pinned 单列、不投影、不参与内部关系/端口；与 `members`（含未放置 pinned，用于列表/impact 统计）区分。
3. **关联交点定义**：非几何交点、属于 ≥2 截面且至少 1 个截面为 pinned 非几何（pinned≥2 或 1 几何+1 pinned）；不把所有多成员都叫几何交点。
4. **关系/端口**：截面内关系按 workspace 成员集判定；外部端口恰一端在成员集；两端在外忽略；外部关系绝不画成内部连线。
5. **可见性**：成员/交点/端口/impact 全量计算；2D hidden 与 `section.visible` 只影响绘制；Workspace 提供可选“隐藏 2D 隐藏成员”仅过滤绘制。
6. **初始化布局**：沿用 Phase 3 直接应用（不弹预览）但返回并提示 `sectionImpact`；局部/全局必须预览+确认+撤销。此偏差已在 README 与回执说明。
7. **`sectionImpact` 仅返回变化 section**：无变化/无 sections 返回 `[]`；预览/应用校验与重算结果严格相等防篡改。
8. **限额**：`MAX_IMPACT_SECTIONS=500`、`MAX_IMPACT_NODES=5000`；100 节点/3 截面性能测试 51ms。
9. **`spatialMaps[].sections` 保持 `[]`**：单一真源为顶层 `researchSections`，校验拒绝非空，防双写。
10. **容差**：单位/正交/右手系 `1e-4`；成员边界含等号（`1e-9` 容差）；平面平行/重合 `1e-7/1e-6`。

## 9. 限制 / 未做（本阶段非目标）

- 不做真正高维坐标/多维投影；不做其它 spatial maps 的截面切换 UI（当前只使用 `spatialMaps[0]`）。
- 不做 PDF 内嵌/索引/缩略图、OneNote 连接器/打开、内部空间完整 UI、多标签协同、自动保存、性能大改、C#/exe/托盘。
- 不把 Section 放进布局优化目标（无 Section-aware 布局）；不做截面内 2D 手动布局（投影公式固定）。
- 截面平面通过数值/预设编辑，无 3D 拖拽平面；pinned 只投影/虚线，不改真实 3D 坐标；不自动把 pinned 升级为几何。
- 3D 标签避让为贪心近似，密集场景部分标签隐藏（可开关/旋转/缩放）；无头 smoke 使用软件 WebGL，真实 GPU 视觉可能略有差异。
