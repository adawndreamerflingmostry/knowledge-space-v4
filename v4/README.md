# Knowledge Space v4 · Phase 3 + Phase 4 + Phase 5A

独立、空白起步、**不需要 OneNote** 的本地知识库应用：2D 思维导图 + 基础资源表/关联 + 保存/读取/备份/回滚/只读（Phase 1）+ **文件资源管理 / 预览 / 打开 / 重新定位 / linked ↔ managed / 托管清理**（Phase 2）+ **3D 空间（SpatialMap / Three.js r128 本地 vendored）/ 3D 关系与结构层 / 手动位置与锁定 / 纯函数布局引擎（初始化、局部优化、全局预览确认）/ 只读与撤销整合**（Phase 3）+ **Research Section 几何截面 / 共同交点 / Section Workspace 2D 投影 / 截面外关系端口 / 布局截面影响 `sectionImpact`（C 方案）**（Phase 4）+ **3D 直接编辑（编辑工具栏 / HUD / 节点拖动 / 截面平面移动与旋转手柄 / 约束与吸附 / 快捷键 / 拖动事务撤销）**（Phase 5A）。
旧 v3 应用（`web/`、`data/knowledge.json`、`OneNoteMindMap.exe`、旧 tests/tools/docs/zip）**冻结不动**；v4 不读取、不迁移、不写入任何旧数据。

- 版本：`Knowledge Space v4 · Phase 3+4+5A`（`/api/health` 返回 `phase: 2` 以保持 Phase 2 既有测试兼容，并新增 `features.spatial3d: true`、`features.layoutEngine: true`、`features.researchSections: true`、`features.sectionWorkspace: true`、`features.sectionImpact: true`；Phase 5A 为纯前端交互，无新增服务端 API/数据字段）
- 数据格式：`format: "knowledge-space"` + `version: 4`（Phase 3 新增 `spatialMaps` 默认 map；Phase 4 使用顶层 `researchSections` 单一真源，`spatialMaps[].sections` 必须保持 `[]`；无 `spatialMaps`/`researchSections` 的旧 Phase 1–3 文档仍有效）
- 技术：Node 内置 `http` 服务（零 npm 依赖）+ 原生 HTML/CSS/JS（无构建、无框架、无外网/CDN、无 OneNote/COM）；Three.js r128 本地 vendored 在 `v4/web/vendor/three.min.js`

---

## 1. 启动

### 1.1 一键启动（推荐）

- 双击项目根目录的 **`OneNoteMindMap\KnowledgeSpace.exe`**，或桌面快捷方式 **「知识空间 v4」**。
- 启动器会：
  1. 检查 `127.0.0.1:48830`：已有 v4 服务在跑就直接复用；没有就隐藏启动 `node v4\server.js`（不弹黑框）；
  2. 打开 / 激活 Edge 的 `--app` 窗口（`http://127.0.0.1:48830/`）；找不到 Edge 时用默认浏览器；
  3. 常驻系统托盘：双击图标打开窗口；右键可「打开 Knowledge Space / 在默认浏览器中打开 / 打开数据目录 / 查看服务状态与日志 / 退出」。
- 退出说明：若服务是**启动器启动的**，托盘「退出」会同时停止 Node 服务；若服务是**外部手动启动的**，退出启动器不会停止它（菜单文案会区分）。
- 启动器只负责拉起服务 + 开窗口，**不直接读写知识数据**；保存仍由应用内 `Ctrl+S` / 保存按钮完成。数据与备份位置不变。
- 服务日志：`v4\logs\launcher-server.log`。
- 源码：`v4\launcher\Launcher.cs`（C# 5 / WinForms，csc 编译；不改旧 `OneNoteMindMap.exe`）。
- 首次使用若提示找不到 `node.exe`：安装 Node.js 或把 `node.exe` 加入 PATH（本机为 `E:\nodejs\node.exe`）。

### 1.2 开发/调试直接启动

```powershell
cd "E:\project\软件设计\OneNoteMindMap\v4"
node server.js
# 或双击 / 运行 start-v4.bat
# 浏览器打开 http://127.0.0.1:48830/
```

- 默认端口 `48830`（与旧 v3 的 `48716` 不冲突），仅监听 `127.0.0.1`。
- 可选参数：`--port <n>`、`--data <dir>`、`--readonly`、`--disable-picker`（禁用 Windows 原生文件选择，接口返回 `picker-unavailable`，UI 仍可手动填写路径）、`--dry-open`（打开资源时不真正启动系统程序，仅做校验/返回结果，供测试/演示）；也可用环境变量 `V4_PORT`、`V4_DATA_DIR`、`V4_READONLY=1`、`V4_DISABLE_PICKER=1`、`V4_DRY_OPEN=1`。
- 默认数据目录：`OneNoteMindMap/data/v4/`（与旧 `data/knowledge.json`、`data/backups` 完全隔离）。
- 用 Edge 或任意现代浏览器打开；不需要启动旧 exe，也不需要安装 OneNote。
- 首次打开空库只显示空白画布，**不会**自动创建数据文件；点击「保存」或 `Ctrl+S` 才首次写入 `data/v4/knowledge.json`。

---

## 2. 数据、备份、恢复、只读

| 项目 | 位置 / 行为 |
|---|---|
| 数据文件 | `OneNoteMindMap/data/v4/knowledge.json`（可用 `--data` 改目录） |
| 备份目录 | `data/v4/backups/knowledge-<时间戳>.json`（独立于旧 `data/backups`） |
| 托管文件目录 | `data/v4/files/<resourceId>/<safeName>`（仅 managed 资源副本；与外部原文件完全独立；测试不会触碰真实 `data/v4/`） |
| 托管清理 | 删除 managed 资源只删记录 + 关联并把副本登记到 `pendingCleanup`，**不立即删文件**；资源库「待清理的托管文件」逐个/全部清理，必须二次确认后才由服务端删除 `files/` 内的对应副本；文件删除不可撤销；撤销资源删除可恢复记录，但**不会自动重建已清理的文件** |
| 空库 | 数据文件不存在时，`GET /api/knowledge` 返回 `exists:false`，前端在内存中生成空 v4 文档；**普通打开/刷新不写文件** |
| 保存 | 前端显式「保存」/ `Ctrl+S` → `POST /api/knowledge`；携带 `baseRevision`，服务器校验一致后 `revision = 旧 revision + 1`、更新 `savedAt`，写入前把当前文件快照备份到 `backups/`，再原子写（临时文件 + rename） |
| 冲突 | `baseRevision` 与服务器不一致 → `409 revision-conflict`，不写文件；前端显示冲突横幅与「重新加载服务器数据」 |
| 非法/损坏 | 服务器用 `validateKnowledge` 校验；非法保存返回 `400`，文件不变；磁盘上的 JSON 损坏或不符合 v4 协议时，`GET`/`POST` 均返回 `500 corrupted-data`，**不覆盖原文件** |
| 只读（客户端） | URL 追加 `?readonly=1`：禁用所有编辑/保存/复制到托管/重新定位保存/清理控件，以及 Phase 3 的 3D 位置编辑/锁定/mode 修改/布局应用/初始化、Phase 4 的截面新建/编辑/删除/显隐/切换 pinned 与布局应用，`__v4.addRoot()` 等操作被拒绝；仍可浏览/搜索/只读资源表单、2D/3D 浏览、3D 布局**预览**（含 sectionImpact 展示）、Research Section 浏览/3D 平面/Workspace 浏览与端口查看、只读资源表单、以及 Phase 2 的预览、打开与文件状态检查 |
| 只读（服务端） | 启动加 `--readonly`：`POST /api/knowledge`、`POST /api/files/managed`、`POST /api/cleanup` 一律 `403 readonly`；`GET /api/knowledge` 返回 `readonly:true`；预览/打开/状态/pick-file 与静态资源（含 `vendor/three.min.js`）仍可用 |
| 备份恢复 | 停止 v4 服务 → 把 `data/v4/backups/` 中选定的备份文件复制为 `data/v4/knowledge.json` → 重新启动。若数据文件损坏，同样按此恢复（服务不会自动覆盖损坏文件） |
| 重置为空库 | 停止服务后删除 `data/v4/knowledge.json`（可选删除 `backups/`），重新启动即空白；不会影响旧 v3 数据 |

备份保留/自动清理不在 Phase 1（后续可加）；每次覆盖保存生成一个写前备份。

---

## 3. v4 数据协议（Phase 1–4）

顶层：

```jsonc
{
  "format": "knowledge-space",
  "version": 4,
  "revision": 0,                 // 服务器维护，每次成功保存 +1
  "savedAt": null,               // 服务器写入时间戳（ms）
  "nodes": [],
  "relations": [],
  "processes": [],               // 预留，Phase 1 无过程 UI
  "resources": [],
  "nodeResourceLinks": [],
  "layouts": [                   // 默认一个全局 2D 导图布局
    { "id": "layout-main", "name": "默认 2D 导图", "type": "mindmap-2d",
      "nodes": { "n-001": { "x": 0, "y": 0 } },
      "hiddenNodeIds": [] }      // 当前 2D 视图隐藏的节点（不隐藏子节点）
  ],
  "settings": {},
  "spatialMaps": [               // Phase 3：v1 一个默认 3D map（独立于 2D layouts；旧文档可缺省或 []）
    { "id": "map-main", "name": "Knowledge Universe", "coordinateSystem": "cartesian3",
      "nodePositions": { "n-001": { "x": 0, "y": 0, "z": 0, "mode": "auto", "locked": false, "status": "placed" } },
      "sections": [],            // Phase 4 起必须保持 []；截面唯一真源是顶层 researchSections（防双写）
      "camera": {} }             // 可选相机（Phase 3 相机为内存视图状态，不写盘、不标 dirty）
  ],
  "researchSections": [],        // Phase 4：Research Section 几何截面（单一真源；旧 Phase 1–3 文档可缺省或 []）
  "pendingCleanup": [],          // Phase 2：待清理的 managed 托管副本（旧 Phase 1 文档缺省有效）
  "createdAt": 0,
  "updatedAt": 0
}
```

**SpatialMap（Phase 3）**：

- `coordinateSystem: "cartesian3"`：右手系，**X 水平 / Y 深度 / Z 垂直**（3D 场景 Z 轴向上，网格在 XY 平面）。
- `nodePositions[nodeId]`：`{x,y,z,mode,locked,status}`：
  - `mode: "auto" | "manual"`：auto 由自动布局/初始化产生；manual 由用户在 3D 面板显式输入并应用产生。
  - `locked: boolean`：锁定后不可编辑（需先解锁），自动布局**永不移动**；`locked:true` ⇔ `status:"locked"`。
  - `status: "unplaced" | "placed" | "locked"`；**未放置 = 缺少条目或 `{status:"unplaced"}`**（优先使用缺失）。未放置节点不能锁定；若 unplaced 条目带坐标则必须是全部有限数字。
- 校验（`validateKnowledge`）：`spatialMaps` 可选数组（旧文档缺省/`[]` 有效）；map `id` 非空且唯一；`coordinateSystem` 只能为 `cartesian3`；`nodePositions` 为对象且 **key 必须是存在的节点 id**；`sections` 必须是数组且 **必须为空**（非空报错：截面唯一真源为顶层 `researchSections`）；`camera` 对象；placed/locked 必须有有限 `x/y/z`、`mode`、`locked` 且 `locked/status` 一致；未知 mode/status/locked 类型、非有限坐标、缺失坐标、悬空节点均拒绝。
- 只表达视觉布局，**不是知识属性**（距离/高度不代表关系强度或重要性）。
- 删除节点时同步清理 2D 位置/隐藏 id 与所有 `spatialMaps[].nodePositions`，并清理 `researchSections[].membership.pinnedNodeIds` 中的该节点引用（更新 section.updatedAt）；模型纯函数 + 前端撤销快照可完整恢复。
- 2D `layouts` 与 3D `spatialMaps` 完全独立：任何 2D 操作（位置/隐藏/父子）不改 3D，任何 3D 位置/布局操作不改 2D。
- 3D 默认遵循 `layouts[0].hiddenNodeIds`（隐藏节点及其关联边不显示）；3D 面板「显示隐藏」只是视图过滤，不改数据。布局引擎不读取隐藏状态（隐藏仅影响显示，不阻止节点参与布局）。
- 旧文档兼容：无 `spatialMaps` 或 `spatialMaps: []` 可打开/校验；打开不写盘；保存时前端 `ensureSpatialMap` 补默认 `map-main`（旧 Phase 2 测试仍通过）；3D 编辑也会补默认 map。

**ResearchSection（Phase 4，顶层 `researchSections[]` 单一真源）**：

```jsonc
{
  "id": "section-001",
  "name": "XY 认识论截面",
  "mapId": "map-main",               // 必须引用已存在的 spatialMap；默认 map-main
  "plane": {
    "origin": [0, 0, 0],
    "normal": [0, 0, 1],             // 单位向量；右手系 U × V = N
    "basisU": [1, 0, 0],
    "basisV": [0, 1, 0],
    "thickness": 0.2,                // > 0；|(P-O)·N| <= thickness/2 为几何成员（含等号）
    "extent": { "u": 6, "v": 4.4 }   // 可选；半宽/半高，仅用于显示范围，不参与成员判定
  },
  "membership": {
    "mode": "hybrid",                // 仅允许 hybrid（几何 + pinned）
    "pinnedNodeIds": ["n-004"]       // 人工关联；必须存在、唯一；不改 3D 坐标；可关联多个截面
  },
  "color": "#5b8cff",                // #rrggbb
  "visible": true,                   // 视图显隐；不改变成员/交点/端口/影响计算
  "showExternalPorts": true,         // Workspace 是否显示截面外端口
  "showGhostNodes": true,            // 预留显示选项（默认 true）
  "createdAt": 0, "updatedAt": 0
}
```

- **平面校验**：`origin/normal/basisU/basisV` 为有限 3 分量向量（数组或 `{x,y,z}`，拒绝 `null`/空串/布尔）；`normal/basisU/basisV` 长度误差 ≤ `1e-4`；两两正交点积绝对值 ≤ `1e-4`；右手系 `dot(U × V, N) >= 1 - 1e-4`（即 `U × V = N`）；`thickness > 0`；`extent` 若存在则 `u/v > 0`。
- **Section 校验**：`id` 非空唯一；`name` 非空；`mapId` 存在；`membership.mode === 'hybrid'`；`pinnedNodeIds` 存在且唯一、引用真实节点；`color` 为 `#rrggbb`；`visible` 布尔；`showExternalPorts/showGhostNodes` 若存在为布尔；`createdAt/updatedAt` 有限。旧 Phase 1–3 文档无 `researchSections` 或 `[]` 仍有效。
- **模型纯函数**（`web/model.js`）：`researchSectionsOf`、`findResearchSection`、`nextSectionId`、`addResearchSection`（默认 `map-main`、XY 平面 z=0、thickness `0.1`、`hybrid`、`#5b8cff`、`visible/showExternalPorts/showGhostNodes=true`；自动 `ensureSpatialMap`）、`updateResearchSection`（支持 `plane` 部分合并、pinned/membership、显隐等；绝不改 `nodePositions`/`layouts`/`nodes`/`relations`；不把 pinned 升级为几何）、`deleteResearchSection`（只删 section）、`setSectionPinned`、`pinNodeToSection`、`unpinNodeFromSection`、`setSectionVisible`。
- 截面修改/删除/显隐走前端 `commitOp` → 进入现有撤销/重做快照；仍需显式保存。

**pendingCleanup 条目**：

```jsonc
{ "id": "cln-001", "resourceId": "res-005", "title": "托管草稿",
  "relativePath": "res-005/managed-source.txt", // 相对 data/v4/files/，必须安全相对路径
  "size": 48, "deletedAt": 0 }
```

**Node**（节点独立，不再有 OneNote `source` / `containerId`）：

