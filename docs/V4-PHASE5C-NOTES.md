# Knowledge Space v4 · Phase 5C 说明（OneNote 可选只读连接器 / 关系过滤 / 路径探索 / 轻美化）

日期：2026-12-26
范围：v4 独立应用（`v4/`）。未修改旧 v3 任何文件/数据/测试/文档/zip/C#/exe，未改启动器（`KnowledgeSpace.exe`/`v4/launcher`），未改变 Phase 5B 的 PDF/索引/缩略图行为，未新增 npm 运行时依赖，运行时无 CDN/外网/新库。测试只使用 `%TEMP%` 临时数据目录、随机端口、临时 Edge profile 与 mock/fixture，不接触真实 OneNote/COM、真实 PDF 或真实 `data/v4`、旧 v3 数据。

---

## 1. OneNote 可选只读连接器

### 1.1 定位与安全约束
- 可选：默认不调用 OneNote；启动/加载知识库时**不**调用 COM；只有用户打开「OneNote（可选）」面板或点击面板操作时才调用本地连接器。
- 只读：固定脚本 `v4/connectors/onenote.ps1` 仅使用 `OneNote.Application` 的 `GetHierarchy` / `GetPageContent` / `NavigateTo`；不写回、不移动/改名/删除、不自动同步结构、不自动导入、不自动打开。
- 不拼命令：Node 通过 `spawn` 参数数组调用 PowerShell（`-NoProfile -NonInteractive -ExecutionPolicy Bypass -File ... -Action ... -PageId ...`），`pageId` 同时经环境变量 `V4_ONENOTE_PAGE_ID` 传递，并在 Node 与 PowerShell 两端用白名单正则 `^[A-Za-z0-9_{}\-=+!]{1,400}$` 校验；非法 `pageId` 在调用连接器前即被拒绝。
- XML 安全：PowerShell 解析目录 XML 时 `DtdProcessing=Prohibit`、`XmlResolver=$null`；页面 HTML 不直接进入 DOM，先由 Node 转为纯文本。
- 超时与输出上限：Node 默认 15s 超时（kill 子进程），stdout 上限 4 MB；失败只返回可读错误，不抛未处理异常、不循环重试；`/api/onenote/status` 短缓存（默认 15s，可用 `onenoteStatusCacheMs` 配置；测试置 0）。
- 禁用：`--disable-onenote`（或环境变量 `V4_DISABLE_ONENOTE=1`）完全不创建连接器；相关 API 返回明确 `available:false, disabled:true, reason:'disabled'`。
- 测试注入：`createV4Server({ onenoteConnector })`、`createV4Server({ onenoteMock })`、CLI `--onenote-mock <json>`（或 `V4_ONENOTE_MOCK`）使用确定性 mock 连接器，不启动 PowerShell/COM。

### 1.2 新增文件与接口
| 文件 | 说明 |
|---|---|
| `v4/connectors/onenote.ps1` | 固定只读连接器脚本；`-Action status|hierarchy|page|open`；输出单行 JSON；回收站（`isRecycleBin="true"`）过滤；目录/正文/数量上限 |
| `v4/onenote-connector.js` | 服务端纯模块（零依赖）：`isValidPageId`、`sanitizeOneNoteHtml`、`normalizeHierarchy`、`parseJsonOutput`、`createConnector`（可注入 `runner` 测试）、`createMockConnector` |
| `v4/web/path-utils.js` | 浏览器 UMD 纯模块：路径探索（见 §3） |

