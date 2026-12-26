# Knowledge Space v4 · Phase 5A · 3D 直接编辑与编辑便利性 — 实现说明

- 日期：2026-12-26
- 范围：仅 v4 前端（`v4/web/`、`v4/tests/`、`v4/screenshots/`、`v4/README.md`）与文档；未改旧 v3 任何文件/数据/测试/文档/zip/C#/exe；未改服务端 API/数据协议；无 npm/外网/CDN（Three.js r128 继续本地 vendored）。
- 数据写入范围：
  - 节点拖动：仅 `spatialMaps[0].nodePositions[nodeId]`（`mode=manual, status=placed, locked=false`）。
  - 截面移动/旋转：仅 `researchSections[].plane`（移动只改 `origin`；旋转改 `normal/basisU/basisV` 并保持单位/正交/右手系，`origin/thickness/extent` 不变）。
  - 不修改：节点内容/类型/父子/顺序/元数据、关系、资源、`layouts`（2D）、`hiddenNodeIds`、`spatialMaps[0].sections`（恒为 `[]`）、截面 `membership.pinnedNodeIds`/颜色/显隐/端口设置、其它节点位置。
  - 不自动保存：拖动/旋转只在内存与撤销栈生效；显式保存/Ctrl+S 才 `POST /api/knowledge`。取消/异常/无效操作不写。

## 1. 新增/修改文件

| 文件 | 变更 |
|---|---|
| `v4/web/spatial-edit.js`（新增） | 纯 UMD 辅助模块（无 Three/DOM）：向量、吸附、约束平面、射线-平面、轴约束、平面/轴拖动、截面移动/旋转（Rodrigues + 正交化 + 右手系）、旋转环角度、手柄描述、只读/锁定/未放置守卫、拖动事务（preview/commit/cancel/fail）。 |
| `v4/web/spatial3d.js` | 编辑工具分支、截面选中高亮、中心/法向箭头/三旋转环手柄（渲染+拾取）、节点球体/标签拖动、截面手柄/平面本体拖动、rAF 节流、实时 `refreshSectionsFromDoc`、光标/悬停/HUD 回调、`setEditState`/`cancelDrag`/`getEditInfo`/`getNodeScreenPosition`/`getSectionOriginScreen`/`projectWorld`。 |
| `v4/web/app.js` | `state.spatialEdit`；`renderEditUi`（工具栏/HUD/只读/降级）；快捷键（V/M/S/E/F/Esc/方向键）；拖动事务与单条历史；实时侧栏/截面列表同步；快捷锁定/聚焦/nudge；`?readonly=1` 与 WebGL 降级；`window.__v4` 新增 `SE/setEditTool/setEditConstraint/setEditSnap/setEditAngleSnap/getEditInfo/get3dController/getNodeScreenPosition/getSectionOriginScreen/projectWorld/focusSelected3d/toggleSelectedLock/nudgeSelectedNode`。 |
| `v4/web/index.html` | 标题/品牌/说明更新为 `Phase 3+4+5A`（保留旧 smoke 兼容子串）；3D 视图内新增 `#editToolbar`、`#editHud`；加载 `/spatial-edit.js`；说明弹窗新增 Phase 5A 段落（旧段落保留）。 |
| `v4/web/styles.css` | 工具栏/HUD/选中截面标签样式；`#labels3d.edit-move-node .section-label3d{pointer-events:none}` 与 `#labels3d.edit-section` 仅选中标签可拦截（避免截面标签遮挡节点拖动/手柄）。 |
| `v4/tests/phase5a-edit.test.js`（新增） | 197 checks，纯 Node 单测 + 与 model/section-geometry 集成。 |
| `v4/tests/phase5a-smoke.js`（新增） | 无头 Edge 真实 CDP 指针拖动 smoke；临时 data + 随机端口 + 临时 profile；0 console error。 |
| `v4/screenshots/29..38-*.png`（新增 10 张） | 见 §5。 |
| `v4/README.md` | 追加 §11 Phase 5A；顶部描述/版本/限制同步。 |
| `docs/V4-PHASE5A-NOTES.md`（新增） | 本文件。 |