```jsonc
{ "id": "n-001", "type": "concept", "title": "感知", "content": "…", "contentFormat": "markdown",
  "mapParentId": null, "mapOrder": 0,
  "metadata": { "tags": [], "custom": {}, "nodeColor": null, "emphasis": false },
  "createdAt": 0, "updatedAt": 0 }
```

- `type`：Phase 1 内置 `note / concept / theory / question / task / source / folder / other`，校验只要求非空字符串（可扩展）。
- `mapParentId`：单父；`null` = 顶层；禁止自引用/悬空/环。
- `nodeColor`：`null` 或 12 色板之一（`#5b8cff #4cc9f0 #2ec4b6 #4ade80 #a3e635 #ffd166 #ff9f43 #ff6b6b #ff5c8a #c084fc #a78bfa #94a3b8`）。

**Resource**（独立表，不嵌套 Node；Phase 2 支持 linked / managed 文件资源）：

```jsonc
{ "id": "res-001", "kind": "txt", // url | onenote-page | onenote-section | pdf | txt | markdown | image | folder | file
  "title": "链接文本",
  "storage": "linked",             // linked（默认，引用外部路径）| managed（副本托管在 data/v4/files/）
  "locator": { "path": "E:\\docs\\note.txt" }, // 文件类 linked：绝对路径；managed：相对托管根 <resourceId>/<safeName>，可保留 originalPath 仅追溯
  "mime": null, "size": null, "hash": null,   // managed 复制时写入 mime/size/hash(sha256:...)
  "addedAt": 0, "updatedAt": 0,
  "meta": {} }                     // managed 可含 { originalName, managedAt }；missing 是运行时状态，不写死为删除依据
```

- `url` / OneNote 引用保持各自 locator（`{url}` / `{pageId,sectionId,notebookId[,url]}`）。
- managed 资源校验：`locator.path` 必须是安全相对路径（拒绝绝对路径、盘符、`..`、`.`、空段、`//`、尾分隔符、NUL）。

**NodeResourceLink**（多对多；同一资源可关联多个节点）：

```jsonc
{ "id": "lnk-001", "nodeId": "n-001", "resourceId": "res-001",
  "role": "source", // source | evidence | draft | output | reference | other（允许自定义字符串）
  "isPrimary": true, "order": 0, "createdAt": 0 }
```

**Relation**（沿用 v3 语义；3D 曲线以后只是视觉路径，不改 `from/to/type`）：

```jsonc
{ "id": "rel-001", "from": "n-002", "to": "n-003", "type": "supports",
  "layer": "logic", "label": "基础", "note": "", "evidence": [], "style": {}, "spaceIds": [],
  "createdAt": 0, "updatedAt": 0 }
```

9 种类型：`contains / supports / contradicts / causes / depends_on / analogous_to / references / transforms / custom`。

**Process**：`processes[]` 保留，元素至少含唯一 `id`（Phase 1 无编辑 UI）。

**校验不变量**（`web/model.js` → `validateKnowledge`）：

- `format/version` 正确；各集合为数组；`layouts` 至少一个。
- 节点/关系/资源/关联/布局 id 各自唯一；节点 `mapParentId` 不悬空、不自引用、无环；`mapOrder` 有限数字。
- 关系 `from/to` 必须存在且不相同，`type` 属于 9 类。
- 资源 `kind`、`storage` 合法，`locator` 为对象，时间戳有限数字；managed 且有 `locator.path` 时必须是安全相对路径。
- `pendingCleanup` 可选（旧文档缺省 `[]`）；若存在须为数组，条目 id 唯一、`resourceId/title` 字符串、`relativePath` 安全相对路径、`size` 数字或 null、`deletedAt` 有限数字。
- 关联 `nodeId/resourceId` 存在；每个节点最多一个 `isPrimary:true`。
- 布局坐标只引用存在节点且 `x/y` 为有限数字；`hiddenNodeIds` 只引用存在节点且不重复。
- `spatialMaps`（Phase 3）：可选数组；每个 map `id` 唯一、`coordinateSystem` 为 `cartesian3`、`nodePositions` 为对象且 key 只引用存在节点；placed/locked 需有限 `x/y/z`、合法 `mode`、布尔 `locked` 且 `locked/status` 一致；unplaced 可缺失或 `{status:'unplaced'}`，不可锁定；`sections` 数组、`camera` 对象。
- 任何操作都先构造新文档再整体校验；非法结果不进入状态/不写盘。

**内部空间/标签**：Phase 1 用 `metadata.tags` 做轻量标签；不隐藏任何节点（遵守「v4 全部节点可见」决策）。内部空间 UI 留待后续。

---

## 4. 功能范围

### Phase 1：2D 思维导图与基础资源
- 新建根节点（顶栏 / 空库按钮）、子节点、同级节点；右键节点菜单（新建子/同级、添加资源、隐藏、删除）。
- 节点详情：标题、内容、类型、内容格式（markdown/plain）、ID；修改后立即进入本地状态（未保存）。
- 删除节点（确认弹窗）：删除节点本身 + 它的关系 + 它的资源关联；**资源本身不删、外部文件不删**；子节点回退到被删节点的父级（被删节点是根时子节点变顶层）；删除其 2D 位置与隐藏标记；可撤销。
- 导图父子：父节点下拉改父级（排除自身与后代，防环）；同级上移/下移；拖拽节点到另一节点上改父级（非法目标高亮拒绝）；折叠/展开（仅内存 UI 状态，不写数据）。
- 拖拽自由摆放：写回 `layouts[0].nodes[id] = {x,y}`（2D 坐标只属于 2D 布局，与未来 3D 坐标隔离）。
- 画布：空白拖动平移、滚轮缩放（0.35–2×）、适应视图、点击节点选中、点击空白取消。

### 节点显示
- 类型图标/颜色；`nodeColor` 12 色 + 默认；`emphasis` 重点（金色描边 + 「重点」徽标）；当前 2D 视图隐藏/恢复（`hiddenNodeIds`）；隐藏节点不隐藏子节点，子节点提升到最近可见祖先或顶层。
- 节点卡片徽标：主资源、资源数量、关系数量、重点。

### 逻辑关系
- 选中节点后添加「当前节点 → 目标节点」关系：类型、标签、备注；已有关系行内编辑类型/标签/备注并保存，或删除。
- 关系视觉区分（颜色/虚实/箭头）：
  - contains 灰细实线无箭头；supports 绿实线单箭头；contradicts 红虚线单箭头；causes 橙实线单箭头；depends_on 蓝实线单箭头；analogous_to 紫实线双箭头；references 灰蓝点虚线无箭头；transforms 粉虚线单箭头；custom 黄实线单箭头。
- 关系曲线只改变视觉路径；`from/to/type` 不变。隐藏/折叠导致端点不可见时不绘制该关系（数据保留）。

### 资源基础
- 节点详情内新建资源并关联（默认关联当前节点）、关联已有资源（多对多）、角色、主资源（每节点最多 1 个，设为主资源自动清除该节点旧主资源）、取消主资源、移除关联（资源保留）、编辑资源、删除资源（确认；移除其所有关联；不删外部文件）。
- 资源库弹窗：查看全部资源、类型、storage、locator 摘要、关联节点（含主资源标记）、编辑/删除、新建资源。
- 支持类型：`url`、`onenote-page`（仅手动记录 pageId/sectionId/notebookId/URL 引用，不连接/不写回/不导入）、`onenote-section`、`pdf`、`txt`、`markdown`、`image`、`folder`、`file`。
- **路径方案（Phase 2 起）**：文件类资源可通过本地服务 `POST /api/fs/pick-file` 调用 Windows 原生文件选择（PowerShell OpenFileDialog，带超时；无桌面/禁用时返回明确错误，UI 仍可手动填写 path）；浏览器原生 `<input type="file">` 仍只作标题/大小/MIME 的辅助填充，不读取绝对路径。

### Phase 2：文件资源管理 / 预览 / 打开 / 重新定位 / 托管 / 清理

- **资源弹窗扩展**：文件类 kind 显示路径输入 +「选择本地文件…」+「复制到托管目录（managed）」勾选；保存时若勾选托管，先调用 `POST /api/files/managed` 复制成功后才保存为 managed（`locator.path` 为相对路径、`originalPath` 保留源路径、写入 mime/size/hash/meta），失败则不保存并提示；已有 linked 资源可从节点详情/资源库点「复制到托管目录」；已 managed 资源显示相对路径与状态解释。
- **缺失状态（运行时）**：`GET /api/resources/status` 临时返回每个资源 `exists/missing/size/mtime/kind`（不写 knowledge）；节点卡片显示「缺失 N」徽标，节点详情资源行/资源库显示「文件缺失」；资源库提供「重新检查全部状态」。
- **预览弹窗**：TXT 等宽字体显示（服务端 UTF-8 去 BOM、超 512KB 截断并提示、二进制拒绝）；Markdown 由 `web/preview.js` **安全渲染**（标题/列表/粗斜体/行内与围栏代码/引用/链接；raw HTML 全部转义不解释；不生成 img/script/iframe；仅 http/https 链接可点击且 `target="_blank" rel="noopener noreferrer"`）；图片仅 raster png/jpg/jpeg/gif/webp/bmp ≤10MB 以二进制 + 正确 Content-Type 返回（SVG 不内嵌）；PDF 提示用系统程序打开并提供「用系统默认程序打开」按钮；缺失/加载/错误状态；Esc/关闭/点遮罩关闭并释放 objectURL。
- **打开**：`POST /api/resources/open` 只按已保存资源 id 解析；`url` 仅允许 http/https 并用系统默认浏览器打开；`folder` 打开资源管理器；文件交系统默认程序；缺失明确报错并（非只读）自动弹出重新定位；OneNote 暂不支持打开。
- **重新定位**：只更新资源 `locator`（保持资源 ID、标题、关联、角色、主资源不变）并自动保存 + 重新检查状态；linked 可改为新绝对路径，或勾选复制到托管目录变为 managed；managed 资源重新定位会重新复制副本（`originalPath` 更新为新源路径）。
- **删除 / 托管清理**：删除节点/移除关联不删资源与文件；删除 linked 资源只删记录 + 关联，**永不删除外部文件**；删除 managed 资源删记录 + 关联并把副本登记到 `pendingCleanup`；资源库「待清理的托管文件」列出条目，支持逐个「清理…」与「全部清理…」，均需二次确认并明确文件删除不可撤销；服务端仅删除 `data/v4/files/` 内、非符号链接、非目录、realpath 在 files 根内的对应文件；清理后前端移除条目并自动保存。
- **只读模式**：预览、打开、状态检查、`pick-file` 可用；编辑/保存/复制到托管/重新定位保存/清理被禁用，只读横幅与按钮状态明确说明。
- **安全**：预览/打开/状态只接受已保存 knowledge 中的 `id`，预览不接受 path 参数；managed 目标与清理目标都做 `isInside` + realpath/lstat 防穿越、防符号链接；打开使用 `spawn` 参数数组（URL 仅 http/https）；文件选择/打开均支持注入 mock 与 `--disable-picker` / `--dry-open` 测试开关。

### Phase 3：3D 空间（SpatialMap）/ 布局引擎 / 手动位置

- **视图切换**：顶栏「2D 导图 / 3D 空间」；切换只改视图状态，不写数据、不标 dirty；2D 与 3D 共享搜索/选中/节点详情/撤销栈/保存。3D 专用面板只在 3D 视图显示。
- **3D 渲染（`web/spatial3d.js`，Three.js r128 本地 vendored）**：
  - 节点按 `spatialMaps[0].nodePositions` 绘制（球体；类型色 / `metadata.nodeColor`；`emphasis` 金色环；`locked` 红色环；选中白色环；hover 放大；隐藏节点（显示隐藏时）半透明 + 虚线标签）。
  - 逻辑关系 9 类型按 2D 协调样式（颜色/虚实/箭头）绘制为 3D 曲线/管/虚线 + 箭头；可整体开关或按 9 类型过滤；非空 `label` 显示为关系标签（较低优先级、可被避让）。
  - **结构/父子层**：`mapParentId` 生成父→子独立细虚线 + 小箭头（`#7dd3fc`、opacity 0.55），与逻辑关系样式区分；默认开启，可开关；只影响视觉，不改父子数据。
  - 坐标轴（X 红 / Y 绿 / Z 蓝）+ XY 平面网格；轨道旋转（左键拖动）、平移（右键或 Shift 拖动）、滚轮缩放、适应视图（`btnFit` 在 3D 下 fit 3D）、双击标签/搜索聚焦节点；相机状态仅内存（不写 `spatialMaps[0].camera`，不标 dirty）。
  - 选中节点高亮 1 跳 / 2 跳 / 全部邻域（逻辑关系 + 结构边，`V4SpatialScene.neighborhood`），邻域外节点/边变暗；点击节点（射线拾取）或标签选中；点击空白取消选中。
  - 标签为 HTML 覆盖层：标题 + 类型徽标 + 重点/锁/手动/隐藏徽标；**自动避让 + 基础 LOD**（选中优先、邻域/重点次之、普通节点再次、关系标签最低；屏幕外/重叠/超上限隐藏；可整体开关）。
  - 未放置节点不绘制，列在 3D 面板「未放置节点」列表；点击选中并在侧栏显示 unplaced 提示（初始化/输入坐标后可放置）。
  - 搜索/隐藏规则：在 3D 中搜索并聚焦隐藏节点时自动打开视图级「显示隐藏」并提示，**不修改** `hiddenNodeIds`；2D 搜索行为不变（2D 仍可取消隐藏）。
  - WebGL/Three.js 不可用（或无 GPU/驱动、或 URL `?nowebgl=1` 测试降级）时：3D 视图显示降级提示，2D 仍可用；不抛出控制台错误。
- **3D 面板（`#spatialPanel`，仅 3D 视图）**：
  - 统计：节点总数 / 已放置 / 未放置 / 锁定 / 手动 / auto / 2D 隐藏。
  - 显示过滤（仅视图状态，不写数据）：显示隐藏、结构/父子层、逻辑关系层、标签、邻域深度（1 跳 / 2 跳 / 全部）、9 种关系类型复选过滤。
  - 布局引擎：seed（默认 42，非负整数校验）、局部邻域（ego 1/2 跳）、「允许优化移动 manual 节点（显式；locked 永不移动）」、初始化布局（仅未放置）、局部优化预览…、全局优化预览…；显示 `ALGORITHM_VERSION`。
  - 选中节点 · 3D 位置：显示 `status/mode/locked`；X/Y/Z 数值输入 +「应用位置（manual）」；「锁定/解锁」；「改为 auto」（解除手动保护）。locked 时输入/应用禁用，需先解锁；unplaced 不能锁定；只读全部禁用。
- **手动位置 / 锁定 / mode（`web/model.js` 纯函数）**：
  - `setSpatialPosition(doc, nodeId, {x,y,z})`：校验节点存在、坐标有限、未锁定；写入 `{x,y,z,mode:'manual',locked:false,status:'placed'}`；不改 2D/节点/关系。
  - `setSpatialLocked(doc, nodeId, locked)`：只允许已放置节点；锁定时保留 mode、`locked:true,status:'locked'`；解锁保留 mode、`status:'placed'`；unplaced 拒绝。
  - `setSpatialMode(doc, nodeId, 'auto'|'manual')`：只改来源标记，不移动节点；unplaced 拒绝。
  - 所有操作走现有 `commitOp` → 撤销/重做快照包含整个文档（含 3D 位置/锁定/mode/布局应用）；`afterChange` 自动关闭并清除旧布局预览；修改只标 dirty，仍需显式保存。