服务端路由（均**不写 knowledge/备份/索引/缓存**）：
- `GET /api/onenote/status` → `200 { ok:true, available, version?, disabled?, reason?, message? }`（禁用/未安装/COM 不可用/超时均为 `available:false` + 原因）
- `GET /api/onenote/hierarchy` → 可用：`200 { ok:true, available:true, notebooks:[{id,name,sections:[{id,name,pages:[{id,title,pageLevel,lastModified?}]}]}], pageCount, truncated, filteredRecycleCount }`；不可用/禁用：`200 { ok:true, available:false, reason, notebooks:[], pageCount:0, truncated:false }`；连接器失败：`502 { ok:false, available:true, error, message }`
- `GET /api/onenote/page?id=<pageId>` → 可用：`200 { ok:true, available:true, pageId, title, text, contentFormat:'plain', truncated, rawLength }`；非法/缺失 id：`400 invalid-page-id`；页面不存在：`404 page-not-found`；不可用/禁用：`200 { ok:false, available:false, reason, message }`
- `POST /api/onenote/open` `{ pageId }` → 成功：`200 { ok:true, opened:true, pageId }`；非法：`400`；不可用/禁用：`503 { ok:false, available:false, error:'unavailable', reason, message }`；失败：`502`
- `/api/health.features` 新增 `onenote`（禁用时为 false）、`relationFilter:true`、`pathExplorer:true`。
- 只读模式（`--readonly`）不阻止只读连接器浏览/预览/打开；只读客户端（`?readonly=1`）与只读服务端都禁止导入/引用（不产生未保存修改）。

### 1.3 页面正文清洗（安全纯文本）
`sanitizeOneNoteHtml` 输出纯文本（`contentFormat:'plain'`）：
- 移除 `<script>/<style>/<noscript>/<iframe>/<object>/<embed>/<svg>/<template>/<canvas>/<form>/<head>`（含未闭合变体）、注释与 CDATA；
- `<img>` → `[图片]`（不保留 `src`/远程 URL/事件属性）；`<a>` 仅保留文字；`on*` 等事件属性随标签移除；
- 实体解码后再去除残留 `<`/`>`（编码标签同样不会变成标记）；
- 结构标签转换为换行/项目符号（`<li>` → `• `），压缩空白；
- 默认上限 30,000 字符（`MAX_TEXT_CHARS`），HTML 原始上限 1,500,000 字符；超限设置 `truncated`。
- 前端预览与导入均使用 `textContent`/纯文本字段，绝不把 OneNote HTML 注入 DOM。

### 1.4 面板行为（`OneNote（可选）`）
- 顶栏新增 `#btnOneNote`；模态 `#onenoteModal`（Esc / 遮罩 / 关闭按钮可关闭）。
- 打开面板：调用 `/api/onenote/status`；仅当可用时再调用 `/api/onenote/hierarchy`；不可用/禁用/错误均显示明确原因与「应用其它功能不受影响」，不弹错、不循环重试。
- 目录树：笔记本 → 分区 → 页面，可折叠、按标题/分区/笔记本名过滤、刷新；显示页面层级 `L2` 等；回收站过滤；已导入/已引用页面显示标记（由当前 knowledge 中 `onenote-page` 资源的 `meta.imported` / 存在性推导，仅提示）。
- 页面正文**按需读取**（点击「预览」/导入时）；目录浏览不读取所有正文。
- 「导入为新节点」：读取当前页面快照 → 在**单个撤销项**内创建顶层新节点（`mapParentId:null`，标题=页面标题，内容=纯文本快照，`contentFormat:'plain'`，`type:'note'`）+ `onenote-page` linked 资源（`locator:{pageId,sectionId,sectionName,notebookId,notebookName,pageTitle,source:'onenote'}`、`meta:{source:'onenote',imported:true}`）+ 主资源关联（`role:'source', isPrimary:true`）；**不**修改任何已有节点/父级/内容；不自动保存（`dirty=true`），可撤销/重做，需显式 `Ctrl+S` 保存。若同 `pageId` 资源已存在则复用资源，仅关联新节点。
- 「仅引用到当前选中节点」：无选中节点时提示先选节点；仅创建/复用 `onenote-page` 资源并添加 `role:'reference', isPrimary:false` 关联；不新建节点、不改父级/内容；重复关联会提示；同样不自动保存、可撤销。
- 「在 OneNote 中打开」：仅 `POST /api/onenote/open` → `NavigateTo`（只读 UI 导航）；只读模式仍可用。
- 快照不随 OneNote 更新：节点内容为导入时纯文本；仍保留页面引用信息。

---

## 2. 关系过滤（2D / 3D 共用，视图状态）