未修改：`v4/web/model.js`、`section-geometry.js`、`spatial-layout.js`、`section-workspace.js`、`spatial-scene.js`、`server.js`；旧 Phase 1–4 测试/smoke 文件；旧 v3 全部。

## 2. 交互设计

### 2.1 工具与 HUD

- 工具：`browse`（V，默认，不改数据）、`move-node`（M）、`move-section`（S）、`rotate-section`（E）。
- 约束平面：`xy`（默认，保 Z）、`view`（相机朝向平面）、`xz`（保 Y）、`yz`（保 X）、`normal`（仅移动截面，沿法向）。节点工具下 `normal` 自动回退 `xy`；节点拖动按住 `Shift` 强制 Z 轴；截面移动按住 `Shift` 沿法向。
- 吸附：`0/0.25/0.5/1`（默认 0.25）。平面约束对约束后的目标坐标吸附（XY 保持 Z 精确不变；视图平面吸附 XYZ）；轴约束：节点 Z 吸附绝对坐标，截面法向吸附偏移量。
- 角度吸附：`0/15/45` 度（默认 15）。
- HUD：`工具/约束/吸附/角度吸附`、选中节点（坐标/mode/锁定）或选中截面（origin/法向/厚度）、工具提示、拖动实时值（`#editHudLive`）、悬停提示（`#editHudHover`，锁定节点显示「已锁定，先解锁（不可拖动）」）。
- 光标：节点/手柄可拖 `grab`，拖动中 `grabbing`，锁定节点 `not-allowed`，可点平面 `pointer`，空白 `grab`。

### 2.2 节点拖动

- 起点：`move-node` 工具下在节点球体或节点标签按下左键；`S3E.canDragNode` 守卫（只读/未放置/锁定/工具）。锁定节点不开始拖动，toast + `not-allowed`。
- 拖动：pointerdown 计算约束平面与抓取命中点；pointermove 经 rAF 节流，`updatePlaneDrag` / `updateAxisDrag` 计算吸附后的目标位置；3D 节点组即时移动（`applyNodePreview`），回调 app 预览事务：`state.doc = tx.preview(...)`、`state.dirty = true`、`refreshSectionsFromDoc`（截面平面/成员环/pinned 投影/交点标记按新位置重算）、侧栏 `sp3X/Y/Z` 与 HUD 实时更新、`renderSectionPanel()` 更新计数。不重建全部节点/边，不入历史。
- 结束：pointerup 时先同步刷新最后一帧；位移 `< 3px` 视为点击（取消事务、不写历史、选择节点）；否则 `tx.commit()`：有变化才 `history.push(beforeDoc)`、清空 `future`、`state.doc = res.doc`、`afterChange()` 重建场景，toast 提示坐标/`mode=manual`/1 个撤销条目。
- 取消：`Esc`（全局 keydown 优先捕获）、`pointercancel`、窗口失焦 → `tx.cancel()`：恢复 `state.doc = beforeDoc` 与拖动前 `dirty`，不写历史，toast「已取消拖动」。点击无预览时静默取消不重绘。
- 事务从不可变 `beforeDoc` 计算每次预览（不累积误差）；`compute` 失败/抛异常不写，提交时若与 `beforeDoc` 相同则 `changed=false` 不产生历史。

### 2.3 截面选择、移动、旋转

- 选择：3D 平面/标签点击或侧栏列表行点击（选中平面透明度/边框加亮、标签 `.is-selected`）；`edit-section` 时仅选中截面标签可接收指针，其余标签 pointer-events none。
- 手柄（选中截面 + 对应工具 + 非只读）：
  - 移动：`section-move-center` 金色球（r=0.17，在 origin）；`section-move-normal` 金色箭头（长 1.8 + 锥 + 尖端拾取球 r=0.18）。
  - 旋转：三个圆环（半径 1.5，管径 0.055 + 不可见拾取环 0.16）：金色 `section-rotate-normal`（绕法向，环在 U-V 平面）、蓝色 `section-rotate-u`（绕 U，环在 V-N 平面）、粉色 `section-rotate-v`（绕 V，环在 N-U 平面）。每个手柄的拾取点位于环中心线上（`sectionHandles` 返回）。