- **布局引擎（`web/spatial-layout.js`，纯 UMD，无 DOM/Three 依赖）**：
  - **边界**：只读写 `spatialMaps[0].nodePositions`；绝不改节点内容/标题/资源/关联、`mapParentId/mapOrder`、`relations`、`layouts`（2D 坐标/隐藏）、`researchSections`、`settings`、`processes`、`resources`；不改 `updatedAt/revision`；不触碰 `sections`；Phase 4 起 `sectionImpact` 由 before/after 坐标纯函数计算（无 sections 或坐标不改变成员/交点时为 `[]`）。
  - **初始化 `initializeLayout(doc, options)`**：只给缺失或 `{status:'unplaced'}` 的节点分配位置（确定性 seed + 稳定 id 排序 + 球壳分布）；**不移动任何已有有效坐标**（auto/manual/locked 全部逐字节不变）；重复调用幂等；隐藏节点也参与（隐藏仅显示层）。
  - **局部优化 `previewLocalOptimize(doc, {seedNodeIds, hops:1|2|'all', options})`**：作用域 = 种子节点的 ego 邻域（无向逻辑关系 + `mapParentId` 结构边，BFS）；仅作用域内、已放置、非保护节点可动；**邻域外节点坐标逐字节不变**；结果同样先预览再确认。
  - **全局优化 `previewGlobalOptimize(doc, options)`**：作用域 = 所有已放置节点；未放置节点不参与（需先初始化/设置坐标）。
  - **保护规则**：`locked` 永远受保护（即使显式 `includeManual:true`）；`manual` 默认受保护；只有显式 `options.includeManual === true` 才可移动 manual（移动后输出 `mode:'auto'`，因坐标由自动布局产生）；`protectedIds` / `protectedDetails[{nodeId,reason:'locked'|'manual'}]` 在预览/结果中列出。
  - **目标函数 / 权重（`DEFAULT_OPTIONS.weights`）**：`relation:1`（逻辑关系拉向理想长度）、`collision:3`（碰撞/近距排斥，`collisionRadius`）、`hierarchy:0.5`（父子拉向理想层级距离）、`distribution:0.3`（向目标球壳分布）、`stability:0.35`（贴近本次操作基线，避免大漂移）；权重与参数经 `normalizeOptions` 校验（有限、范围：权重 0–100、`iterations/localIterations` 1–1000、`stepSize (0,1]`、`maxStep (0,10]`、`ideal* (0,100]`、`collisionRadius (0,50]`、`distributionRadius (0,100]`、`timeoutMs [1,60000]`、`maxNodes [1,5000]`、`includeManual` 必须 boolean、未知权重键拒绝）。
  - **确定性**：显式 `seed`（`>>>0` 归一）、稳定节点 id 排序、`ALGORITHM_VERSION = ks-layout-v4-1.0.0`、完整 `options/weights` 记录在每个 preview/apply 结果中；同输入同 seed 同版本可复现；不使用 `Math.random`（仅 mulberry32 确定性 RNG）；优化迭代顺序由 seed 确定性排列，收敛后同场景同 seed 结果一致。
  - **预览 `preview*` 返回**：`{ok:true, preview:true, applied:false, op:'global-optimize'|'local-optimize', transactionId, algorithmVersion, seed, options, changes:[{nodeId,before,after,displacement,modeBefore,modeAfter}], changedIds, scopeNodeIds, protectedIds, protectedDetails, metricsBefore, metricsAfter, sectionImpact:[...], before:{spatialMap}, after:{spatialMap}, proposedNodePositions, ...}`（局部另含 `scopeAllNodeIds, hops, seedNodeIds`；`sectionImpact` 结构见 Phase 4 节）。预览**不修改输入文档**。
  - **指标 `metricsBefore/After`**：已放置节点数、关系边数、关系平均/最大长度、层级平均/最大距离、碰撞数（距离 < collisionRadius）、分布 bbox/质心/RMS 半径、稳定性平均/最大位移、`energy`（加权和；**仅同一场景、同一权重下前后可比**，`energyNote` 说明）；预览弹窗逐项显示前后与变化。
  - **确认应用 `applyPreview(doc, preview, confirm)`**：`confirm` 必须为 `true`/`{confirm:true}`，否则 `confirmation-required` 不改；应用前校验 preview 未被篡改：`preview/ok/applied` 标志、`op`、`algorithmVersion`、`options` 可归一化且 `seed` 一致、`changes`/`changedIds` 一致、无重复、节点存在且当前已放置、`before` 与当前坐标一致、`after` 有限且 `|coord| <= 1e6`、`after` 快照与 changes 一致且未改动未列出的节点、快照无未知节点、`locked` 节点/受保护 manual 节点/`protectedIds`/`protectedDetails` 中的节点不得被移动、`sectionImpact` 为数组且通过结构校验、**与由当前 `before`/`after` 快照重新调用 `computeSectionImpact` 的结果 JSON 严格相等**（防伪造/篡改）；任一失败 → `{ok:false, applied:false, rolledBack:true, error, doc:原文档副本}` **整笔回滚**；成功只写 `spatialMaps[0].nodePositions`（每条变化写 `{x,y,z,mode:'auto',locked:false,status:'placed'}`），返回 `{ok:true, applied:true, doc, changes, changedIds, before, after, metricsBefore, metricsAfter, sectionImpact}`。
  - **撤销/重做/回滚**：引擎提供 `undoTransaction(doc, tx)` / `redoTransaction(doc, tx)` / `rollbackTransaction(tx)` / `snapshotSpatialMap` / `restoreSpatialMap`；前端直接复用现有快照撤销栈（应用/初始化结果整体进入 history），Ctrl+Z/Ctrl+Y 可恢复/重做 3D 位置（含锁定/mode/初始化/手动编辑）。
  - **安全/规模**：`maxNodes`（默认 1000，可配置至 5000）超限报错；`timeoutMs` 超时中止报错并返回原文档；非法 doc/options/weights 报错不修改；100 节点预览实测约 0.38s（见 NOTES）。
  - **预览弹窗（`#layoutPreviewModal`）**：显示 op/transactionId/algorithmVersion/seed/权重/范围/概要；指标前后表；将移动节点表（标题/ID、旧→新坐标、位移、mode 变化）；受保护节点清单（locked/manual 标签与原因）；**截面影响（Section Impact）区**（Phase 4：无变化时显示「无截面成员/交点变化」；有变化时醒目标示「将改变 N 个截面成员 / M 个交点」并按 section 列出几何成员/关联成员新增移除、交点新增/移除/类型变化/所属截面变化与 pinned 不变说明）；说明「只改 3D 位置，不改 2D/节点/关系/结构/资源/section 定义/pinned」；「取消」不改并清除 3D 预览幽灵；「确认应用」进入撤销栈并关闭；只读时确认禁用并提示；预览期间 3D 场景绘制黄色线框幽灵目标点 + 旧→新连线。
  - **旧文档**：无 `spatialMaps` 的文档可直接预览（全部未放置 → 0 变化）/初始化/应用；初始化/应用会在结果文档补默认 `map-main`；输入文档不被修改。

### Phase 4：Research Section 几何截面 / 共同交点 / Section Workspace / 截面外端口 / 布局 sectionImpact

- **几何纯模块**（`web/section-geometry.js`，纯 UMD，可 Node 直接 `require`）：
  - 向量/平面校验（`UNIT_TOL/ORTHO_TOL/HANDED_TOL = 1e-4`）、`signedDistance`、`isGeometricMember`、`projectPointToPlane`、`sectionProjection`（`u=(P-O)·U, v=(P-O)·V`）、`sectionToWorld`/`planeToWorld`、`planeIntersection`（intersecting / parallel / coincident + 交线点/方向/夹角）、`distanceToIntersectionLine`、`translateSection`、`validateSection`。
  - **几何成员**：节点必须已放置（有有限 3D 坐标）且 `|(P-O)·N| <= thickness/2`（**含等号**，浮点等号容差 `1e-9`）；**unplaced 永不几何**；`extent` 只用于 3D 平面/Workspace 显示范围，**不参与成员判定**。
  - **pinned / 关联成员**：`membership.pinnedNodeIds` 人工关联；pinned 不改变 3D 坐标，**永不自动升级为几何成员**；`Associated = pinned && !geometric`；pinned 且 unplaced 不投影，单列「未放置关联」。
  - **Workspace 成员** = 已放置几何成员 ∪ 已放置 pinned 的平面投影（`workspaceMembers`）；`members` = 几何 ∪ pinned（含未放置 pinned，用于列表/影响统计）。
  - **交点**（全量节点计算）：
    - `geometric` 几何交点：同一节点同时是 **≥2 个截面**的几何成员（各按自己 thickness）。
    - `associated` 关联交点：不是几何交点、属于 **≥2 个截面**且至少 1 个截面为「pinned 非几何」（覆盖 pinned≥2 或 几何 1 + pinned 另一截面）。
  - **隐藏规则**：2D `hiddenNodeIds` 与 `section.visible` **不改变**几何成员、交点、端口、sectionImpact 计算；隐藏只影响 2D/3D 绘制（3D 沿用 Phase 3 默认隐藏、可视图级显示隐藏）；Workspace 默认显示全部成员，可勾选「隐藏 2D 隐藏成员」仅过滤绘制（成员/交点/端口计数仍按全量）。
  - **截面内关系 vs 截面外端口**（`sectionRelations`，按 workspace 成员集）：
    - 两端都在 workspace 成员集 → **截面内关系**（`internal`，沿用 9 类关系样式，`associated` 标记含关联端点）。
    - 恰一端在 workspace 成员集 → **截面外端口**（`external` / `ports` / `portsByNode`；`direction: 'out'` 内→外，`'in'` 外→内；带目标标题/类型/是否已放置/是否隐藏/目标所属截面）；**绝不作为截面内边绘制**。
    - 两端都在外 → 忽略。
  - **性能/限额**：`computeSectionImpact` 限制 `MAX_IMPACT_SECTIONS = 500`、`MAX_IMPACT_NODES = 5000`，超限抛 `section-impact-limit`；100 节点/3 截面实测约几十毫秒（测试断言 < 2500ms）。
- **截面管理 UI（3D 侧栏 `#sectionPanelBlock` + 弹窗 `#sectionModal`）**：
  - 列表：颜色点、名称、`几何 N · 关联 M · 交点 K · 厚度 · id`、可见性勾选、「进入 Workspace」「聚焦」「编辑」「删除」；「+ 新建截面」。
  - 新建/编辑：名称、颜色、平面预设（XY/XZ/YZ/自定义）、thickness、`按法向自动生成右手正交基`（归一化/正交化并生成 U/V）、origin/normal/basisU/basisV 数值、`extent.u/v`（半宽/半高，仅显示）、visible、showExternalPorts、showGhostNodes、pinned 成员搜索/勾选（按标题或 ID）；校验失败在弹窗内列错误，不保存。
  - 修改平面/厚度：几何成员/交点即时按新平面重算；**不移动任何节点 3D 坐标**、不改 2D 布局、不改 pinned、不自动把 pinned 升级为几何；进撤销栈；显式保存。
  - 删除：二次确认；只删 section，节点/位置/关系/2D 布局均保留；可撤销。
  - 选中节点详情新增「所属研究截面」：显示几何/关联/交点（Geometric / Associated）与投影 `u/v`，可快速进入对应 Workspace。
- **3D 视图中的截面**（`web/spatial3d.js`）：
  - 半透明彩色平面（opacity 0.13、`depthWrite:false`、按 `extent` 半宽高；缺省 `{u:6,v:4.4}`）+ 彩色边框 + 可点击名称标签（点击聚焦/进入对应截面，`focusSection`）。
  - 几何成员：节点处平面色环（几何交点金色大环 + 徽标）；pinned 投影：从真实位置到平面投影脚的虚线 + 紫色菱形标记（真实节点仍在原 3D 位置，不误画成位于平面上的几何节点）；交点：相机朝向 torus 环 + 标签徽标 `几何交点` / `关联交点`；关联成员徽标 `关联`。
  - 3D 面板新增「研究截面（Research Sections）」区；「显示截面」开关（默认开，视图状态不写盘）；点击节点优先于平面拾取；`get3dInfo()` 增加 `sectionPlaneCount/sectionMarkerCount/pinnedProjectionCount/sectionLabelCount/intersectionMarkerCount`。
- **Section Workspace（`#workspaceWrap`，`web/section-workspace.js` + `app.js`）**：
  - 入口：截面列表「进入 Workspace」；全屏大面板 2D 投影（不改 3D/2D 数据，只读投影）；顶部可返回（回 3D/2D）、切换当前截面、勾选「隐藏 2D 隐藏成员」「结构/父子边」、邻域深度 1/2 跳/全部、搜索定位、定位、适应视图。
  - 坐标映射：`x = offsetX + u * scale`、`y = offsetY - v * scale`（v 向上）；支持平移/缩放/适应视图；仅显示，**不写回节点 3D 坐标，也不写 2D 导图布局**。
  - 成员绘制：几何成员为普通节点样式（类型色/自定义色/重点）；关联成员紫色虚线 + 菱形/「关联」徽标 + 投影脚；交点分别用金色大环/「几何交点」与紫色「关联交点」区分；未放置 pinned 单列列表（不可投影，不画在平面）。
  - 关系：截面内关系按 9 类样式绘制（含关联端点的关系带标记）；截面外关系以成员节点旁的**短刺 + 计数徽标**聚合显示（方向 `out` 橙 / `in` 青），点击短刺/节点打开「截面外关系端口」面板：列出方向、关系类型、目标标题/ID、目标是否已放置/隐藏、目标所属截面，并可「在 3D 中定位目标」（关闭 Workspace、切回 3D、选中目标并聚焦；目标未放置时提示先初始化/设置坐标；目标隐藏时自动打开视图级「显示隐藏」，不改 `hiddenNodeIds`）。
  - 结构/父子边：可选开关，独立样式（`#7dd3fc` 虚线 + 小箭头）；邻域高亮与 3D 同步：选中节点按 `neighborDepth` + 是否含结构边计算邻域（复用 `V4SpatialScene.neighborhood`），非邻域节点/边变暗；选中在 Workspace 与 3D 之间同步。
  - 侧栏「截面信息」：成员/几何/关联/未放置/隐藏计数、截面内关系数、截面外端口节点数/条数、共同交点数（几何/关联）、厚度/extent 说明；「未放置的关联成员」列表；「可见性规则」原文说明；空状态（无成员）显示提示。
- **布局引擎 × 截面：C 方案落地（`web/spatial-layout.js`）**：
  - 算法/优化目标**不变**：Section 不进入目标函数，不移动平面，不自动把 pinned 升级为几何，不修改 `researchSections`、`spatialMaps[].sections`、2D 布局、节点/关系/结构。
  - `buildPreview` 计算 `sectionImpact = computeSectionImpact(doc, docWithSpatialMap(doc, preview.after.spatialMap))`；`transactionId` 纳入 `sectionImpact.length`；`validatePreview` 校验 `sectionImpact` 结构（`G.validateSectionImpact`）并重算 `computeSectionImpact(doc, afterDoc)` 与 `preview.sectionImpact` JSON **严格相等**，不符报含 `sectionImpact` 的错误；`applyPreview` 返回 `sectionImpact`。
  - **初始化**：`initializeLayout` 仍沿用 Phase 3 **直接应用**（不弹预览，保持旧 smoke 兼容），但返回/提示 `sectionImpact`（只放置未放置节点，可能新增几何成员/交点）；前端在初始化结果 toast 中提示影响的截面/成员/交点数（如有）。
  - **局部/全局**：必须经过预览弹窗 → 用户确认 → 撤销栈；取消不改；确认后只写 `nodePositions`，成员/交点按新坐标自然重算；`Ctrl+Z/Ctrl+Y` 恢复/重做坐标，成员/交点随之恢复。
  - **`sectionImpact` 条目结构**（只包含有变化的 section；无 sections/无变化 → `[]`）：
    ```jsonc
    [{
      "sectionId": "section-001",
      "mapId": "map-main",
      "name": "XY 认识论截面",
      "before": { "geometricIds": ["n1","n2"], "associatedIds": ["n3"], "pinnedIds": ["n3"], "memberIds": ["n1","n2","n3"], "workspaceMemberIds": ["n1","n2","n3"] },
      "after":  { "geometricIds": ["n1"], "associatedIds": ["n3"], "pinnedIds": ["n3"], "memberIds": ["n1","n3"], "workspaceMemberIds": ["n1","n3"] },
      "addedGeometricIds": [], "removedGeometricIds": ["n2"],
      "addedAssociatedIds": [], "removedAssociatedIds": [],
      "addedMemberIds": [], "removedMemberIds": ["n2"],
      "pinnedUnchanged": true,
      "intersectionsBefore": [{ "nodeId": "n1", "kind": "geometric", "sectionIds": ["section-001","section-002"], "geometricSectionIds": ["section-001","section-002"], "pinnedSectionIds": [] }],
      "intersectionsAfter":  [],
      "intersectionChanges": [{ "nodeId": "n1", "change": "removed", "before": { "kind": "geometric", "sectionIds": ["section-001","section-002"], "geometricSectionIds": ["section-001","section-002"], "pinnedSectionIds": [] }, "after": null }]
    }]
    ```
    `change` 取值：`added` / `removed` / `type-changed`（几何 ↔ 关联）/ `sections-changed`（类型相同但所属截面集合变化）；`summarizeSectionImpact` 汇总变更 section 数、几何/关联成员增删、交点增删/类型变化数、受影响节点。
  - 预览弹窗「截面影响（Section Impact）」：有变化时红色警示条「⚠ 将改变 N 个截面成员 / M 个交点（涉及 K 个截面）」+ 分 section 的成员新增/移除、交点变化（含 before→after）、`pinned 不变` 说明；确认按钮追加「截面影响：X 成员 / Y 交点」；无变化时显示「无截面成员/交点变化」+ Phase 4 说明；只读时仍可查看预览，确认按钮禁用并提示。