- 侧栏新增 `#relationFilterPanel`（位于侧栏末尾，保持旧面板位置不变）。
- 单一状态源：`state.view3d.relationTypes`（9 类：包含/支持/矛盾/导致/依赖/类比/引用/转化/自定义）+ `state.relationFilter.layers`（按当前数据中出现的 `relation.layer || 'logic'` 动态列出）+ `state.view3d.showRelations`（逻辑关系层开关）。
- 3D 面板原有 `#sp3RelTypes` 类型复选框与 `#sp3ShowRelations` 与侧栏双向同步，共用同一过滤状态；`spatial-scene.filterRelations` 支持 `relationLayers`（缺省=允许，显式 `false` 才隐藏，向后兼容旧调用）。
- 2D 渲染 `filteredRelations()` 过滤逻辑关系；2D 父子树边属于结构层，不受类型/layer 过滤影响（3D 结构层仍由原有 `sp3ShowStructure` 独立控制）。
- 面板提供：全选 / 全不选 / 默认全部、每类复选框、layer 复选框、逻辑关系层开关、状态文本（如 `显示 5 / 共 6 条关系 · 已隐藏 1 类关系（类型 1 / layer 0）· 1 条`）。
- 仅影响显示 / 高亮 / 路径计算：**不写 knowledge、不进撤销、不标脏、只读可用**；刷新/重新加载恢复全部；切换视图保留；修改过滤会清除路径结果与高亮并提示重新查找。
- 节点卡片「关系 N」在存在过滤时显示 `关系 显示数/总数`，未过滤时保持原 `关系 N`。
- 3D 路径高亮使用 `keepRelationIds` 保证被过滤但属于当前路径的关系边仍可高亮显示（其余边淡化）。

---

## 3. 路径探索（只读）

- 侧栏新增 `#pathPanel`：起点/终点下拉（或选中节点后「设为起点/终点」）、交换、清除、最多跳数（1–8，默认 6）、有向/无向（默认有向）、含结构父子边（默认否）、忽略关系过滤（默认否，即尊重当前过滤）、查找路径。
- 纯模块 `v4/web/path-utils.js`：
  - 输入 `nodes`、`relations`（可为过滤后子集）、`start/end`、`directed`（默认 true）、`maxHops`（默认 6，夹取 1..12）、`maxPaths`（默认 3，夹取 1..10；UI 用 5）、`includeStructure`（默认 false）、`relationTypes`/`relationLayers`、`ignoreFilter`。
  - 算法：确定性 BFS 最短路径 + 有界 DFS 备选**简单路径**（不重复节点）；邻接按 `(to, kind, relationId)` 排序；扩展次数上限 50,000、DFS 候选池 500，防指数爆炸；结果按跳数升序、再按边 id 链/节点链确定性排序，去重后截取 `maxPaths`。
  - 结构边：`kind:'structure'`、`relationId:'struct:<childId>'`、`type:'structure'`、`label:'父子'`，方向为 `mapParentId` 父→子；无向时反向边 `direction:'reverse'`；关系边含 `relationId/type/label/from/to/direction/sourceFrom/sourceTo`。
  - 非法/边界：`invalid-nodes`、`missing-start`、`missing-end`、`unknown-start`、`unknown-end`、`same-node`（`ok:false` + 原因）；无路径返回 `ok:true, paths:[], reason:'no-path'`；自环忽略；不修改输入。
  - `pathToHighlight(path)` → `{ nodeIds, relationIds, structureEdgeIds }`。
- UI：结果列表显示 `路径 N · K 跳 · 边类型链 | 节点链`；默认高亮第 1 条，点击任一路径切换高亮；无路径/无端点/过滤影响均有说明（含可用逻辑关系数、结构边数、被过滤关系数、逻辑层关闭提示）。
- 2D 高亮：路径节点 `.node-card.path-node`（其余 `.path-dim` 淡化）；路径关系边/结构树边 `.path-edge`/`.path-structure-edge`（其余 `.edge-dim`）；路径标签高亮；被过滤但被「忽略过滤」路径使用的边仍以路径边显示。
- 3D 高亮：`spatial3d` 模型新增 `pathHighlight`；路径节点发光/放大、标签 `is-path` 优先显示；路径关系边与结构边保持亮度，其余节点/边/标签淡化；`get3dInfo().pathHighlight` 暴露 `{active,nodeIds,relationIds,structureEdgeIds,visibleNodeCount}`。切换工具/清空/过滤变化时清除或重建，不残留。
- 只读可用；不写 knowledge、不标脏；清除按钮同时清除 2D/3D 高亮。