- 移动：
  - 拖中心手柄/平面本体：`beginPlaneDrag(origin, constraint, cameraDir, ray)` → `updatePlaneDrag` 得新 origin（吸附）；`moveSectionOrigin` 复制平面仅替换 origin，校验平面合法性；`M.updateResearchSection` 事务预览/提交。
  - 拖法向箭头或按住 Shift：`beginAxisDrag/updateAxisDrag(snapMode:'offset')` 沿 `normal` 偏移并吸附；origin 沿法向移动。
  - 不移动节点；pinned 列表与身份不变；`refreshSectionsFromDoc` 实时重算成员/交点/标记；HUD 显示 origin/沿法向偏移/厚度。
- 旋转：
  - pointerdown：由手柄 `axisName` 取旋转轴（`normal`/`basisU`/`basisV`），以 origin 与轴构成旋转平面，`ringAngleFromRay` 求起始角。
  - pointermove：`ringAngleFromRay` 求当前角 → `normalizeAngle(cur-start)` → `snapAngleRad(delta, angleSnap)` → `rotateSectionPlane(startPlane, axisName, snapped)`：对 `normal/basisU/basisV` 做 Rodrigues 旋转，再 `orthonormalizeBasis`：`N=normalize(rotN)`、`U=normalize(rotU - N(rotU·N))`、`V=N×U`（保证 `U×V=N`）；保留 `origin/thickness/extent`；退化/非法（零向量、非法角度、模型或 `SG.validatePlane` 拒绝）被忽略并保持上一有效平面（toast 节流提示）。
  - 提交：一次拖动一个历史条目；`Esc` 恢复原平面且不入历史；不移动节点、不改 pinned；HUD 实时显示角度（绕哪个轴）与法向。
- 移动/旋转共用 `M.updateResearchSection` 校验，确保 `researchSections` 为唯一真源、`spatialMaps[0].sections=[]`。

### 2.4 快捷键

- 仅 `state.viewMode === '3d'`、焦点不在 `INPUT/TEXTAREA/SELECT`、无 Ctrl/Meta/Alt、且无弹窗/Workspace/右键菜单时生效。
- `V/M/S/E` 切换工具；`F` 聚焦选中节点（优先）或截面；`Esc` 拖动中取消拖动；未拖动时退出工具到浏览；浏览时取消节点/截面选中；有弹窗时仅关闭弹窗。
- 移动节点工具下方向键 nudge：`←/→/↑/↓` 按吸附步长（0 时用 0.25）移动 X/Y；`Shift+↑/↓` 或 `PageUp/PageDown` 移动 Z；每次 nudge 一个撤销条目；锁定节点拒绝并提示。
- 拖动进行中忽略其它快捷键（Esc 除外）；`Ctrl+Z/Ctrl+Y` 沿用 app 原有撤销/重做。

### 2.5 只读 / WebGL 降级 / 锁定

- 只读（`?readonly=1` 或 `--readonly`）：工具栏仍显示但除「浏览」外按钮禁用，约束/吸附/角度/锁定/聚焦禁用；`setEditTool` 拒绝非浏览并 toast；键盘 `M/S/E` 被拒；拖动路径在 spatial3d 与 app 双重守卫；`state.dirty` 保持 false、保存禁用；浏览拖动相机仍可用。
- WebGL/Three 不可用（`?nowebgl=1` 或无 WebGL）：`renderEditUi` 隐藏工具栏/HUD，`#webglFallback` 显示原因；2D 正常；`setEditTool` 提示 3D 编辑不可用。
- 锁定：节点锁定后 `canDragNode` 拒绝，`not-allowed` 光标与 HUD/ toast 提示；3D 工具栏 `#btnEditLock` 与侧栏锁定按钮共用 `toggleSelectedLock()`（走 `commitOp` → `setSpatialLocked`，进撤销）；解锁保留 `mode` 并恢复 `status=placed`。
- 自动布局仍不移动 locked/manual；节点拖动只改手动坐标；布局 `includeManual:false` 保护 manual，`locked` 始终保护；`sectionImpact` 预览/应用兼容。