- **撤销 / 只读**：截面增删改、显隐、pinned、初始化/布局应用均进现有整文档快照栈；只读模式（`?readonly=1` 或 `--readonly`）禁止新建/编辑/删除/显隐/切 pinned/应用布局/初始化/保存，仍可浏览 3D 平面、进入 Workspace、查看端口/交点、查看布局预览（含 sectionImpact）。

### 搜索
- 按节点标题/内容/类型/标签与资源标题/类型/locator 搜索；节点结果点击定位（自动展开折叠祖先；隐藏节点会先取消隐藏并定位；只读模式下隐藏节点只提示不修改数据；3D 模式下聚焦隐藏节点只打开视图级「显示隐藏」，不改数据；未放置节点提示先初始化/设置坐标）；资源结果点击打开资源编辑弹窗。

### 撤销 / 重做
- 范围：节点增删改、父子/顺序、2D 位置、隐藏、关系、资源、资源关联、颜色/重点，以及 Phase 3 的 3D 位置/锁定/mode、布局初始化、布局应用（预览本身不入栈），Phase 4 的研究截面新建/编辑/删除/显隐/pinned 成员变更（section 弹窗保存/删除/显隐/节点面板关联均入栈）。
- 不包含：外部文件（本应用从不删除/修改外部文件）、折叠/缩放/平移/3D 相机/3D 显示过滤/标签开关/邻域深度/布局预览弹窗等视图状态、已保存到磁盘的历史版本（需从备份恢复）。
- 历史最多 80 步；撤销/重做后文档标记为未保存，需再次保存；只读模式下禁用。

### 保存 / 冲突 / 只读
- 显式保存（按钮 / `Ctrl+S`）；无自动保存，普通打开/刷新不写文件。
- 保存成功更新 `revision/savedAt`，清除未保存标记；保存失败/校验失败保留本地状态与提示；冲突显示横幅与重新加载按钮。
- 只读模式（`?readonly=1` 或服务 `--readonly`）：禁用新建/编辑/拖拽/删除/保存；显示只读徽标与横幅；`__v4.addRoot()` 等直接调用被拒绝。

### 不在 Phase 4（留待后续）
- 真正高维坐标/多维投影、其它 spatial maps 的截面 UI（当前截面绑定 `mapId` 但 3D/Workspace 只使用 `spatialMaps[0]`）。
- PDF 内嵌阅读 / 文本索引 / 缩略图缓存（后续 Phase）；SVG 内嵌预览。
- OneNote 连接器/自动导入/写回/同步（OneNote 资源仍只是手动引用，不打开）。
- 内部空间完整 UI（数据规则不隐藏节点）。
- v3 数据迁移、过程/演化/来源空间/空间节点/归属分区。
- C#/exe 改造、桌面托盘、打包。
- 浏览器拖拽上传文件到托管目录（当前托管复制以本地服务从路径复制为主）。
- 3D 自由拖拽编辑节点（采用侧栏 X/Y/Z 数值应用 + 显式锁定；3D 左键拖动为轨道旋转）；3D 内部空间/分区渲染；多 map 选择 UI（数据允许 `spatialMaps[]`，v1 只用第一个 `map-main`）；相机持久化（不写 `camera`）；3D 布局权重 UI（引擎 API 支持并校验，UI 用默认权重 + seed/includeManual/hops）；超大场景（>1000 节点默认 `maxNodes` 拒绝，后续需分块/WebWorker/LOD 优化）。
- Section-aware 布局优化（不把 Section 放进优化目标；只做 impact 评估 + 用户确认，见 C 方案）；截面内节点 2D 手动布局（投影公式固定）；多标签页协同、自动保存、性能大改。

---

## 5. HTTP API

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | `{ok, name, version:4, phase:2, readonly, exists, corrupted, features:{preview,open,managed,cleanup,picker,spatial3d,layoutEngine,researchSections,sectionWorkspace,sectionImpact}}`（`phase` 保持 2 以兼容 Phase 2 既有 smoke；Phase 3/4 能力通过 `features` 标识） |
| GET | `/api/knowledge` | 空库 `{ok:true, exists:false, knowledge:null, revision:0}`；正常 `{ok:true, exists:true, knowledge, revision, readonly}`；损坏 `500 {ok:false, error:'corrupted-data', errors}` |
| POST | `/api/knowledge` | body `{knowledge, baseRevision}`；成功 `{ok:true, revision, savedAt, backup, knowledge}`；`400 validation-failed / invalid-json / invalid-payload`；`409 revision-conflict`；`403 readonly`；`500 corrupted-data / write-failed` |
| GET | `/api/backups` | `{ok:true, backups:[{name,size,mtime}]}`（按时间倒序） |
| POST | `/api/fs/pick-file` | 只读，不写数据。成功 `200 {ok:true, path, name, size, mime}`；取消 `200 {ok:false, error:'cancelled'}`；超时 `504 picker-timeout`；禁用/不可用 `501 picker-unavailable` |
| POST | `/api/files/managed` | body `{resourceId, sourcePath, fileName?}`；从 `sourcePath` 复制到 `data/v4/files/<resourceId>/<safeName>`（sanitize、防穿越、重名加 `-1/-2`、大小上限默认 50MB、临时文件复制+hash 后 rename、失败清理临时文件、不删源文件）；成功 `200 {ok:true, relativePath, size, mime, hash, originalName, managedAt}`；错误 `400 invalid-resource-id / invalid-source-path / source-missing / source-not-file / too-large / copy-failed`；只读 `403` |
| GET | `/api/resources/status` | 只读、不写 knowledge。返回 `{ok:true, status:{<resourceId>:{exists, missing, kind:'file'\|'folder'\|'reference', size?, mtime?, storage?, error?}}}`；文件类资源 stat，url/onenote 返回 `exists:null, missing:false` |
| GET | `/api/resources/preview?id=` | 只按已保存资源解析；`txt/markdown` → `200 {ok:true, kind, text, truncated, size, mime, resource}`（UTF-8 去 BOM、默认上限 512KB、NUL 视为二进制 `415 binary-not-text`）；`image` raster ≤10MB → `200` 二进制 + 正确 `Content-Type` + `X-Content-Type-Options: nosniff`（SVG `415 unsupported-image`，过大 `413 too-large`）；`pdf`/其他 `415 not-previewable` + `action:'open'`；缺失 `404 missing`；未知资源 `404 resource-not-found`；缺 id `400 missing-id` |
| POST | `/api/resources/open` | body `{id}`；只按已保存资源解析；`url` 仅 http/https（`invalid-url`）；folder 打开资源管理器；文件交系统默认程序；OneNote `400 not-supported`；缺失 `404 missing`；只读允许；`--dry-open`/注入 opener 时不真启动程序 |
| POST | `/api/cleanup` | body `{entryId}` 或 `{entryIds, confirm:true}`；必须 `confirm:true`（否则 `400 confirmation-required`）；只删 `data/v4/files/` 内对应 managed 副本（越界/符号链接/目录/失败 `400 cleanup-failed` + results）；条目不存在 `404 entry-not-found`；文件已不存在返回 `{ok:true, alreadyMissing:true}`；只读 `403` |
| GET | `/`、`/styles.css`、`/model.js`、`/preview.js`、`/section-geometry.js`、`/spatial-layout.js`、`/spatial-scene.js`、`/section-workspace.js`、`/spatial3d.js`、`/vendor/three.min.js`、`/app.js` | 静态前端（仅 `v4/web/`，禁止路径穿越，`Cache-Control: no-store`）；Three.js r128 本地 vendored，无 CDN |

`serve` 也可作为模块 `require('./server.js').createV4Server({dataDir, readonly, disablePicker, dryOpen, maxManagedBytes, maxPreviewTextBytes, maxPreviewImageBytes, picker, opener})` 供测试使用。

---

## 6. 文件结构

```
v4/
├─ server.js               本地 HTTP 服务：静态 + API + 校验 + 备份 + 原子写 + 只读/损坏保护
├─ start-v4.bat            Windows 启动脚本（调用 node server.js）
├─ web/
│  ├─ index.html           页面结构（顶栏 2D/3D 切换、2D 画布、3D 视图、Section Workspace、侧栏 3D/截面面板、资源/预览/重新定位/隐藏/确认/布局预览/截面编辑/说明弹窗）
│  ├─ styles.css           深色主题样式（含 3D 标签/侧栏/截面面板/截面弹窗/Workspace/3D 截面徽标/布局预览 sectionImpact/WebGL 降级）
│  ├─ model.js             纯数据模型：校验 + 节点/父子/关系/资源/布局 + pendingCleanup/managed + SpatialMap 位置/锁定/mode + ResearchSection 纯函数（UMD）
│  ├─ preview.js           安全 Markdown 渲染器（纯函数，UMD；转义 raw HTML、仅 http/https 链接）
│  ├─ section-geometry.js  Phase 4 截面几何纯模块（平面/成员/交点/关系与端口/sectionImpact/校验；UMD，可 Node 测）
│  ├─ spatial-layout.js    Phase 3/4 布局引擎（纯 UMD：初始化/局部/全局/预览确认/校验/回滚/指标/确定性/undo-redo + sectionImpact）
│  ├─ spatial-scene.js     Phase 3 3D 纯辅助（隐藏/关系/结构层过滤、邻域、标签避让 LOD、网格/坐标轴、相机 fit、统计）
│  ├─ section-workspace.js Phase 4 Section Workspace 视图模型（成员/内部关系/外部端口/结构边/邻域/交点/边界/适应视图；UMD）
│  ├─ spatial3d.js         Phase 3/4 Three.js r128 3D 场景控制器（节点/9 类关系/结构层/标签/拾取/轨道相机/预览幽灵/截面平面与标记/交点高亮/WebGL 降级）
│  ├─ vendor/three.min.js  Three.js r128（本地 vendored，来自 prototype/ks-v4-poc/vendor；无 CDN）
│  └─ app.js               2D 渲染 + 3D/截面/Workspace 集成（视图切换、3D 面板、布局预览/确认与 sectionImpact、手动位置/锁定、截面 CRUD/显隐/pinned、Workspace 交互、只读）、资源、保存、撤销重做
├─ tests/
│  ├─ model.test.js        模型校验 + 纯操作测试（Phase 1 回归）
│  ├─ server.test.js       API/备份/冲突/只读/损坏/重启测试（临时数据目录，Phase 1 回归）
│  ├─ phase2-model.test.js pendingCleanup / managed 字段 / 旧文档兼容 / 删除规则测试
│  ├─ phase2-server.test.js picker/managed/status/preview/open/cleanup/只读/安全测试（临时目录 + mock）
│  ├─ phase2-preview.test.js Markdown 安全渲染 / XSS / 链接协议测试
│  ├─ phase3-model.test.js SpatialMap 默认/校验/位置/锁定/mode/删除清理/2D 独立/旧文档兼容测试
│  ├─ phase3-layout.test.js 布局引擎：初始化/局部/全局/预览确认/保护/篡改回滚/确定性/undo-redo/规模/超时/错误
│  ├─ phase3-view.test.js 3D 纯辅助：隐藏过滤/关系/结构层/邻域/标签避让/网格坐标轴/相机/统计
│  ├─ phase3-server.test.js SpatialMap 保存/校验/旧文档/只读/静态资源测试
│  ├─ phase4-geometry.test.js 截面几何/成员/交点/端口/sectionImpact/校验/性能测试
│  ├─ phase4-model.test.js ResearchSection 模型校验/CRUD/pinned/删除清理/旧文档兼容/2D/3D 独立测试
│  ├─ phase4-layout.test.js 布局 sectionImpact 计算/预览结构/apply 防篡改/初始化·局部·全局/保护/撤销/无 sections 兼容测试
│  ├─ phase4-view.test.js Section Workspace 视图模型/端口/交点/可见性/邻域/适应视图测试
│  ├─ phase4-server.test.js ResearchSection 保存/校验/旧文档/只读/静态资源测试
│  ├─ browser-smoke.js     Phase 1 无头 Edge smoke + 01..05 截图（临时数据目录，自动清理）
│  ├─ phase2-smoke.js      Phase 2 无头 Edge smoke + 06..11 截图（临时数据 + 临时文件，`--disable-picker --dry-open`）
│  ├─ phase3-smoke.js      Phase 3 无头 Edge smoke + 12..18 截图（临时数据 + 随机端口，软件 WebGL/降级）
│  └─ phase4-smoke.js      Phase 4 无头 Edge smoke + 19..28 截图（临时数据 + 随机端口，软件 WebGL，0 console error）
├─ screenshots/
│  ├─ 01-empty.png         空库
│  ├─ 02-mindmap.png       2D 导图（5 节点、父子/折叠、关系、颜色/重点、资源徽标、侧栏）
│  ├─ 03-resource-library.png 资源库（url / pdf / onenote-page，多节点关联、主资源）
│  ├─ 04-resource-modal.png   新建资源弹窗（locator、关联节点/角色/主资源）
│  ├─ 05-readonly.png      ?readonly=1 只读模式（禁用控件 + 横幅）
│  ├─ 06-preview-txt.png   TXT 预览（UTF-8 去 BOM、等宽）
│  ├─ 07-preview-markdown.png  Markdown 安全渲染（raw HTML 转义、外链安全属性）
│  ├─ 08-preview-image.png 图片预览（raster 二进制 blob）
│  ├─ 09-missing-relocate.png  缺失状态 + 重新定位弹窗
│  ├─ 10-managed-cleanup.png   资源库 + 待清理的托管文件
│  ├─ 11-readonly-preview.png  只读模式下的安全 Markdown 预览
│  ├─ 12-3d-overview.png       3D 总览（节点/标签/9 类关系/结构层/坐标轴网格/侧栏 3D 面板）
│  ├─ 13-3d-show-hidden.png    显示隐藏（视图级；隐藏节点半透明 + 隐藏徽标）
│  ├─ 14-3d-selection-neighborhood.png 选中节点 + 1 跳邻域高亮/变暗
│  ├─ 15-3d-manual-edit.png    手动编辑 3D 位置（mode=manual、侧栏坐标/锁定/改 auto）
│  ├─ 16-layout-preview-global.png 全局布局预览弹窗（指标前后/变化表/保护清单/截面占位）
│  ├─ 17-3d-after-layout-apply.png 确认应用后的 3D 布局
│  ├─ 18-readonly-layout-preview.png 只读模式可预览、确认应用禁用
│  ├─ 19-3d-section-plane-a.png     3D 视图中的第一个 Research Section 平面/成员/侧栏截面列表
│  ├─ 20-3d-sections-pinned-intersections.png 两个相交截面：平面、成员环、pinned 虚线投影、交点徽标
│  ├─ 21-section-modal-edit-pinned.png 截面编辑弹窗（平面参数/预设/右手正交基/pinned 列表）
│  ├─ 22-workspace-a-members-ports.png Section Workspace：几何/关联成员、交点、截面内关系、端口短刺
│  ├─ 23-workspace-port-info.png   Workspace 点击端口：方向/类型/目标/目标所属截面/在 3D 中定位目标
│  ├─ 24-workspace-b-pinned-assoc.png 切换到另一截面：pinned 关联成员与关联交点区分
│  ├─ 25-workspace-empty-state.png 空截面 Workspace 空状态
│  ├─ 26-layout-preview-section-impact.png 全局布局预览：sectionImpact 警示/成员增删/交点变化/确认按钮
│  ├─ 27-3d-after-layout-section-changes.png 确认应用后 3D：成员/交点按新坐标重算
│  └─ 28-readonly-preview-section-impact.png 只读模式预览 sectionImpact，确认按钮禁用
└─ README.md
```