---

## 4. 轻美化（克制、不破坏旧行为）
- 在 `styles.css` 末尾追加 CSS 变量（圆角/阴影/焦点环/间距）、焦点态 `:focus-visible`、细滚动条、按钮/输入过渡、面板/模态阴影与层次、节点卡片圆角阴影、3D 标签/工具条/空状态微调、新面板与 OneNote 模态样式、窄屏适配、`prefers-reduced-motion`。
- 未改变任何旧控件 id、文字、按钮顺序、DOM 结构（新面板追加在侧栏末尾，旧面板位置与尺寸不变）；未改 2D/3D 布局/几何算法、PDF/索引/缩略图行为、启动器或旧 v3。
- 标题/品牌版本更新为 `Phase 3+4+5A+5B+5C`（保留旧前缀子串，旧测试断言兼容）；说明弹窗新增 Phase 5C 章节。

---

## 5. 测试与验证

| 测试 | 结果 |
|---|---|
| `v4/tests/phase5c-path.test.js`（新增） | 20 checks 通过（最短/备选/有向无向/环/自环/无路径/类型与 layer 过滤/ignoreFilter/结构边/跳数/上限/大图 120 节点/确定性/不修改输入/highlight/relationAllowed） |
| `v4/tests/phase5c-onenote.test.js`（新增） | 26 checks 通过（HTML 清洗/XXE 与脚本/iframe/事件/远程图片、长度上限、目录归一化/回收站/截断/单对象数组容错、pageId 校验、只读脚本静态扫描、runner 注入 status/hierarchy/page/open、超时/不可用/非法输出/COM 不可用/抛错、mock 连接器、服务端 4 路由、不可用/禁用/失败/只读/缓存、OneNote API 不写 knowledge、真实数据哈希隔离、parseArgs） |
| `v4/tests/phase5c-smoke.js`（新增） | 通过：OneNote mock 面板（状态/目录/搜索/刷新/按需预览/打开/导入新节点/仅引用/无选中提示/撤销重做/已导入已引用标记）；关系过滤 2D/3D 共用（类型/layer/全选全不选默认/逻辑层/不写数据）；路径探索 2D/3D（最短+备选/结构边/无路径/过滤影响/忽略过滤/有向无向/交换/清除/选中设为端点/3D 高亮与清除）；只读客户端（导入/引用禁用，浏览/预览/打开/过滤/路径可用）；`--disable-onenote` 不可用态；目录失败错误态；0 console.error / 0 异常 / 0 外部请求；真实数据哈希前后一致 |
| Phase 1–5B 全部 v4 Node 测试（18 个文件） | 全部通过 |
| 旧浏览器 smoke（`browser-smoke`、`phase2/3/4/5a/5b-smoke`、`context-menu-smoke`） | 全部通过 |
| 旧 v3 Node 测试（23 个） | 23/23 通过 |

截图（`v4/screenshots/`，旧 01..53 未覆盖）：`54-onenote-panel.png`、`55-onenote-import.png`、`56-path-explore-2d.png`、`57-relation-filter-2d.png`、`58-path-explore-3d.png`、`59-readonly-onenote.png`、`60-polish-2d-overview.png`、`61-polish-3d-overview.png`、`62-onenote-unavailable.png`。

真实数据保护（测试前后一致）：
- `data/v4/knowledge.json` SHA256 `13F3531493D98C81D52C378C52D2C545976AB84F0CE0AC37C48E02EE8EE0FA87`（3426 B，rev2，6 节点，1 备份）
- `data/v4/backups/knowledge-20261226-140823-057.json` SHA256 `402BC444F4ED8EABDE5CD62A7E901E7FB21D2121AD1853F2B3261FF2C06781C6`
- 旧 v3 `data/knowledge.json` SHA256 `BBBCB14635FC97D49DC523EDE84ACADCEF7072CD179F29EF407694F16AA1DC35`（383851 B）