## 3. `spatial-edit.js` API 摘要

- 常量：`TOOLS`, `TOOL_LABELS`, `TOOL_SHORTCUTS`, `CONSTRAINTS`, `CONSTRAINT_LABELS`, `SNAP_STEPS`, `ANGLE_SNAPS`。
- 向量：`vec.{add,sub,scale,dot,cross,len,normalize,dist,isFiniteVec}`。
- 吸附：`snapValue`, `snapVec`, `snapAngleRad`, `snapAngleDeg`, `normalizeAngle`。
- 几何：`constraintPlane`, `rayPlaneIntersect`, `axisParam`, `snapConstrainedPoint`, `beginPlaneDrag`, `updatePlaneDrag`, `beginAxisDrag`, `updateAxisDrag`。
- 截面：`moveSectionOrigin`, `translateSectionPlane`, `rotateVector`, `orthonormalizeBasis`, `rotateSectionPlane`, `ringAngleFromRay`, `sectionHandles`。
- 守卫/事务：`canEdit`, `canDragNode`, `canDragSection`, `createDragTransaction`（`preview/commit/cancel/fail/state`）。

## 4. 测试与结果

- `node v4/tests/phase5a-edit.test.js`：通过（197 checks）。
- `node v4/tests/phase5a-smoke.js`：通过，0 异常 / 0 console.error。使用真实 CDP `Input.dispatchMouseEvent`（mousePressed/mouseMoved/mouseReleased）拖动节点球体、截面中心手柄、法向箭头与旋转环，非仅调用 JS。
  - 覆盖要点：2D 工具栏隐藏 → 3D 显示；`M` 快捷键；真实拖动节点 n1（实时 HUD/侧栏/3D、吸附 0.25、XY 保 Z、一次拖动一个历史、2D/节点/关系/资源/截面逐字节不变、成员/交点重算、pinned 不变、Ctrl+Z/Ctrl+Y）；Shift+Z；视图平面；吸附关；Esc 取消（恢复原值/dirty、无历史）；快捷锁定→`not-allowed`→拖动拒绝→toast→解锁；方向键 nudge（含 Shift+Z）；输入框/弹窗快捷键守卫；3D 截面标签点击选中 + 侧栏列表选中；真实拖动中心手柄（实时 HUD/侧栏、朝向不变、节点逐字节不变、pinned 不变、撤销/重做）；截面编辑弹窗数值同步；真实拖动法向箭头（+1.0、成员/交点变化、节点逐字节不变、pinned 不变）；截面拖动 Esc 取消；旋转环显示；真实拖动 roll 90°；真实拖动 tilt-U 45°（单位/正交/右手系、`validatePlane`、节点逐字节不变、pinned 不变）；角度吸附 45°（拖 50°→45°）；Esc 退出工具/取消选中；F 聚焦；无自动保存（拖动后服务端 revision 不变）→显式保存（revision 2→3）→刷新恢复；Workspace/布局预览（sectionImpact）兼容；`?readonly=1` 工具禁用/拖动不改数据/相机仍旋转/保存禁用；`?nowebgl=1` 工具栏/HUD 隐藏与降级提示/2D 正常；临时目录/进程清理。
- 回归：`browser-smoke.js`、`phase2-smoke.js`、`phase3-smoke.js`、`phase4-smoke.js` 全部通过（0 error）；Phase 1–4 全部 Node 测试通过（model/server/phase2/3/4）；旧 v3 23 个测试未改动（仍通过）。
- 真实数据隔离：`data/knowledge.json` 保持基线 `383851 B` / `2026-12-26 11:15:09` / SHA256 `BBBCB14635FC97D49DC523EDE84ACADCEF7072CD179F29EF407694F16AA1DC35`；`data/backups-v4` 不存在；全部 v4 测试/smoke 使用 `%TEMP%\v4-*` 临时 data + 随机端口 + 临时 Edge profile，结束后删除（验证 `%TEMP%\v4-*` 残留 0、msedge 残留 0）。注意：`data/v4/` 在本次会话期间出现（mtime 2026-12-26 14:08:23，内容为 `新根节点`/`新节点`，revision 2），并非测试写入（测试种子为 `命题甲` 等且均使用临时目录）；本任务未读写该目录，保持原样。