---

## 7. 测试

```powershell
cd "E:\project\软件设计\OneNoteMindMap\v4"

node tests/model.test.js          # 模型校验 + 纯函数（Phase 1 回归，无浏览器）
node tests/server.test.js         # 服务 API / 备份 / 冲突 / 只读 / 损坏 / 重启（Phase 1 回归）
node tests/phase2-model.test.js   # pendingCleanup / managed / 旧文档兼容 / 删除规则
node tests/phase2-server.test.js  # picker / managed 复制 / status / preview / open / cleanup / 只读 / 安全
node tests/phase2-preview.test.js # 安全 Markdown 渲染 / XSS / 链接协议
node tests/phase3-model.test.js   # SpatialMap 模型：默认/校验/位置/锁定/mode/删除清理/2D 独立/旧文档兼容
node tests/phase3-layout.test.js  # 布局引擎：初始化/局部/全局/预览确认/保护/篡改回滚/确定性/规模/超时
node tests/phase3-view.test.js    # 3D 纯辅助：隐藏/关系/结构层过滤、邻域、标签避让、网格/坐标轴、相机、统计
node tests/phase3-server.test.js  # SpatialMap 保存/校验/旧文档/只读/静态资源
node tests/phase4-geometry.test.js # 截面几何/成员/交点/端口/sectionImpact/校验/性能
node tests/phase4-model.test.js    # ResearchSection 校验/CRUD/pinned/删除清理/旧文档兼容/2D-3D 独立
node tests/phase4-layout.test.js   # 布局 sectionImpact/预览/apply 防篡改/初始化·局部·全局/撤销/无 sections 兼容
node tests/phase4-view.test.js     # Section Workspace 视图模型/端口/交点/可见性/邻域/适应视图
node tests/phase4-server.test.js   # ResearchSection 保存/校验/旧文档/只读/静态资源
node tests/browser-smoke.js        # 可选：Phase 1 无头 Edge + 01..05 截图
node tests/phase2-smoke.js         # 可选：Phase 2 无头 Edge + 06..11 截图
node tests/phase3-smoke.js         # 可选：Phase 3 无头 Edge + 12..18 截图（软件 WebGL；?nowebgl=1 降级）
node tests/phase4-smoke.js         # 可选：Phase 4 无头 Edge + 19..28 截图（临时 data/随机端口，0 console error）
```

- `model.test.js`：通过。覆盖空文档、校验拒绝（重复 id、悬空/自引用/环、非法关系类型、非法资源类型、关联引用、主资源唯一、布局/隐藏引用等）、节点增删改、颜色/重点、改父级防环、同级顺序、隐藏/恢复/可见树（隐藏不隐藏子节点、折叠隐藏后代）、2D 位置、关系 CRUD、资源/关联多对多/主资源切换/移除关联保留资源/删除资源保留节点、删除节点规则（关系/关联移除、资源保留、子节点回退、布局清理）、搜索。
- `server.test.js`：通过。覆盖空库 GET 不创建文件、首次保存 rev1 无备份、二次保存 rev2 生成写前备份（rev1）、过期 `baseRevision` 409 且不改文件、非法文档 400 且不改文件不备份、坏 JSON/缺 payload 400、备份列表、重启加载、只读服务 403、损坏 JSON 与非法 v4 文档 500 且不覆盖、未知 API 404、路径穿越阻断、静态资源。
- `browser-smoke.js`：通过，0 异常 / 0 console.error。覆盖：空库显示；新建根/子/孙/同级/第二根；标题/内容/类型/颜色/重点；拖拽改父级（n-004 → n-003）且保留位置、自由拖拽移动 n-005；防环；折叠/展开；关系添加/行内编辑；新建 url/pdf/onenote-page 资源并关联、同一资源关联多节点、主资源切换唯一；隐藏/恢复；搜索节点与资源；撤销/重做；保存 rev1、再保存 rev2 + 备份 rev1；刷新恢复；服务重启恢复；`?readonly=1` 禁用保存/编辑且拒绝新建节点；生成 5 张截图。数据全部写入系统临时目录并在结束时删除。
- `phase2-model.test.js`：通过。覆盖空文档 `pendingCleanup:[]`、旧文档（无 pendingCleanup）校验/操作、`isSafeRelativePath`、managed 路径校验（拒绝穿越/绝对路径、接受安全相对路径）、pendingCleanup 校验（类型/穿越/重复 id）、`setResourceManaged`、删除 managed 资源移除记录+关联并进入 pendingCleanup、删除 linked 不加条目、`removePendingCleanup`、撤销快照语义。
- `phase2-server.test.js`：通过（符号链接子测试在本机因权限跳过，代码保留 lstat/realpath 防护）。覆盖：health phase 2/features；picker 禁用 501 且不写数据；mock picker 成功/取消；旧 Phase 1 文档（无 pendingCleanup）保存/读取；status 存在/缺失/folder/reference/相对路径错误且不写 knowledge；preview TXT 去 BOM/空/截断/二进制 415、Markdown 原文、图片二进制+Content-Type+nosniff/过大 413/SVG 415/PDF 415+action open/缺失 404；open mock/dry-run/url 非 http 拒绝/OneNote 不支持/缺失；managed 复制 sanitize/重名加后缀/源缺失/非文件/过大/失败回滚/不删源/hash；cleanup confirm 必须 true/未知条目/已不存在/目录/符号链接（条件）/只读 403；只读禁止 managed 写入/cleanup；未知 API/方法。
- `phase2-preview.test.js`：通过。覆盖标题/列表/粗斜体/代码/引用/链接/代码围栏、raw HTML（script/img/iframe/svg/style/事件属性）全部转义不生成元素、仅 http/https 生成锚点且 `target=_blank rel="noopener noreferrer"`、javascript/data/相对链接降级为纯文本、URL 引号不能逃逸 href、Markdown 图片不渲染、空/CRLF。
- `phase2-smoke.js`：通过，0 异常 / 0 console.error。临时 data + 临时 txt/md/png/pdf：创建 4 个 linked 资源并保存；TXT 预览（去 BOM）；Markdown 安全渲染（`window.__xss` 未执行、无 script/img/iframe、仅安全链接锚点、危险链接纯文本）；图片预览（320×200 blob）；PDF 提示 + 打开按钮 dry-run 不真启动；删除源文件→状态缺失（节点徽标/资源库标签/预览错误）→重新定位→自动保存→预览成功；linked→managed 复制（文件在 `data/v4/files/res-001/`、源保留、hash）；新建托管资源；删除 managed→进入待清理（文件仍在）→取消清理不删→确认清理删文件并移除条目；删除 linked PDF 外部文件仍在且不进待清理；二次托管+「全部清理」；只读模式（预览/打开/状态可用，编辑/复制/重新定位/清理禁用且拒绝）；生成 06..11 六张新截图。
- `phase3-model.test.js`：通过。覆盖新空文档默认 `spatialMaps:[map-main]`（`cartesian3`、`nodePositions:{}`、`sections:[]`、`camera:{}`）；旧文档无 `spatialMaps` / `[]` 有效且 `ensureSpatialMap` 不修改输入；拒绝非法 map（重复 id、错误坐标系、nodePositions 数组、悬空节点、未知 status/mode、locked 非布尔、非有限/缺失坐标、locked/status 不一致、unplaced 锁定、unplaced 半坐标）；`{status:'unplaced'}` 有效且视为未放置；`setSpatialPosition` 校验/写 manual/不改 2D/节点/关系/拒绝锁定；`setSpatialLocked` 保留 mode/拒绝 unplaced/解锁恢复 placed；`setSpatialMode`；2D 位置/隐藏不改 3D；删除节点清理 3D 位置且快照可恢复；旧文档写入 3D 时补默认 map 且不修改输入。
- `phase3-layout.test.js`：通过。覆盖 options/weights 校验（越界/未知权重/类型）；初始化仅未放置（含隐藏节点）、已有 auto/manual/locked 坐标逐字节不变、确定性、不同 seed 不同、幂等、旧文档无 map、`{status:'unplaced'}`；邻域 1/2/all（逻辑关系 + 父子结构边）；局部优化仅邻域内移动、邻域外 after/apply 逐字节不变、hops 校验、无种子/未知种子错误；locked 永不移动、manual 默认保护、`includeManual:true` 可移动 manual 且 locked 仍保护、输出 mode auto；全局 preview 字段/不修改输入、未确认 `confirmation-required` 不改、确认后仅 `spatialMaps[0].nodePositions` 变化（所有其他顶层字段与 map 元数据 deepEqual）、locked/manual 逐字节不变、`after` 快照与文档一致、`sectionImpact:[]`、隐藏节点仍参与；确定性（同 seed 同输入 deepEqual、clone 独立、`runGlobalOptimize` 一致、自定义权重影响 energy）；undo/redo/rollback；18 类篡改（算法版本/seed/options/op/flags/sectionImpact/changedIds/before/after 非有限/越界/快照不一致/未知节点/未列出节点被改/锁定节点/受保护 manual/翻转 includeManual 但 protectedIds 过期/重复/未放置节点）全部拒绝并整笔回滚；30/100 节点规模（100 节点预览约 0.38s）、`maxNodes` 守卫、`timeoutMs` 超时；非法输入；app 快照式 undo/redo；旧文档 apply 补默认 map。
- `phase3-view.test.js`：通过。覆盖 9 类关系样式与回退、类型色/nodeColor 覆盖；隐藏默认/显示隐藏/placed/unplaced；关系按可见性/类型对象/数组/Set/开关过滤；`structureEdges` 仅来自 `mapParentId`、隐藏端点跳过、与逻辑关系区分；邻域 1/2/all 与 `includeStructure:false`、选中缺失/空；`buildViewGraph` 各开关且不修改 hiddenNodeIds；标签宽度估计/选中优先/重叠丢弃/屏幕外/上限/禁用/选中超上限仍显示；网格/坐标轴几何（XY 平面、Z 垂直、参数校验）；`cameraFit` 空/质心/上限；`stats` 计数；旧文档无 spatialMaps。
- `phase3-server.test.js`：通过。覆盖 health 保持 phase 2 且 `features.spatial3d/layoutEngine`；静态资源 `vendor/three.min.js`、`spatial-layout.js`、`spatial-scene.js`、`spatial3d.js` 200 与 JS Content-Type；SpatialMap 保存/读取一致与校验；旧文档无 map 保存保持原样、`spatialMaps:[]` 有效、`ensureSpatialMap` 保存补默认 map；15 类非法 SpatialMap 400/422 且文件哈希/revision 不变；原始 JSON `1e999` 非有限坐标拒绝；`baseRevision` 冲突 409；只读服务 GET/静态可用、POST 403 且不写文件；覆盖保存生成备份。
- `phase3-smoke.js`：通过，0 异常 / 0 console.error（无头 Edge 软件 WebGL）。临时 data + 随机端口，预置 11 节点（9 类关系、结构层、隐藏节点、manual/locked/unplaced/emphasis/自定义色）。覆盖：Phase 3 标题与初始 2D；切换 3D 后 WebGL 场景渲染（默认隐藏 n-008：8 节点/9 关系/7 结构边/标签>0；9 类型过滤、未放置列表 2）；显示隐藏视图级开关（9 节点/11 关系/8 结构边、数据 hidden 不变）；关系类型过滤（supports+contradicts→3）、恢复；结构层开关（7→0→7）；标签开关（>0→0→>0）；关系层开关（9→0→9）；选中 n-002 邻域高亮（1/2/all 变暗数量递减，all=0）；点击可见标签选中；3D 搜索隐藏节点自动开「显示隐藏」且不改数据；点击未放置行选中且锁定禁用；手动位置应用（`mode:manual`、2D/节点/关系不变）；锁定（输入/应用禁用、解锁保留 manual、mode auto、重新应用恢复 manual）；初始化（仅放置 n-010/n-011、已有坐标不变、结构边 9）；局部预览（ego 1 跳 7 节点、manual n-006 保护、幽灵、指标/截面占位、取消无变化）；全局预览（protected n-005/n-006/n-009、幽灵、取消无变化、指标/截面占位）；确认应用（仅 `spatialMaps[0].nodePositions` 变化、锁定/manual 逐字节不变、未移动 auto 不变、changed 节点 mode auto 且坐标等于预览）；撤销恢复/重做；保存后服务端持久化（revision 增、2D hidden 不变、manual/locked/placed 保留）；刷新恢复 3D 与 2D；切回 2D；`?readonly=1`（初始化/应用/锁定/mode/save/输入禁用，全局/局部预览可用，确认禁用且点击不改、弹窗保留，截图 18）；`?nowebgl=1` 降级提示且 2D 正常；生成 12..18 七张新截图。
- `phase4-geometry.test.js`：通过（178 checks，性能 51ms）。覆盖平面合法/单位/正交/右手系/厚度/extent、非法向量（null/空串/NaN/Infinity/长度不足/非单位/非正交/左手系）、signed distance 与边界含等号/微小越界、unplaced 不几何、pinned 不几何、投影/逆变换、平面相交/平行/重合/交线距离、几何/关联交点分类与多截面、空/单/多 section、端口方向 out/in 与两端在外忽略、内部关系、隐藏不改变计算、computeSectionImpact 变化/无变化/无 sections/确定性/pinnedUnchanged、summarize、validateSectionImpact、篡改/性能。
- `phase4-model.test.js`：通过（99 checks）。覆盖 `researchSections` 校验（id/name/mapId/plane/membership/pinned 存在唯一/color/visible/时间）、`spatialMaps[].sections` 非空拒绝、旧 Phase 1–3 文档兼容、add/update/delete/setSectionPinned/pin/unpin/setSectionVisible、修改平面/厚度不移动 `nodePositions`/2D 布局、不自动把 pinned 升级为几何、删除节点清理 pinned 引用且不删 section、删除 section 保留节点/位置/关系、`mapParentId`/关系/资源不被改。
- `phase4-layout.test.js`：通过（106 checks）。覆盖全局/局部/初始化 preview 的 `sectionImpact` 与纯函数一致且不修改输入文档/sections、未变化 section 省略、仅 `nodePositions` 变化（其余顶层与 map 元数据 deepEqual）、apply 防篡改（非数组/伪造 addedGeometricIds/删除条目/错 section 等全部拒绝并整笔回滚）、确认应用后成员/交点按新坐标重算、undo/redo 恢复、locked/manual 保护、无 sections 时 `sectionImpact: []` 与旧行为兼容、初始化只放未放置且返回 impact。
- `phase4-view.test.js`：通过（112 checks）。覆盖 `buildWorkspace` 几何/关联成员、已放置/未放置 pinned、内部关系与外部端口方向/目标/所属截面/计数、结构边开关、邻域 1/2/all 与 includeStructure、交点 geometric/associated 区分、隐藏规则（成员/交点/端口按全量；`hideHiddenMembers` 仅过滤绘制）、bounds/extent、`computeFitView`/`worldToScreen`/`screenToWorld`、缺 section 错误、不修改文档。
- `phase4-server.test.js`：通过。覆盖 health `features.researchSections/sectionWorkspace/sectionImpact`；静态资源 `section-geometry.js`、`section-workspace.js`；ResearchSection 保存/读取一致；非法 section（平面/厚度/pinned 悬空/重复 id/mapId 缺失/`spatialMaps[].sections` 非空等）400/422 且文件不变；旧文档无 `researchSections` 兼容；只读 POST 403 且不写文件；覆盖保存生成备份。
- `phase4-smoke.js`：通过，0 异常 / 0 console.error（无头 Edge 软件 WebGL）。临时 data + 随机端口 + 临时 Edge profile，预置 10 节点/11 关系/9 已放置（1 隐藏）/1 未放置；覆盖：初始 2D/标题品牌；弹窗新建截面 A（预设 XY、校验错误提示、归一化/右手正交基、pinned 搜索勾选）；新建真正相交的截面 B（XZ 平面 y=0）；移动截面 origin 不改节点坐标且成员/交点重算、撤销恢复；通过节点面板将 n3/n4/n5/n10 关联到截面（n4 投影、n5 关联交点、n10 未放置关联）；3D 平面/几何成员环/pinned 虚线投影/交点徽标计数；Workspace A 成员/几何/关联/内部关系/外部端口/点击端口信息/在 3D 中定位目标/邻域/结构边开关/搜索定位；切换 Workspace B（关联成员与关联交点）；空截面空状态；删除空截面保留节点/位置/关系；全局布局预览显示 sectionImpact（成员/交点变化、确认按钮文案）、取消不变、防篡改（`applyPreview` 拒绝伪造 impact）、确认应用只改 `nodePositions` 且 sections/pinned 不变、成员/交点重算、撤销/重做；初始化布局返回/提示 impact 且 pinned 保留；保存 rev2 刷新持久化；`?readonly=1` 浏览 3D/Workspace/布局预览可用，截面编辑/应用/保存禁用且拒绝；生成 19..28 十张截图。
- 旧 v3 测试：`OneNoteMindMap/tests/*.test.js` 23 个文件仍全部通过（未修改任何旧测试/旧代码）。