清理：测试临时目录 `%TEMP%\v4-*` 已清理为 0；测试用 Edge/服务进程均已退出，未触碰用户 48830 服务与启动器。

---

## 6. 已知限制
- 真实 OneNote COM 行为依赖本机安装的 OneNote 桌面版与 PowerShell；本阶段所有测试使用 mock/注入 runner，未在真实 OneNote 上执行 COM 调用。若本机无 OneNote/COM，UI 会显示不可用原因且不影响其它功能。
- OneNote 只读快照不含图片二进制（`GetPageContent` 使用无二进制模式，图片以 `[图片]` 占位）；无 OCR、无富文本/公式/手写还原。
- 不自动同步 OneNote 结构或内容；再次导入会产生新节点（资源复用）。
- 路径探索面向常规知识图谱规模；超大连通图会受扩展次数上限保护并可能标记 `truncated`（仅返回找到的确定性路径，最多 5 条）。
- 关系过滤的 layer 列表来自当前数据中出现的 `layer` 值；未设置 `layer` 的关系归为 `logic`。
- 2D 导图父子线属于结构层，不随关系类型/layer 过滤隐藏（3D 结构层由原有开关独立控制）。

---

## 负责人复核补充：真实 OneNote 只读连接器修复（2026-12-26 17:30）

WorkBuddy 的自动化只用 mock，未调用真实 COM；负责人复核时在真实 OneNote 2016 上做了只读探测（status / hierarchy / page），发现并修复两处真实环境问题：

1. **PowerShell 5.1 脚本编码**：`connectors/onenote.ps1` 原为 UTF-8 无 BOM，Windows PowerShell 5.1 按 ANSI 读取导致中文/括号被破坏，报 `Missing closing '}'`；`/api/onenote/status` 返回 `powershell-exit-1`。**修复**：脚本改为 UTF-8 with BOM（首 3 字节 EF BB BF）；`phase5c-onenote.test.js` 增加 BOM 断言，防止回归。
2. **真实页面内容格式**：真实 `GetPageContent(..., 2)` 返回 OneNote `one:` XML（`<one:Page name="基本">`，正文在 `<one:T>`，图片/手写是 `<one:Image>`/`<one:InkDrawing>`），不是 HTML；原脚本把原始 XML 塞到 `html` 字段，Node 清洗后标题为空、正文变成 `?xml version...`。**修复**：`page` action 在 PowerShell 内用 XmlDocument（`DtdProcessing=Prohibit`、`XmlResolver=$null`）解析 XML；标题取 Page 的 `name`；正文取非标题的 `one:T`；追加 `[图片 xN]`/`[手写 xN]` 占位；输出转义后的简化 HTML 信封（title + p）给 Node sanitizer；不再对原始 XML 先截断（避免截断 XML 解析失败）。

真实只读复核结果（未执行 open/NavigateTo、未 import、未写任何 OneNote 内容）：
- `/api/onenote/status` → `{ok:true, available:true, disabled:false}`（OneNote COM 可用）。
- `/api/onenote/hierarchy` → 成功；本机 OneNote 目录 165 页（分章节返回）；回收站过滤/分页逻辑沿用。
- `/api/onenote/page?id=...` → 真实页 `基本`：`title="基本"`，`text="[图片 x2]\n[手写 x112]"`；另测 `逻辑运算符`（`[图片 x2]/[手写 x92]`）、`函数`（`[图片 x1]`）——这些页面正文主要是图片/手写，**不 OCR**，所以文本只有占位；这符合当前限制，不代表普通文字页无法提取。
- 真实 `data/v4/knowledge.json` 测试前后未变（`13F35314…FA87`）；未产生真实索引/缓存；未修改 OneNote/旧 v3。
- 自动化仍覆盖 mock 下的 `open`/导入/引用流程；真实 `NavigateTo`/导入未在本机执行（避免改变 OneNote UI/写入测试数据），人工首次使用可点一次确认。
