# Knowledge Space v4 · Phase 7 触屏操控说明（Touch Notes）

本阶段在 v4（Phase 5E + Phase 6 交互补丁）上恢复触屏操控，不改变既有鼠标操作与数据规则。

## 1. 手势与行为

### 2D 导图（`#canvasWrap`）

| 手势 | 行为 |
| --- | --- |
| 单指拖空白 | 平移画布（`state.view.panX/panY`，仅视图状态，不标脏、不写 doc） |
| 单指拖节点 | 沿用原拖动逻辑：多选整组移动；单选可拖到另一节点改父级；一次拖动一个撤销项，按 `commitOp` 规则需显式保存 |
| 单指拖过程卡片 | 沿用原过程拖动：写 `layouts[0].processes`，一次撤销项，需显式保存 |
| 双指捏合 | 以两指中点缩放（`0.35–2.5`）并同时平移：`pan = newMid - (startMid - startPan) * ratio`，中点世界坐标近似保持；不标脏、不写 doc |
| 双指开始 | 立即取消当前节点/过程拖动、pan、marquee，并恢复卡片视觉（不提交、不写 doc）；后续手指不再启动拖动/pan/marquee |
| 抬起一指 | 剩余手指可继续平移（无跳变），全部抬起后清理状态并短时抑制 click |
| 单指轻点节点 | 选中节点（原生 tap click，仍支持既有选择逻辑） |
| 单指轻点空白 | 清除选择 |
| 长按节点约 600ms | 不移动则打开右键菜单 `openContextMenu(id, x, y)`；移动超过 10px、抬起或取消则不打开；长按后抑制该次 tap/拖拽及释放时误触菜单项 |
| 按钮/输入框/select/textarea/菜单/选择条 | 不进入画布触屏跟踪，照常可点击；`canvasWrap` 内按钮（如选择条）不被拦截 |

### 3D 空间（`#spatialWrap` / `#scene3d`）

| 手势 | 行为 |
| --- | --- |
| 浏览模式单指拖动 | 沿用原左键 orbit：改变 `cameraState.yaw/pitch`，按需 `updateCamera()`；阈值内轻点仍可选中节点标签/过程/截面 |
| 双指捏合 | 缩放 `cameraState.radius`（`2.5–90`，`radius = startRadius * startDist / dist`），并随两指中点移动平移 `cameraState.target`；不旋转、不写 `nodePositions`/`researchSections`、不标脏、不改 `activeMapId` |
| 双指开始 | 立即取消浏览 `drag` 与编辑 `editDrag`（`cancelDrag()` 走取消路径，不提交）；后续手指不误触选择 |
| 抬起一指 | 不跳变；剩余手指不继续旋转（避免跳变），全部抬起后清理并抑制 tap |
| 轻点节点标签 | 仍触发 `onSelect(id)` 选择 |
| 编辑工具 | 单指仍可走现有编辑拖动；双指捏合取消编辑拖动（不写 doc）；编辑工具触屏不误提交 |
| WebGL 降级 | `?nowebgl=1` 时控制器不初始化 WebGL 指针绑定，3D 触屏不报错；2D 触屏正常 |

### 只读模式

- 2D/3D 触屏仅允许视图导航（平移、捏合缩放、旋转）与选择；拖节点/过程/3D 编辑不写入、不产生撤销项。
- 所有视图操作（2D pan/zoom、3D camera）不标脏、不写 `knowledge.json`；显式保存（`Ctrl+S`）规则不变。

## 2. CSS

- `#canvasWrap` 及 `#canvasInner`/`#nodesLayer`/`#processLayer`/`#edges`/节点与过程卡片：`touch-action:none; -webkit-touch-callout:none; user-select:none`。
- `#spatialWrap`、`#scene3d`、`#labels3d`、3D 节点/截面/过程标签：`touch-action:none; -webkit-touch-callout:none`。
- 侧栏、模态、菜单、输入控件不设置 `touch-action:none`，保持正常滚动/输入。
- 既有 `#canvasWrap.relation-picking` 等 cursor 规则、`#wsCanvas { touch-action:none }` 保持不变。

## 3. 实现结构