---

## 8. 与旧 v3 的隔离

- 不修改、不依赖旧 `web/`、`tests/`、`tools/`、`src/`、`docs/`（v4 任务仅在 `docs/` 新增 `V4-PHASE1-NOTES.md`、`V4-PHASE2-NOTES.md`、`V4-PHASE3-NOTES.md`、`V4-PHASE4-NOTES.md`）、旧 README/说明书/zip、C#/exe。
- 不读写旧 `data/knowledge.json` 与旧 `data/backups/`；v4 默认数据目录为 `data/v4/`。
- 不调用 OneNote COM/旧 HTTP API（旧 48716）；不自动导入任何旧数据/OneNote 页面。
- 旧 v3 应用冻结；v4 是独立新应用。

---

## 9. 已知限制

- 画布节点位置自动分配较简单（父节点右侧、子节点向下排列）；节点多了需要手动拖拽或后续自动布局（Phase 3+）。提供「适应视图」。
- 折叠状态只在当前页面内存中，刷新后全部展开（隐藏状态持久化在 `hiddenNodeIds`）。
- 新建节点/拖拽后不自动避让重叠；无标签自动避让。
- 资源文件 Phase 2 支持 TXT/Markdown/raster 图片内嵌预览、系统程序打开、缺失检查与重新定位、托管复制与待清理；PDF 不内嵌（交系统程序），SVG 不内嵌；不支持选择文件夹（picker 仅选文件）、不支持拖拽上传/浏览器直接上传文件到托管目录；不支持 managed 转回 linked（仅 linked→managed 或 managed 重新定位为 managed）。
- 托管复制在新资源弹窗保存时已写盘，但 knowledge 仍需点击「保存」才持久化资源记录；若放弃未保存修改，可能留下未被引用的 `data/v4/files/<resourceId>/` 副本（不自动清理；可手动删除或后续版本增加孤儿清理）。
- 删除 managed 资源后撤销（Ctrl+Z）会恢复资源记录与关联，但不会自动重建已清理的托管副本；清理操作不可撤销。
- 文件选择依赖 Windows PowerShell/桌面会话；无桌面/禁用时返回 `picker-unavailable`，可手动填写绝对路径。
- 打开文件/文件夹/URL 依赖系统默认关联程序；`--dry-open` 仅用于测试/演示。
- 无自动保存；关闭/刷新前未保存修改会丢失（界面状态栏显示「未保存的修改」；`beforeunload` 提示未实现）。
- 无冲突合并：`409` 后只能重新加载服务器数据（本地未保存修改会丢弃，重新加载前有确认）。
- 备份不自动清理；恢复需手动复制备份文件（见 §2）。
- 无多标签页并发协同锁；依赖 `baseRevision` 防止静默覆盖。
- 单用户本地工具，无认证；仅监听 `127.0.0.1`。
- Phase 3 3D：相机/过滤/邻域深度/标签开关是视图状态，不持久化（刷新后重置，不标 dirty）；`camera` 字段保留但不写入；3D 只渲染 `spatialMaps[0]`（多 map 数据可保存但无切换 UI）；3D 手动编辑在 Phase 5A 起支持 3D 直接拖动（侧栏数值输入仍保留并同步）；布局权重只在引擎 API 可配置（UI 使用默认权重 + seed + includeManual + hops），权重/参数非法时引擎拒绝并回滚；`maxNodes` 默认 1000（可配至 5000），更大规模需后续分块/WebWorker/LOD；优化是启发式局部搜索，不保证全局最优，`energy` 只在同场景同权重下前后可比；碰撞数使用 `collisionRadius` 阈值；manual 被显式允许移动后输出 `mode:'auto'`；布局引擎不改 `updatedAt/revision`（保存时由服务器更新 `savedAt/revision`）；WebGL 依赖浏览器/显卡/SwiftShader，不可用时 3D 降级但 2D 全部可用；无头 smoke 使用软件 WebGL（`--use-angle=swiftshader --enable-unsafe-swiftshader`），真实 GPU 环境视觉可能略有差异；3D 标签避让是贪心矩形近似，密集场景会隐藏部分标签（可开关或旋转/缩放到稀疏视角）。
- Phase 4 截面：`extent` 为半宽/半高，仅控制 3D 平面与 Workspace 显示范围，**不参与几何成员判定**；几何成员/交点/端口按全量节点计算，2D 隐藏只影响绘制；Workspace 成员只包含已放置节点（unplaced pinned 单列、不投影）；关联交点定义为「非几何交点、属于 ≥2 截面且至少 1 个截面为 pinned 非几何」，不把全部多成员都算作几何交点；`sectionImpact` 只返回有变化的 section，限额 500 截面/5000 节点；初始化布局沿用 Phase 3 直接应用（不弹预览）但返回/提示 `sectionImpact`，局部/全局必须预览确认；Section 不进入布局优化目标；截面投影固定公式，无 2D 手动摆放；3D 只使用 `spatialMaps[0]`（多 map 的截面无切换 UI）；截面平面通过数值/预设编辑，无 3D 拖拽平面；pinned 只做投影/虚线，不改真实 3D 坐标。

---

## 10. 后续（Phase 5+）建议

- **截面增强**：截面 2D 投影内手动布局/标注（当前公式固定、只读投影）；3D 拖拽移动/旋转平面；多 `spatialMaps` 截面切换；Section-aware 布局（仅在未来显式设计并仍保留影响确认）；交点历史/差异对比；截面导出图片/报告。
- **OneNote 可选连接器**：独立模块读取 `onenote-page` 资源并打开/一次性导入；不进入核心启动/保存路径，不自动写回。
- **内部空间/标签**：可在 `settings` 或独立 `internalSpaces[]` 增加轻量分组；规则始终不隐藏节点；3D 中可按内部空间着色/分层。
- **3D 增强**：3D 拖拽编辑（带锁定/碰撞/撤销）；相机/过滤持久化；多 `spatialMaps` 切换；权重/高级参数 UI；大场景分块/WebWorker/LOD/实例化渲染；3D 关系标签高级避让；选中节点局部聚焦动画。
- **布局增强**：更多布局模式（分层/力导向/径向）、布局前后对比动画、批量锁定/解锁、手动微调后局部重排、增量优化。
- **历史/事务**：当前撤销为前端内存栈；后续可把事务/备份索引纳入服务端，支持恢复指定备份与操作日志。
- **文件增强**：PDF 内嵌阅读/文本索引/缩略图缓存；孤儿托管副本清理；拖拽/批量上传到托管目录；资源去重（hash）；managed 转回 linked。

---

## 11. Phase 5A · 3D 直接编辑与编辑便利性

Phase 5A 只改前端（`v4/web/` 与 `v4/tests/`、截图、文档），不改数据协议/服务端 API，不触碰旧 v3 / OneNote / 真实 `data/v4`。所有 3D 编辑只写 `spatialMaps[0].nodePositions[nodeId]`（节点拖动）或 `researchSections[].plane`（截面移动/旋转），不改节点内容/父子/关系/资源/2D 布局/`spatialMaps[0].sections`（始终 `[]`）/pinned 列表；不自动保存，显式保存才落盘；一次拖动只产生一个撤销条目。

### 11.1 3D 编辑工具栏与 HUD（仅 3D 显示）

- 位置：3D 视图左上 `#editToolbar`，右上 `#editHud`；2D / Workspace 中隐藏。只读模式（`?readonly=1` 或服务 `--readonly`）仅「浏览」可用，其余工具/约束/吸附/锁定按钮禁用并提示；WebGL/Three.js 不可用时工具栏与 HUD 隐藏，仅显示 `#webglFallback` 降级原因，2D 正常。
- 工具：`浏览`（默认；相机旋转/平移/缩放/选择，不改数据）、`移动节点`、`移动截面`、`旋转截面`。
- 约束平面（`#editConstraint`）：`XY 地面（保持 Z）`（默认）、`视图/屏幕平面`（相机朝向）、`XZ 垂直（保持 Y）`、`YZ 垂直（保持 X）`、`沿法向（仅移动截面）`。节点拖动时按住 `Shift` 强制沿 Z 轴；移动截面时按住 `Shift` 沿截面法向。
- 吸附步长（`#editSnap`）：`0.25`（默认）/ `0.5` / `1` / `关`。平面约束对约束后的目标坐标生效（XY 只吸附 X/Y 并保持 Z 精确不变；视图平面吸附 XYZ）；沿法向移动对偏移量吸附；Shift+Z 对目标 Z 坐标吸附。
- 角度吸附（`#editAngleSnap`）：`15°`（默认）/ `45°` / `关`。
- 快捷按钮：`#btnEditLock` 锁定/解锁选中节点（进撤销；锁定节点不可拖动；`status=locked`，解锁保留 `mode` 并恢复 `status=placed`）；`#btnEditFocus` 聚焦选中节点/截面。
- HUD：当前工具、约束、吸附步长、角度吸附、选中对象（节点坐标/mode/锁定或截面 origin/法向/厚度）、工具操作提示、拖动实时值（节点 x/y/z/Δ/约束；截面 origin/沿法向距离/厚度；旋转角度/法向）、悬停提示（锁定提示「已锁定，先解锁」/手柄说明）。拖动中侧栏节点坐标输入框实时同步，截面列表成员/交点计数实时重算；拖动结束侧栏与截面编辑弹窗数值同步。

### 11.2 节点拖动（移动节点工具）

- 按住节点球体或标签拖动（3D 标签可拖）；pointermove 由 rAF 节流计算并实时更新 3D 节点位置、HUD、侧栏输入框；截面几何成员/交点/标记按预览文档实时重算（`refreshSectionsFromDoc`，不重建全部节点/边）。
- 松开时仅提交一次：一次拖动 = 一个撤销条目（`history.push(beforeDoc)`、清空 `future`）；拖动成功后节点 `mode=manual`、`status=placed`、`locked=false`。`Esc` / `pointercancel` / 窗口失焦取消拖动：恢复拖动前文档与 dirty 状态，不写历史；点击（位移 < 3px）视为选择而非拖动。失败/无效操作不写。
- 锁定节点：光标 `not-allowed` + HUD 提示 + 拖动被拒绝并 toast「已锁定，先解锁」，不产生历史；未放置节点不可拖。
- 拖动结束后若节点未被选中则自动选中；2D 坐标/节点内容/父子/关系/资源/截面定义/pinned 均逐字节不变。

### 11.3 截面直接编辑（移动截面 / 旋转截面）

- 选择：点击 3D 平面/标签或侧栏截面列表行选中（选中平面高亮 + 标签高亮）；截面编辑工具下仅选中截面的标签可拦截指针，避免遮挡节点/手柄。
- 移动截面：选中后显示中心手柄（金色球）与法向箭头（金色线+锥+尖端拾取球）；拖中心手柄/平面本体在约束平面内移动 `origin`，拖法向箭头或按住 `Shift` 沿法向移动；只改 `plane.origin`，`normal/basisU/basisV/thickness/extent` 与右手系保持不变；不移动任何节点、不改 pinned；成员/交点实时重算；HUD 实时显示 origin/沿法向距离/厚度。平面内 XY 移动不改变平面方程（成员/交点数学上不变，仍按新文档重算）；沿法向移动/旋转会改变成员与交点。
- 旋转截面：选中后显示三个旋转环（半径 1.5）：金色=绕法向 roll，蓝色=绕 `basisU` 倾斜，粉色=绕 `basisV` 倾斜；围绕 `origin` 旋转，Rodrigues 旋转后正交化并强制 `V = N × U` 保证单位/正交/右手系 `U × V = N`；角度按吸附步长（15°/45°/关）对拖动角度增量吸附；HUD 显示角度与法向；非法/退化平面（模型或 `sectionGeometry.validatePlane` 拒绝）被忽略并保持上一个有效平面；不移动节点、不改 pinned；`origin/thickness/extent` 不变。
- 取消/撤销：拖动中 `Esc` 恢复拖动前截面且不写历史；一次拖动一个撤销条目；`Ctrl+Z/Ctrl+Y` 与节点拖动一致；取消/异常不写。
- 侧栏数值面板保留（节点 3D 坐标输入、截面编辑弹窗 origin/normal/thickness/pinned），拖动结束同步显示最新值。

### 11.4 快捷键（3D、非输入框/下拉聚焦、无弹窗/Workspace 时）

| 键 | 行为 |
|---|---|
| `V` | 浏览工具（不修改数据） |
| `M` | 移动节点工具 |
| `S` | 移动截面工具 |
| `E` | 旋转截面工具 |
| `F` | 聚焦选中节点（优先）或选中截面 |
| `Esc` | 拖动中：取消拖动并恢复原值（不写历史）；未拖动：退出当前工具到浏览；已在浏览：取消节点/截面选中；有弹窗时只关闭弹窗 |
| `Ctrl+Z` / `Ctrl+Y` | 撤销 / 重做（沿用；拖动中不触发） |
| 方向键（仅移动节点工具） | 按当前吸附步长 nudge 选中节点 X/Y（吸附关时用 0.25）；`Shift+↑/↓` 或 `PageUp/PageDown` 调整 Z；每次一个撤销条目 |
| `Ctrl+S` | 显式保存（沿用；不自动保存） |

输入框/下拉/文本域聚焦时字母快捷键不生效；任意弹窗、Workspace、右键菜单打开时不切换工具/不 nudge；只读模式拒绝进入非浏览工具并提示。

### 11.5 模块与测试