## 5. 截图（新增 29..38）

- `29-3d-edit-toolbar.png`：3D 视图工具栏/HUD 初始状态（浏览）。
- `30-node-drag-hud.png`：真实拖动节点中：HUD 实时 x/y/z/Δ/约束、侧栏坐标同步、`grabbing` 光标。
- `31-node-locked-blocked.png`：锁定节点悬停 `not-allowed` + 已锁定提示 + 拖动被拒。
- `32-node-shift-z-constraint.png`：Shift 沿 Z 轴拖动实时 HUD。
- `33-section-move-drag.png`：移动截面中心手柄拖动中：实时 origin/沿法向/厚度与成员计数。
- `34-section-moved-geometry.png`：移动提交后截面位置与成员/交点更新。
- `35-section-rotate-handles.png`：旋转截面三环手柄（金/蓝/粉）。
- `36-section-rotate-drag.png`：旋转拖动中：HUD 角度/法向与环手柄。
- `37-readonly-edit-toolbar.png`：只读模式工具栏（仅浏览可用、其它禁用、HUD 提示）。
- `38-webgl-fallback-edit-hidden.png`：WebGL 降级：工具栏/HUD 隐藏、显示降级原因。

## 6. 未做项 / 风险 / 后续

- 未做：多选/框选一起拖动、独立 X/Y/Z 轴箭头手柄（节点以约束平面 + Shift Z 覆盖）、3D 右键快捷 pinned 菜单（pinned 关联继续在侧栏节点面板/截面弹窗操作）、拖动中边/关系线逐帧重建（提交时重建）、旋转多圈累计（单次 ±180° 增量）、3D 拖动性能大改/WebWorker/LOD、相机/工具/吸附持久化、多 `spatialMaps` 切换。
- 风险/说明：截面标签重叠（多个截面同 origin）时浏览模式点击标签可能选中上层截面；编辑模式仅选中截面标签可拦截，可用侧栏列表精确选择。平面内 XY 移动不改变平面方程，因此成员/交点数学上不变（沿法向移动/旋转才改变）。无头 smoke 使用软件 WebGL（SwiftShader），真实 GPU 视觉略有差异。拖动中 `state.doc` 为预览文档（未入历史），取消恢复 `beforeDoc` 与拖动前 `dirty`；异常/失焦走取消路径不写。只读模式 `setEditTool` 与 spatial3d 双重守卫。
- 旧 Phase 1–4 测试文件未改动；Phase 3/4 smoke 对标题/品牌使用子串断言，本 Phase 使用 `Phase 3+4+5A` 兼容通过。

---

## 补充修复：浏览器原生右键菜单（2026-12-26）

- 问题：在 2D 画布空白、侧栏、3D 侧栏/面板上右键，会弹出 Chromium 浏览器自带的右键菜单。
- 原因：此前只在 2D 节点卡片和 3D canvas 上 `preventDefault()`，没有页面级统一拦截。
- 修复（`v4/web/app.js`）：在 `document` 的 `contextmenu` 上统一 `preventDefault()`；2D 节点卡片仍打开应用自定义菜单；`input` / `textarea` / `contenteditable` 保留浏览器原生编辑菜单（复制/粘贴/输入法撤销），这是有意保留的。
- 验证：`v4/tests/context-menu-smoke.js`（无头 Edge + 临时 data/随机端口）通过：2D 空白、2D 节点、输入框、3D canvas、3D 侧栏、textarea 六种目标；`browser-smoke.js` 与 `phase5a-smoke.js` 回归通过；旧 v3 23 测试通过；真实 `data/v4` 哈希不变。
- 说明：真实 v4 窗口需刷新（Ctrl+R 或关闭重开）才会加载新脚本；刷新前未保存的修改会丢失，请先保存（Ctrl+S）。