- `v4/web/app.js`：
  - `state.touch`：`points(Map)`、`pinch`、`singlePan`、`longTimer`、`longFired`、`suppressDrag`、`pinchSession`、`suppressTimer`、`menuGuardUntil`、`longReleaseGuardUntil`。
  - `#canvasWrap` 捕获阶段 `pointerdown` + `window` 捕获阶段 `pointermove/up/cancel` 跟踪真实 `pointerType==='touch'`；排除 `button,input,select,textarea,a,#contextMenu,#selectionBar,#emptyState,#canvasHint,[contenteditable]`。
  - `startTouchPinch/rebaseTouchPinch/onTouchDownCapture/onTouchMoveCapture/onTouchEndCapture/resetTouchState`；`cancelTouchDragState()` 恢复卡片 `left/top`/class 并取消 pan/marquee。
  - 既有 `onNodePointerDown/onProcessPointerDown/onCanvasPointerDown/onWindowPointerMove/onWindowPointerUp` 增加触屏 pinch/suppress 分支；触摸 `pointerdown` 不 `preventDefault()` 以保留原生 tap click；pan/拖动结束/捏合/长按按需 `suppressClicksFor(ms)`。
  - 触摸长按由 600ms 定时器驱动（不依赖浏览器原生 contextmenu）；`contextmenu` 在触摸点存在时只阻止默认，不重复打开菜单；`menuGuardUntil`/`longReleaseGuardUntil` 防止释放时误触菜单项或关闭菜单。
  - `load()` 与 `switchView()` 调用 `resetTouchState()`/`cancelTouchDragState()`；`__v4.getTouchInfo()` 暴露只读调试信息（不用于写入）。
- `v4/web/spatial3d.js`：
  - `touchPoints3d(Map)`、`touchPinch3d`、`touchSession3d`、`touchSuppressTapUntil`；`bindPointer()` 中注册 window 捕获阶段 `pointerdown/move/up/cancel`。
  - `startTouchPinch3d/rebaseTouchPinch3d/updateTouchPinch3d/on3dTouchDown/on3dTouchMove/on3dTouchEnd`；`cancelTouch3dInteractions()` 清 `drag` 并调用 `cancelDrag()` 取消 `editDrag`。
  - 既有 canvas `pointerdown/pointermove/endDrag` 增加触屏 pinch/session 拦截与 tap 抑制；`endDrag` 的触屏 tap 使用 `pickNode → pickProcess → pickPlane → onSelect(null)` 原路径。
  - `setActive(false)` 调用 `resetTouch3d()`；不重建场景、不每帧写 DOM，pinch 仅调用 `updateCamera()` 触发按需 render。
- `v4/web/styles.css`：追加触屏 `touch-action`/`-webkit-touch-callout`/`user-select` 规则。
- `v4/web/index.html`：帮助弹窗新增「触屏操控（Phase 7）」说明。

## 4. 测试

新增 `v4/tests/phase7-touch-smoke.js`：

- 仅使用 Node 内置模块 + 本地 Edge CDP；临时 `%TEMP%\v4-phase7-touch-*` 数据目录、随机端口、临时 Edge profile、合成数据；不读写真实 `data/v4`、旧 v3，不连接 48830/启动器/OneNote/真实 PDF。
- 通过 `--touch-events=enabled` + `Emulation.setTouchEmulationEnabled` + CDP `Input.dispatchTouchEvent` 发送真实触摸，并断言页面收到 `pointerType==='touch'` 的 PointerEvent（`window.__touchLog`）；不通过 JS 直接改 `state.view`/camera 冒充验收。
- 覆盖：CSS touch-action（含侧栏/模态非 none）；2D 单指 pan；tap 选中/空白清除；双指 pinch+pan 中点世界坐标保持；pinch 不 dirty/不写 doc/无撤销；抬起一指无跳变且剩余单指可 pan；pinch 取消节点拖动并恢复卡片（doc 不变/无撤销）；pinch 后 tap 仍可选；长按节点菜单打开/菜单项存在/触摸点选菜单项/移动取消/`touchCancel` 取消/无残留；画布内选择条按钮触摸点击；2D 单指拖节点提交+撤销；2D 单指拖过程提交+撤销；触摸顶栏按钮切 3D；3D 单指 rotate（yaw/pitch 变化、doc 不写、不 dirty）；3D 标签 tap 选择；3D 双指 pinch（radius 2.5–90、target 平移、不旋转、不写 positions/sections/doc、不改 active map、不 dirty）；3D pinch 取消 browse 拖动并停止旋转；3D `move-node` 编辑拖动被 pinch 取消且不写 doc；只读模式 2D/3D 触屏仅导航/选择不写入；`?nowebgl=1` 降级下 2D 触屏正常、3D 切换显示降级提示且触屏不报错、触摸按钮切回 2D；0 console.error/异常/外部请求；真实数据与旧 v3 哈希前后一致。
- 运行：`cd v4 && node tests/phase7-touch-smoke.js` → PASS。

## 5. 限制 / 未做

- 2D 双指仅做缩放+平移，不做双指旋转画布；3D 双指仅缩放+平移 target，不做双指旋转 orbit。
- 3D pinch 后剩余单指不继续旋转（只保证不跳变）；2D 剩余单指可继续平移。
- 3D 编辑工具下触屏以“单指沿用现有编辑拖动 + 双指取消”为主，未额外增加触屏专用手柄/吸附 UI；无笔压感/手写/双指手势自定义。
- 未做触屏惯性滚动/回弹动画、双击缩放、长按空白菜单。
- 真实触摸屏设备上的手感与多厂商浏览器差异未做人工实测；以无头 Edge CDP 真实 touch 事件验证。