- 新增纯辅助模块 `v4/web/spatial-edit.js`（UMD，可 Node 测试，无 Three/DOM 依赖）：向量、吸附（步长/角度）、约束平面、射线-平面求交、轴约束最近点、`beginPlaneDrag/updatePlaneDrag`、`beginAxisDrag/updateAxisDrag`、`moveSectionOrigin/translateSectionPlane`、`rotateVector/orthonormalizeBasis/rotateSectionPlane`（保右手系、拒绝退化）、`ringAngleFromRay`、`sectionHandles`（中心/法向/三环）、`canEdit/canDragNode/canDragSection` 守卫、`createDragTransaction`（preview/commit/cancel/fail，一次拖动最多一个历史条目）。
- 修改：`v4/web/spatial3d.js`（编辑工具分支、手柄渲染与拾取、节点/截面拖动、rAF 节流、实时 `refreshSectionsFromDoc`、光标/HUD 回调、选中截面高亮）、`v4/web/app.js`（编辑状态、事务与历史、工具栏/HUD/快捷键、锁定/聚焦/nudge、只读/WebGL 降级、`window.__v4` 调试接口）、`v4/web/index.html`、`v4/web/styles.css`；未改 `model.js` / `section-geometry.js` / `spatial-layout.js` / `server.js` 数据逻辑。
- Node 单测 `v4/tests/phase5a-edit.test.js`：通过（197 checks）。覆盖吸附/角度吸附、射线-平面、约束平面、平面/轴拖动（含负值/边界/平行拒绝）、锁定/只读/未放置/错误工具守卫、截面移动（朝向/厚度/extent 不变、原对象不被修改）、截面旋转（roll/tilt U/tilt V/组合、单位/正交/右手系、退化拒绝）、旋转环角度一致性、手柄位置、拖动事务（预览不入历史/一次提交一个条目/取消无历史/失败/抛异常不写/无预览不写）、节点拖动集成（`mode=manual`、2D/关系/节点/截面/pinned 逐字节不变、仅目标节点位置变化、`spatialMaps[0].sections=[]`）、截面移动/旋转集成（几何成员/交点重算、节点逐字节不变、pinned 不升级、非法平面拒绝）、锁定拒绝移动、快捷键元数据。
- 浏览器 smoke `v4/tests/phase5a-smoke.js`：通过，0 异常 / 0 console.error（无头 Edge + 临时 data + 随机端口 + 临时 Edge profile；真实 CDP `Input.dispatchMouseEvent` 指针拖动，非仅调用 JS）。覆盖：2D 工具栏隐藏、3D 工具栏/HUD 显示、`M` 快捷键、真实鼠标拖动 n1（rAF 实时 HUD/侧栏/3D、吸附 0.25、XY 保 Z、一次拖动一个撤销、2D 布局/节点/关系/资源/截面逐字节不变、几何/交点重算、pinned 不变、撤销/重做）、`Shift` 沿 Z 拖动、视图平面约束、吸附关闭、`Esc` 取消（恢复原值/dirty、不写历史）、工具栏快捷锁定→`not-allowed` 悬停与提示→拖动被拒→toast→解锁、方向键 nudge（XY/Shift+Z）、输入框/弹窗快捷键守卫、3D 截面标签点击选中 + 侧栏列表选中、真实拖动中心手柄移动截面（实时 HUD/侧栏、朝向不变、节点逐字节不变、pinned 不变、撤销/重做）、截面编辑弹窗数值同步、真实拖动法向箭头（沿法向 +1.0、成员/交点变化、节点不变、pinned 不变）、截面拖动 `Esc` 取消、旋转环手柄显示、真实拖动金色 roll 环 90°、真实拖动蓝色倾斜环 45°（右手系、`validatePlane`、节点逐字节不变、pinned 不变）、角度吸附 45°（拖 50°→45°）、`Esc` 退出工具/取消选中、`F` 聚焦、无自动保存（拖动后服务端 revision 不变）→显式保存→刷新恢复、Workspace/布局预览（sectionImpact）兼容、`?readonly=1` 工具禁用/拖动无效/相机仍可旋转/保存禁用、`?nowebgl=1` 工具栏/HUD 隐藏与降级提示/2D 正常；生成 29..38 十张新截图。
- 回归：Phase 1 `browser-smoke.js`、Phase 2 `phase2-smoke.js`、Phase 3 `phase3-smoke.js`、Phase 4 `phase4-smoke.js` 均通过（0 异常/0 console.error）；Phase 1–4 全部 Node 测试通过；旧 v3 23 个测试仍通过（未修改旧 v3 文件/测试）。未修改旧 Phase 3/4 smoke 文件。

### 11.6 截图（`v4/screenshots/`）

`29-3d-edit-toolbar.png`、`30-node-drag-hud.png`、`31-node-locked-blocked.png`、`32-node-shift-z-constraint.png`、`33-section-move-drag.png`、`34-section-moved-geometry.png`、`35-section-rotate-handles.png`、`36-section-rotate-drag.png`、`37-readonly-edit-toolbar.png`、`38-webgl-fallback-edit-hidden.png`。

### 11.7 Phase 5A 未做 / 限制

- 未做多选一起拖动、独立 X/Y/Z 轴箭头手柄（节点用约束平面 + `Shift` Z；截面用中心/法向箭头 + 三旋转环）、3D 右键快捷菜单（pinned 关联仍在侧栏节点面板/截面弹窗操作；快捷锁定/聚焦已在 3D 工具栏与侧栏提供）。
- 拖动中边/关系线不逐帧重建（节点位置/标签/截面/交点实时，边在松开提交时重建）；大场景（数百节点）拖动性能未专门优化。
- 旋转角度拖动为单次 ±180° 增量（不累计多圈）；旋转/移动的非法/退化输入被拒绝，不提供错误详情面板（toast + Node 测试覆盖）。
- 3D 拖动仅作用于 `spatialMaps[0]`；多 map 切换仍未实现；相机不持久化；不自动保存；仍无多选/框选/复制粘贴 3D 位置。
- 真实 `data/v4/` 由用户运行实例使用；所有测试/本 smoke 仅使用系统临时目录数据并清理，不读写真实数据。

---

## 补充修复：浏览器原生右键菜单（2026-12-26）

- 问题：在 2D 画布空白、侧栏、3D 侧栏/面板上右键，会弹出 Chromium 浏览器自带的右键菜单。
- 原因：此前只在 2D 节点卡片和 3D canvas 上 `preventDefault()`，没有页面级统一拦截。
- 修复（`v4/web/app.js`）：在 `document` 的 `contextmenu` 上统一 `preventDefault()`；2D 节点卡片仍打开应用自定义菜单；`input` / `textarea` / `contenteditable` 保留浏览器原生编辑菜单（复制/粘贴/输入法撤销），这是有意保留的。
- 验证：`v4/tests/context-menu-smoke.js`（无头 Edge + 临时 data/随机端口）通过：2D 空白、2D 节点、输入框、3D canvas、3D 侧栏、textarea 六种目标；`browser-smoke.js` 与 `phase5a-smoke.js` 回归通过；旧 v3 23 测试通过；真实 `data/v4` 哈希不变。
- 说明：真实 v4 窗口需刷新（Ctrl+R 或关闭重开）才会加载新脚本；刷新前未保存的修改会丢失，请先保存（Ctrl+S）。

---

## 12. Phase 5B：PDF 离线阅读 / 文本抽取 / 内容索引与搜索 / 缩略图缓存

详见 `docs/V4-PHASE5B-NOTES.md`。

- **本地 PDF.js**：`v4/web/vendor/pdfjs/` vendored `pdfjs-dist@3.11.174` legacy UMD（`pdf.min.js` 377,116 B、`pdf.worker.min.js` 1,133,660 B、`cmaps/` 169 文件 1,167,747 B、`standard_fonts/` 16 文件 780,306 B、`LICENSE` Apache-2.0，合计 3,469,003 B）。懒加载、本地 worker、`isEvalSupported:false`、无 CDN/外网、不执行 PDF JS、不自动打开链接。
- **阅读器**：资源库/节点资源「预览」→「在应用内阅读」、资源库「阅读」、内容命中点击；canvas 单页渲染（DPR 适配）、翻页/跳页/缩放/适合宽度/适合页面、页面缩略图侧栏、加载取消、损坏/缺失/加密/超大/页数超限/扫描件提示、保留「用系统程序打开」、Esc 关闭并销毁文档/worker。
- **服务端新增**：`GET /api/resources/pdf?id=`；`GET/POST /api/text-index`、`POST /api/text-index/clear`；`GET/POST /api/resources/thumbnail`、`POST /api/cache/thumbnails/clear`；新增 `--max-pdf-bytes`。索引缓存 `<data>/index/text-index.json`、缩略图缓存 `<data>/cache/thumbnails/<id>.png|.json`，均独立于 knowledge/备份，原子写、校验、只读 403、大小上限、路径守卫。
- **文本抽取/索引**：`txt`/`markdown`/`pdf`（PDF.js 逐页 `getTextContent()`，无 OCR）；侧栏「内容索引」面板：更新/重建/取消/清空、进度、资源/页/字符/大小/时间统计、缺失/错误/截断列表；仅用户点击时写缓存；增量跳过未变资源，文件变化/缺失/恢复自动过期重算；只读可搜索已有索引、不可更新/清空。
- **搜索**：保留节点/资源标题命中，新增「内容命中」分组（资源标题、PDF 页码/文本、安全高亮片段）；大小写不敏感、中文子串、多词同页 AND、特殊字符按字面量、上限 50；点击 PDF 跳页、TXT/MD 打开预览并高亮；无索引/损坏/只读提示；不写数据。
- **缩略图**：阅读器首屏渲染后自动缓存首页缩略图（220px PNG）；资源库展示缓存缩略图/占位，提供「生成缩略图」与「清理缩略图缓存」；文件 size/mtime/locatorPath 变化自动失效并可重生成；只读不写缓存。
- **模块**：新增 `v4/web/text-index.js`（UMD 纯模块）、`v4/web/pdf-reader.js`、`v4/web/vendor/pdfjs/*`；修改 `v4/server.js`、`v4/web/app.js`、`v4/web/index.html`、`v4/web/styles.css`；未改 `model.js`/旧 v3/启动器。
- **测试**：`v4/tests/phase5b-pdf-index.test.js`（28 checks 通过）；`v4/tests/phase5b-smoke.js` 通过（0 console.error/0 异常/0 外部请求，截图 39..53）；Phase 1–5A Node 测试与 6 个旧浏览器 smoke 回归通过；旧 v3 23 测试通过；真实 `data/v4` 与旧 v3 哈希前后一致。
- **限制**：无 OCR/PDF 编辑/批注/语义搜索；加密 PDF 不支持应用内输入密码（引导系统程序打开）；阅读器单页非连续滚动；页面缩略图侧栏仅前 40 页且不落盘；只读不建内存索引；不自动清理孤儿缓存文件。

---

## 13. Phase 5C：OneNote 可选只读连接器 / 关系过滤 / 路径探索 / 轻美化

详见 `docs/V4-PHASE5C-NOTES.md`。

- **OneNote 可选只读连接器**：顶栏「OneNote（可选）」→ 面板（只读浏览、按需预览、在 OneNote 中打开、一次性导入为新节点、仅引用到当前选中节点）。固定脚本 `v4/connectors/onenote.ps1` + 服务端模块 `v4/onenote-connector.js`；仅用 `GetHierarchy` / `GetPageContent` / `NavigateTo`，不写回、不移动/改名/删除、不自动同步/导入；启动/加载知识库不调用 COM，仅用户打开面板或点击操作时调用；页面 HTML 在服务端转为安全纯文本（去脚本/样式/iframe/事件/远程图片，图片 `[图片]` 占位，长度上限）；目录过滤回收站、校验/限制数量。导入创建顶层新节点（`mapParentId:null`，快照内容 `plain`）+ `onenote-page` linked 资源 + 主资源关联，单撤销项、不自动保存、不改已有节点/父级；仅引用不新建节点、不改父级/内容；只读模式禁用导入/引用，仍可浏览/预览/打开。支持 `--disable-onenote`、`--onenote-mock <json>` / `V4_DISABLE_ONENOTE=1` / `V4_ONENOTE_MOCK` 与 `createV4Server({ onenoteConnector|onenoteMock })` 测试注入；不可用/禁用/超时/失败均返回明确 `available:false` + 原因，不弹错、不循环重试、不影响其它功能。
- **服务端新增**：`GET /api/onenote/status`、`GET /api/onenote/hierarchy`、`GET /api/onenote/page?id=`、`POST /api/onenote/open`；`/api/health.features` 新增 `onenote`、`relationFilter`、`pathExplorer`。全部只读、不写 knowledge/备份/索引/缓存；status 短缓存（默认 15s）；pageId 双端白名单校验；spawn 参数数组传参（不拼命令）；超时 15s、stdout 上限 4 MB。
- **关系过滤（2D / 3D 共用）**：侧栏「关系过滤」面板，9 类逻辑关系类型 + 当前数据中出现的 `layer` + 逻辑关系层开关 + 全选/全不选/默认全部 + 状态文本（显示/隐藏计数）；3D 原 `#sp3RelTypes` / `#sp3ShowRelations` 双向同步；仅视图状态，不写数据、不进撤销、不标脏、只读可用；修改过滤清除路径结果并提示；2D 父子树边属于结构层不受类型/layer 过滤影响；节点关系计数在过滤时显示 `关系 显示/总数`。
- **路径探索**：侧栏「路径探索」面板；纯模块 `v4/web/path-utils.js`（BFS 最短 + 有界 DFS 备选简单路径，不重复节点、按跳数升序、确定性、最多 5 条、扩展次数上限 50,000）；支持有向/无向、最多 1–8 跳（默认 6）、含结构父子边（`struct:<childId>`）、忽略关系过滤（默认尊重过滤）、起点/终点下拉与「选中节点设为起点/终点」、交换、清除；结果列表点击切换高亮；2D 高亮路径节点/关系边/结构边并淡化其余；3D 模型 `pathHighlight` 高亮路径节点/关系/结构边并淡化其余（被过滤但路径使用的关系边通过 `keepRelationIds` 保持可见）；只读可用、不写数据、不标脏。
- **轻美化**：`styles.css` 末尾追加 CSS 变量、焦点态、细滚动条、按钮/输入过渡、面板/模态/节点卡片/3D 标签微调与新面板/OneNote 模态样式、窄屏与 `prefers-reduced-motion` 适配；旧控件 id/文字/按钮顺序/DOM 位置不变（新面板追加在侧栏末尾）。
- **模块/文件**：新增 `v4/web/path-utils.js`、`v4/onenote-connector.js`、`v4/connectors/onenote.ps1`、`v4/tests/phase5c-path.test.js`、`v4/tests/phase5c-onenote.test.js`、`v4/tests/phase5c-smoke.js`、`docs/V4-PHASE5C-NOTES.md`；修改 `v4/server.js`、`v4/web/app.js`、`v4/web/index.html`、`v4/web/styles.css`、`v4/web/spatial-scene.js`、`v4/web/spatial3d.js`、`v4/README.md`。未改 `model.js`、旧 v3、启动器、Phase 5B PDF/索引/缩略图行为。
- **测试**：`phase5c-path.test.js`（20 checks）、`phase5c-onenote.test.js`（26 checks）通过；`phase5c-smoke.js` 通过（0 console.error/0 异常/0 外部请求，截图 54..62）；Phase 1–5B 全部 v4 Node 测试通过；旧 7 个浏览器 smoke 回归通过；旧 v3 23 测试通过；真实 `data/v4` 与旧 v3 哈希前后一致；`%TEMP%\v4-*` 已清理。
- **限制**：真实 OneNote COM 需本机安装 OneNote 桌面版与 PowerShell（本阶段以 mock/注入 runner 验证，未在真实 OneNote 上调用 COM）；快照为纯文本（图片占位、无 OCR/富文本/手写）；不自动同步/更新已导入内容；超大图路径受扩展上限保护；layer 列表来自当前数据实际出现的 `layer` 值（未设置归为 `logic`）。

---

## 14. Phase 5D：过程（Processes）一等对象 + 2D/3D 可视化 + 500/1000 节点性能

详见 `docs/V4-PHASE5D-NOTES.md`。

- **过程模型**：`processes[]` 一等对象（非节点/非关系）：`id/name/type/status/inputs[{nodeId,role?}]/outputs[...]/note/evidence[]/createdAt/updatedAt`；类型 `deduction|experiment|synthesis|causal|other`，状态 `draft|active|supported|refuted|archived`；同侧端口 nodeId 唯一、同节点可同时输入/输出、`addProcess` 至少 1 端口、`updateProcess` 允许清空到 0 端口（删除节点清理端口后空过程保留并警告）；ID 与节点/关系冲突拒绝；旧 `{id,name}` 兼容；校验/CRUD/位置纯函数在 `model.js`，不自动生成 relations、不改节点/父级/资源/截面/`spatialMaps`、不参与搜索/路径/布局/Section/Workspace。
- **2D**：顶栏「过程」按钮 + 侧栏过程面板（列表/详情/新建/编辑/删除/显示开关/派生连线开关/统计/警告）；画布过程卡片（菱形图标、类型色、状态 chip、端口摘要）与派生连线（输入蓝虚线、输出琥珀实线，独立于关系过滤）；弹窗编辑名称/类型/状态/备注/证据（每行文本或 `{...}` 对象）/输入输出端口（搜索+角色+⇄ 换侧+移除）、保存前模型预校验并 inline 报错、单撤销项；拖拽卡片写 `layouts[0].processes`（不改节点布局/3D）；未手动放置按端口节点质心自动定位（单端口向上偏移显示防遮挡）；只读禁用编辑/拖拽/删除。
- **3D**：八面体过程标记（类型色）+ 输入蓝虚线/输出琥珀实线 + `.process-label3d` 标签，位于已放置可见端口节点质心（只读，不写 `SpatialMap`）；可点击选择并与 2D 同步；端口节点标签高亮；3D 面板「过程层」开关；无已放置端口不绘制并在面板提示；3D 编辑工具忽略过程、不参与节点邻域/过滤/布局。
- **性能模式**：`perfModeFor` 自动阈值（节点 > 300 或关系 > 600 或过程 > 100）进入 compact，可手动 自动/详细/性能；仅视图状态不写数据；顶栏性能徽标 + 侧栏统计/原因/耗时；compact 2D 省略摘要/徽章/关系标签并去重阴影/背景点阵；compact 3D 节点用单 `InstancedMesh`（低多边形、逐实例颜色、单选中环）、关系/结构边按类型合批 `LineSegments`、共享几何、标签上限 36/80、邻域缓存；3D 按需渲染（仅变化时渲染）+ 画布预尺寸（避免首次切 3D 重分配停顿）。
- **2D 优化**：节点/边渲染缓存（文档+可见+过滤+性能签名不变时仅更新 class，选择/过滤不重建整图）；O(N+R) 预计算；SVG 边字符串批量构建；路径下拉/详情缓存；compact 视觉精简。
- **实测（无头 Edge + SwiftShader，临时 data + 合成数据）**：500 节点 2D `loadMs` 271ms（多次 162–271ms，目标 ≤5s）；选择 437ms、过滤 1.15s、路径 1.01s；500 节点 3D 应用侧首帧 2.5–3.1s（目标 ≤8s；无头合成器另加数秒帧延迟，已单列）、orbit/选择 368ms/过滤 1.23s；compact 3D 497 节点/988 边 = 49 draw calls、28,188 三角形、7 着色程序；1000 节点 2D `loadMs` 391ms、1000 卡片/2000 边、compact 徽标与提示、手动详细 1.73s 可切回；0 console.error/异常/外网，dirty 保持 false。
- **模块/文件**：新增 `v4/web/process-utils.js`、`v4/tests/phase5d-process.test.js`、`phase5d-perf.test.js`、`phase5d-fixture.js`、`phase5d-smoke.js`、`docs/V4-PHASE5D-NOTES.md`；修改 `v4/web/model.js`、`v4/web/app.js`、`v4/web/spatial3d.js`、`v4/web/index.html`、`v4/web/styles.css`、`v4/README.md`；未改 `server.js`、`spatial-scene.js`、`spatial-edit.js`、`path-utils.js`、OneNote connector、旧 v3、启动器、Phase 5B 行为。
- **测试/回归**：`phase5d-process.test.js`（17 checks）、`phase5d-perf.test.js`（19 checks）通过；`phase5d-smoke.js` 通过（0 console.error/异常/外网，截图 63–70 + 63b）；v4 全部 20 个 Node 测试通过；旧 8 个浏览器 smoke（browser/phase2/phase3/phase4/context-menu/phase5a/phase5b/phase5c）通过；旧 v3 23 测试通过；真实 `data/v4`、备份与旧 v3 哈希前后一致；`%TEMP%\v4-*` 已清理。
- **限制**：过程不进 Section/Workspace/路径/搜索分组/自动推导；3D 位置只读质心不可拖拽；多 SpatialMap 留待 5E；1000 节点未做 3D 专项优化/验收；无头 SwiftShader 帧延迟不代表真实 GPU；compact 3D 为平涂低多边形+合批线段（详细模式保留原渲染）；不自动保存；只读仅浏览。

---

## 15. Phase 5E：多 SpatialMap 与空间视图（Multiple Spatial Maps / Views）

详见 `docs/V4-PHASE5E-NOTES.md`。

- **多 map 数据**：`knowledge.spatialMaps[]` 可含多个独立空间（`id/name/coordinateSystem/nodePositions/sections[]/camera`）；`researchSections[]` 顶层用 `mapId` 绑定所属空间。旧文档（0/1 个 map、无 mapId 的旧截面、旧 `{id,name}`）继续兼容，默认 `map-main`/首 map。`activeMapId` 是纯视图状态（不写 knowledge、不标脏、不自动保存）；刷新/重启默认回到第一个 map。
- **模型 API**：`spatialMapOf(doc,mapId)`、`resolveActiveMapId`、`createSpatialMap`（空白空间，不复制坐标）、`renameSpatialMap`、`duplicateSpatialMap`（深拷贝坐标/相机/绑定截面并生成新截面 id + 新 mapId）、`deleteSpatialMap`（禁止删最后一个；同时删除其绑定截面；不删节点/关系/过程/资源/其它 map；可撤销）；`setSpatialPosition/Locked/Mode` 支持 mapId；`validateKnowledge` 校验全部 map 与 `section.mapId`。
- **3D 视图**：侧栏「空间管理（多 SpatialMap）」区块（下拉 + 新建/重命名/复制当前/删除 + 摘要 + 全部 map 列表可点击切换 + 说明）位于 3D 侧栏末尾；3D 画布左上工具栏下方有快捷切换栏（下拉 + 管理按钮）。切换只重建 3D：节点/关系/结构边/截面/标签/交点/过程锚点/编辑句柄/统计/未放置/邻域/相机（有合法 `camera` 则恢复，否则 reset/fit）均按 active map；空空间显示提示与「初始化当前空间布局」（不自动初始化）；切换/删除/新建时安全取消 3D 拖动、关闭布局预览/截面弹窗/map 弹窗/Workspace 并清除失效选中；只读可切换浏览、不可管理/初始化/编辑。
- **截面 / Workspace / 布局**：截面面板/节点截面/交点/Workspace/关系端口目标/布局预览与 `sectionImpact` 全部只针对 active map 的截面与坐标；跨 map 截面不产生交点；截面弹窗新增「所属空间」选择（新建默认 active，编辑可改绑，校验存在）；Workspace 只列/打开 active map 截面，切换 map 自动关闭；布局初始化/预览/应用/撤销/重做带 `mapId`，只写目标 map，其它 map 逐字节不变；预览期间切 map 自动取消。
- **2D 不变**：节点/关系/过程/2D 布局/隐藏/过滤/路径/资源/搜索全局共享，不随空间切换改变；2D 模式隐藏空间管理。
- **文件**：修改 `v4/web/model.js`、`spatial-scene.js`、`section-geometry.js`、`section-workspace.js`、`spatial-layout.js`、`process-utils.js`、`spatial3d.js`、`app.js`、`index.html`、`styles.css`、`README.md`；新增 `v4/tests/phase5e-multimap.test.js`、`v4/tests/phase5e-smoke.js`、`docs/V4-PHASE5E-NOTES.md`、截图 `71`–`78`；未改 `server.js`、`spatial-edit.js`、`path-utils.js`、OneNote connector、旧 v3、启动器、Phase 5B/5D 既有行为。
- **测试/回归**：`phase5e-multimap.test.js`（16 checks）通过；`phase5e-smoke.js` 通过（临时 data/端口/profile + 合成数据；0 console.error/异常/外网；截图 71–78）；v4 全部 21 个 Node 测试通过；旧 9 个浏览器 smoke（browser/phase2/phase3/phase4/context-menu/phase5a/phase5b/phase5c/phase5d）通过；旧 v3 23 测试通过；真实 `data/v4`、备份与旧 v3 哈希前后一致；`%TEMP%\v4-*` 与测试进程已清理。
- **限制**：active 不持久化（刷新回首 map）；`camera` 仅读取恢复、不自动回写；2D/过程/搜索/资源全局共享不按 map 分叉；不支持跨 map 交点/合并/传送；Workspace 切换 map 自动关闭；空 map 初始化按现有引擎为全部未放置节点分配；1000 节点×多 map 未做专项基准；不自动保存；只读仅浏览/切换。

---

## Phase 6 节点交互增强（2026-12-27）

- **多选**：`Shift` / `Ctrl`（⌘）+ 点击节点切换；`Shift` + 拖空白框选；`Ctrl+A` 全选当前可见节点；点击空白/`Esc` 清除；底部 `#selectionBar` 显示数量与批量操作。多选后拖任一选中节点为整组 2D 移动（不改父级；一次撤销）；单选拖拽改父级仍保留。
- **复制节点**：`Ctrl+D` / 右键「复制节点」/ 选择条按钮。生成选中节点的副本（标题加「 副本」，同父级、2D 位置 +36），保留内容/类型/颜色/重点，复制资源关联（同一资源引用）及选中节点之间的逻辑关系；不复制外部关系/子节点；副本 3D 未放置；一次撤销。
- **删除**：`Delete` / `Del` 删除选中节点（确认；多节点一次确认/一次撤销）；沿用父子回退、关系/资源关联移除、资源/文件不删规则。
- **右键节点菜单**：新建子/同级、复制节点、添加关系…、编辑已有关系（动态列表，最多 8 条，其余提示到侧栏编辑）、重命名（聚焦侧栏标题）、添加资源、隐藏、删除（Del）。
- **关系编辑**：单击 2D 关系线/关系标签（或右键关系线）打开 `#relationModal`，可改起点/终点/类型/标签/备注、保存或删除；保存/删除走撤销；只读时打开只读；关系视觉有选中高亮。右键节点 →「添加关系…」也可创建（默认选中主节点→下一个节点/选中另一节点）。
- 新增 `tests/phase6-interactions-smoke.js`（无头 Edge + 临时 data/随机端口）：验证 Shift 多选、选择条、整组拖动、Ctrl+D 复制/内部关系、右键菜单、关系弹窗创建/边点击编辑/保存、Delete 快捷键+确认；0 异常。旧 smoke（context-menu / browser / phase5a / phase5e）回归通过。
- 真实数据/旧 v3 未触碰；仍显式保存（Ctrl+S）；新的副本/删除/关系编辑均可撤销；不新增库/外网。

### 关系创建：画布点选（2026-12-27 更新）
- 右键节点 →「添加关系…」进入点选模式：起点节点显示蓝框「关系起点」，顶部提示；再点击另一个节点作为终点。
- 随后打开关系弹窗（起点/终点已预填），确认类型/标签/备注后点「添加关系」；不用在列表里选节点。`Esc` 或点击空白取消；不能选择自身；只读不可进入。
- 单条关系线仍可点击/右键编辑；无逻辑关系时画布顶部显示说明（父子结构线不是逻辑关系）。

### 改父级：画布点选（2026-12-27）
- 右键节点 →「改父级…」进入点选模式：起点节点紫框，点击另一个节点作为新父级；父级立即改变（可撤销、不自动保存）。
- 不能选自己或自己的子孙（防环）；已在该父级下提示；`Esc`/点击空白取消。
- 右键「设为顶层（无父级）」直接移到顶层。侧栏「父节点」下拉与单节点拖到另一个节点上改父级仍保留；多选拖拽只移动、不换父级。

### 右侧栏模块化（2026-12-27）
- 搜索框常驻；新增 `#sidebarTabs` 标签：节点 / 关系 / 路径 / 过程 / 索引 / 性能 / 空间（仅 3D）。一次只显示一个模块面板，其余 `hidden`，不再全部堆叠。
- 2D 选中节点自动切「节点」；进入 3D 自动切「空间」；点击顶栏「过程」切「过程」；索引/性能/关系/路径用标签切换；3D 中选择过程会切「过程」。
- 面板 id/内容/事件保持不变，渲染仍更新隐藏面板；点击节点/关系创建等交互不变。旧 smoke 的 `clickSel` 会先打开目标所属标签再点击（测试辅助）。

---

## 16. Phase 7：触屏操控恢复（2D 双指缩放/平移 + 3D 触屏 + 长按菜单）

详见 `docs/V4-TOUCH-NOTES.md`。

- **CSS**：`#canvasWrap`、`#canvasInner/#nodesLayer/#processLayer/#edges`、节点/过程卡片、`#spatialWrap/#scene3d/#labels3d` 及 3D 标签设置 `touch-action:none`、`-webkit-touch-callout:none`、`user-select:none`；侧栏/模态/菜单/输入控件不禁用触屏滚动；既有 cursor/`#wsCanvas` 规则不变。
- **2D 触屏（Pointer Events `pointerType==='touch'`）**：单指拖空白 pan；单指拖节点/过程沿用原提交/撤销/保存规则（多选整组移动、单选改父级不变）；双指捏合以两指中点缩放（0.35–2.5）并同时平移（`pan = newMid - (startMid - startPan) * ratio`），开始即取消当前拖动/pan/marquee 并恢复卡片视觉，后续手指不误触；抬起一指后剩余手指可继续平移且不跳变；捏合/平移不 dirty、不写 doc、无撤销；tap 节点选中/空白清除；长按节点约 600ms 打开右键菜单（移动/抬起/取消取消；释放不误触菜单项）；按钮/输入框/下拉框/选择条/菜单不被画布捕获。
- **3D 触屏**：浏览模式单指 orbit（沿用左键 yaw/pitch 路径），阈值内轻点仍选节点/过程/截面；双指捏合缩放 `cameraState.radius`（2.5–90）并可同时平移 target，开始即取消 browse `drag`/编辑 `editDrag`（取消不提交），不写 `nodePositions`/`researchSections`、不 dirty、不改 active map；抬起一指不跳变；WebGL 降级不绑定 3D 指针、不报错；pinch 仅 `updateCamera()` 按需 render，不重建场景。
- **只读**：触屏仅允许视图导航与选择，不能拖动节点/过程或写入 3D 编辑。
- **文件**：修改 `v4/web/app.js`、`v4/web/spatial3d.js`、`v4/web/styles.css`、`v4/web/index.html`（帮助触屏说明）、`v4/README.md`；新增 `v4/tests/phase7-touch-smoke.js`、`docs/V4-TOUCH-NOTES.md`；未改 `model.js`、`server.js`、`spatial-edit.js`、OneNote connector、旧 v3、启动器。
- **测试**：`phase7-touch-smoke.js` 使用 CDP `Input.dispatchTouchEvent` 真实触摸 + `pointerType==='touch'` 日志验证上述 2D/3D/长按/只读/降级项（0 console.error/异常/外网，临时 data/端口/profile）；v4 全部 21 个 Node 测试、旧 v3 23 测试、全部旧浏览器 smoke（browser/phase2/phase3/phase4/context-menu/phase5a–5e/phase6）回归通过；真实 `data/v4` 与旧 v3 哈希前后一致。
- **限制**：无 2D 双指旋转、无 3D 双指旋转 orbit、无触屏惯性/双击缩放/长按空白菜单、无笔压感；3D 编辑工具触屏仅保证不乱/不误提交；未在真实触摸屏设备人工实测（以无头 Edge CDP 真实 touch 验证）。
