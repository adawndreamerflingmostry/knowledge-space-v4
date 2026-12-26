# Knowledge Space v4 使用说明书

> 版本：`Knowledge Space v4 · Phase 3+4+5A+5B+5C+5D+5E`  
> 日期：2026-12-26  
> 本文对应独立的新应用 `KnowledgeSpace.exe` + `v4/`，不是旧的 OneNote 目录思维导图（旧 v3 已冻结归档，见文末）。

---

## 1. 它是什么

Knowledge Space 是一个**本地优先、离线运行、不需要 OneNote** 的个人知识研究环境：

- 2D 思维导图 / 2D 布局；
- 3D 知识空间（SpatialMap）+ 可切片的研究截面；
- 可给节点关联 PDF / TXT / Markdown / 图片 / URL / 文件夹等资源；
- 逻辑关系、过程（Processes）、资源、局部路径、过滤；
- 可选的 OneNote 只读连接器（浏览、打开、一次性导入/引用）；
- 全部数据在本机；无云端、无账号、无外网请求、无 npm 运行时依赖；
- 旧 v3 数据不迁移，真实 OneNote 与旧 v3 数据不被修改。

> 说明：这是 Knowledge Space v4 的最终阶段版本（Phase 5E）。规格的 15 项正式人工验收尚未逐项签字；自动化测试/无头 smoke 见 `v4/README.md` 与各阶段 NOTES。

---

## 2. 启动与退出

1. 确保本机已安装 Node.js（开发机为 `E:\nodejs\node.exe`，在 PATH 中）；不需要安装 OneNote。
2. 双击 `KnowledgeSpace.exe`，或桌面快捷方式「知识空间 v4」。
   - 启动器先检查 `http://127.0.0.1:48830/api/health`：已有 v4 服务就复用，否则在隐藏窗口启动 `node v4\server.js`；
   - 打开或激活 Edge 应用窗口（`--app=http://127.0.0.1:48830/`）；找不到 Edge 时用默认浏览器；
   - 常驻系统托盘：双击图标打开；右键可「打开 Knowledge Space / 在默认浏览器中打开 / 打开数据目录 / 查看服务状态与日志位置 / 退出」。
3. 退出：
   - 若服务是启动器拉起的，托盘「退出」会同时停止 Node 服务；
   - 若是外部手动启动的（例如 `node v4/server.js`），退出启动器不会停止它。
4. 开发/调试：`cd OneNoteMindMap\v4` 后 `node server.js`（或 `start-v4.bat`），浏览器打开 `http://127.0.0.1:48830/`。
5. 启动器日志：`v4\logs\launcher-server.log`。

---

## 3. 数据、保存、备份、只读

| 项目 | 位置/行为 |
|---|---|
| 数据文件 | `OneNoteMindMap\data\v4\knowledge.json`（启动器/应用数据目录；本安装包**不含**用户数据） |
| 备份 | `data\v4\backups\knowledge-<时间戳>.json`（保存前自动备份当前文件） |
| 托管文件 | `data\v4\files\<resourceId>\...`（仅当你选择复制到托管目录） |
| 文本索引 | `data\v4\index\text-index.json`（缓存，不是知识数据） |
| 缩略图缓存 | `data\v4\cache\thumbnails\`（缓存） |
| 保存 | **显式保存**：按钮或 `Ctrl+S`；不会自动保存，也不会在普通打开/刷新时写知识库 |
| 冲突 | 多窗口同时保存会返回冲突（409）；需要重新加载，未保存修改按界面提示处理 |
| 只读 | URL 加 `?readonly=1` 或服务端 `--readonly`：禁写/保存/缓存写入；仍可阅读/搜索已有索引/切换/过滤/路径 |
| 备份恢复 | 停服务 → 把选定备份复制为 `data\v4\knowledge.json` → 重新启动 |
| 重置为空库 | 停服务 → 删除 `data\v4\knowledge.json`（可选清理 backups/index/cache）→ 启动 |

**重要**：升级/使用 v4 不会读取、迁移、改动旧 `data\knowledge.json` 或旧 v3 的 web/src/exe/tests。真实 OneNote 笔记本/页面不会被写入、移动、改名或删除。

---

## 4. 2D 思维导图与知识对象

- 新建根节点/子节点/同级；重命名、正文/摘要（Markdown/纯文本）、类型、标签、颜色、重点、隐藏。
- 导图父子：单父树，改变父级（防环）、上下移、折叠、拖拽自由摆放；2D 位置独立保存。
- 逻辑关系：9 类型（包含/依赖/支持/矛盾/类比/引用/导致/转化/自定义），带标签、备注、证据、样式；关系与导图父子是两套语义。
- 关系过滤：2D/3D 共用，按 9 类型 + layer + 逻辑关系层开关；仅视图状态，不改数据；结构父子层独立。
- **过程（Processes）**：过程是一等知识对象，不是节点/关系；`type`（推导/实验/综合/因果/其它）、`status`（草稿/进行中/已支持/已反驳/归档）、输入/输出端口（节点 + 角色）、备注/证据。
  - 2D：过程卡片/菱形 + 输入→过程→输出派生连线（非 relations；不受关系过滤影响）；可新建/编辑/删除、拖拽位置、撤销/只读；默认位置按端口节点质心。
  - 3D：八面体标记在已放置且可见端口节点的 3D 质心；输入蓝虚线/输出琥珀线；过程层可开关；只读、不参与布局/截面/路径/邻域。
- **路径探索**：选起点/终点（或从选中节点设端点）、有向/无向、1–8 跳、是否含结构父子边、是否忽略关系过滤；BFS 最短 + 有限备选简单路径；点击结果在 2D/3D 高亮；不改数据。
- **内部空间**：v4 中所有节点可见，不再隐藏内部空间子树；Phase 5E 未实现完整内部空间 UI（用标签/轻量组织）。

---

## 5. 节点资源

- 在节点详情/资源库添加资源；同一节点可关联多个资源，每个节点最多一个主资源；移除关联/删除节点都不会删文件。
- `linked`（默认）：引用外部路径；`managed`：显式选择「复制到托管目录」才复制到 `data\v4\files\`。
- 浏览器无法拿绝对路径：用资源弹窗的「选择本地文件…」调用 Windows 原生选择器（PowerShell/桌面会话），或手动填写绝对路径。
- 预览：TXT 内嵌文本（UTF-8/BOM、截断提示）；Markdown 安全渲染（raw HTML/脚本/图片转义，仅 http/https 链接）；图片内嵌（png/jpg/jpeg/gif/webp/bmp，≤10MB，SVG 不内嵌）；PDF 用应用内阅读器或系统程序。
- 缺失：资源缺失是运行时状态；检查状态、徽标、重新定位；不删除节点/资源/关联。
- 托管清理：删除 managed 资源先进入待清理，需显式二次确认清理；linked 文件永不删除；清理不可撤销。
- **内容搜索**：侧栏「内容索引 · 本地全文搜索」可更新/重建/清空索引（TXT/MD/PDF 文本层；不做 OCR）；搜索分组包含节点/资源/内容命中（PDF 页码、片段；点击跳页或预览定位）；只读可搜索已有索引但不能更新。
- **缩略图**：资源库/预览可显示 PDF 首页缩略图（本地生成/缓存；失效重建；可清理）；只读不写缓存。

### PDF 阅读器
- 应用内 PDF.js 3.11.174（本地 vendored，无外网）；本地 worker/cmaps/字体。
- 单页翻页、页码跳页、缩放 25–600%、适合宽度/页面、键盘导航、缩略图侧栏（前 40 页内存）、Esc 关闭。
- 大文件（>100MB）/页数（>500）/加密/损坏/扫描件（无文本层）有明确提示；不做 OCR/编辑/批注；加密不内嵌输密码，可交给系统程序。

---

## 6. 3D 空间（SpatialMap）

- 顶栏「2D 导图 / 3D 空间」切换；Three.js r128 本地 vendored；WebGL 不可用时降级提示、2D 仍可用。
- 3D 位置只属于 SpatialMap，只表达可视化布局；与 2D 布局完全独立；不表示知识属性。
- 节点：类型/颜色/重点/锁定/选中；逻辑关系 9 类样式；**结构/父子层**（浅蓝虚线，可开关）；邻域高亮（1/2/全部）；搜索定位/聚焦；标签避让/LOD；未放置列表。
- 显示隐藏：3D 默认遵循 2D `layouts[0].hiddenNodeIds`，可在 3D 显示隐藏；隐藏节点/边仅在视图隐藏，不改数据。
- 3D 直接编辑（Phase 5A）：
  - 工具栏：`浏览 / 移动节点 / 移动截面 / 旋转截面`；HUD 显示工具/约束/吸附/选中。
  - 移动节点：拖节点/标签；约束平面 XY（默认）、视图、XZ、YZ；`Shift` 沿 Z；吸附 0.25/0.5/1/关；一次拖动一个撤销、Esc 取消；锁定节点不可拖；只写 `nodePositions`。
  - 移动截面：拖中心/平面或法向箭头；旋转手柄三环（绕法向/U/V）；角度吸附 15°/45°/关；只改平面 origin/朝向，不移动节点、不改 pinned；几何成员/交点实时重算。
  - 快捷键：`V/M/S/E`、`F` 聚焦、`Esc`、方向键 nudge（Shift+↑/↓ 或 PageUp/Down 调 Z）、Ctrl+Z/Y；侧栏数值输入保留并同步。
- **空间管理（多 SpatialMap，Phase 5E）**
  - 3D 侧栏「空间管理」：当前空间下拉、新建/重命名/复制当前/删除、空间列表（已放置/未放置/截面/id/active）；3D 画布左上快捷切换栏。
  - 每个空间独立 `nodePositions / camera / sections(mapId)`；节点/关系/过程/资源/2D 布局全局共享。
  - active map 是视图状态（不写 knowledge；刷新回到第一个空间）；切换不自动初始化；空空间有覆盖提示与「初始化当前空间布局」。
  - 复制当前空间：深拷贝位置/camera/绑定截面（新 section id）；删除空间：仅 >1 时可删，会删该空间与绑定截面（可撤销），不删节点/关系。
  - 布局/3D 编辑/截面/Workspace/过程 3D 锚点全部按 active map；2D 不受影响。

### 布局引擎
- 初始化布局：只给缺失/unplaced 节点分配，不移动已有坐标；
- 局部优化：指定邻域（逻辑关系 + 父子边 ego 1/2 跳）；全局优化：**必须先预览**；
- locked 永不移动；manual 默认保护（仅显式「允许优化 manual」才参与；locked 仍不动）；
- 预览显示：节点旧→新坐标/位移/指标/保护清单 + **截面影响**（将改变几何成员/交点；C 方案）；确认才应用；一次操作一个撤销；只改 `nodePositions`；
- 确定性 seed/算法版本/参数记录；只读禁止应用。

---

## 7. 研究截面与 Section Workspace

- 顶层 `researchSections[]`（`mapId` 绑定空间）：名称、颜色、平面 `origin/normal/basisU/basisV/thickness/extent`、`membership.mode:'hybrid'` + `pinnedNodeIds`、显隐/端口开关；几何校验：单位法向、正交、右手系 `U×V=N`、thickness>0。
- 几何成员：已放置且 `|d| ≤ thickness/2`；`pinned` 只是人工关联且不改 3D 坐标（投影显示，不自动升级）；`unplaced` 不几何；`extent` 只显示，不影响成员。
- 交点：几何交点（同一节点 ≥2 个几何成员） vs 关联交点（pinned≥2 或 1 几何+1 pinned）；3D/Workspace 样式区分；禁止跨 map 交点。
- Section Workspace：2D 投影（`u/v`，只读，不写回 3D 或 2D）；几何/pinned 成员/未放置 pinned；截面内关系；**截面外关系端口**（out/in、目标/所属截面、点击信息、在 3D 定位目标）；结构边可选；邻域/搜索/只读。
- 布局预览会计算 `sectionImpact`（只当前 map sections；列新增/移除几何成员、交点变化、pinned 不变）；确认后成员/交点按新坐标重算；可撤销。
- 修改/移动截面**不移动节点**；删除截面不删节点；截面不进入布局目标；无 Section-aware 布局优化。

---

## 8. OneNote 可选只读连接器

- 顶栏「OneNote（可选）」面板：状态/刷新、笔记本→分区→页面目录、搜索、按需预览、在 OneNote 中打开、**导入为新节点**、**仅引用到当前选中节点**。
- 只读：只调用 `GetHierarchy/GetPageContent/NavigateTo`；不写回、不移动/改名/删除、不同步、不自动导入、不启动时调用；无 OneNote/COM/PowerShell 时显示不可用，不影响应用其它功能。
- 导入节点：标题=页面名、正文=当前纯文本快照（图片 `[图片]`、手写 `[手写]` 占位）、`onenote-page` linked 资源 + 主关联；顶层节点，不改已有父级；一次性快照，不随 OneNote 更新；再次导入新建节点并复用同 pageId 资源。
- 仅引用：只添加资源/关联，不新建节点、不改父级/内容；无选中节点时提示。
- 真实环境：Windows PowerShell 5.1 + OneNote 2016 COM；`onenote.ps1` 为 UTF-8 with BOM（必须保留 BOM）；本机真实 status / hierarchy / page 读取已验证；真实 `NavigateTo`/导入/引用未在自动化中执行（mock 覆盖），首次使用可人工点一次。
- **无 OCR/富文本/公式/手写恢复**；不保证所有 OneNote 页面有文本（手写/图片页只显示占位）。

---

## 9. 已知限制（Phase 5E 结束）

- 无云端、无协作、无自动保存、无多标签并发合并；单用户本地。
- 无 OCR、PDF 编辑/批注/内嵌密码输入；PDF 单页模式；页面缩略图前 40 页且仅内存缓存；只读模式不建立索引。
- 内容搜索是字面量本地检索（中文子串、多词同页 AND、最多 50 条）；不做语义/embedding/正则。
- OneNote 快照纯文本；真实打开/导入/引用流程未自动化；`onenote.ps1` 依赖 Windows PowerShell + OneNote 2016 COM；BOM 必须保留。
- 截面平面通过数值/预设编辑（非 3D 拖拽平面）；pinned 只投影不改真实坐标；不自动升级几何；不做 Section-aware 布局；跨 map 无交点。
- 过程不进 Section/Workspace/端口/`sectionImpact`/路径/自动搜索分组；3D 过程只读（端口节点质心锚点）；无过程间连线。
- 3D edit：无多选/框选；节点无独立 X/Y/Z 轴手柄（约束平面 + Shift Z + 方向键）；pinned 快捷关联仍走侧栏/弹窗。
- 多 map：active 不持久化（刷新回首 map）；camera 不平移/旋转回写；每 map 不独立 2D 布局/过滤预设；无跨 map 移动/合并。
- 性能：500 节点 2D/3D 已优化；1000 节点 2D compact/详细可切；1000 节点 3D 未专项优化；>1000 未专项；软件 WebGL 不代表真实 GPU。
- 3D 标签避让为贪心近似；密集场景隐藏部分标签（可关标签/切详细模式）。
- 内部空间完整 UI 未在 v4 实现（节点全可见；标签/轻量组织）；历史 v3 来源空间/空间节点/旧布局不迁移。
- 无 C# 托盘 exe（v4 用 WinForms 启动器 `KnowledgeSpace.exe`）；启动器依赖 Node；启动器无明显自定义图标/签名/开机自启。
- 最终 §13 的 15 项 v1 验收未逐项人工签字（自动化测试/无头 smoke 已覆盖大部分；详见各阶段 NOTES）。

---

## 10. 故障排查

| 现象 | 处理 |
|---|---|
| 启动器提示找不到 node.exe | 安装 Node.js 并把 `node.exe` 加入 PATH；或设置环境变量 `NODE_EXE` |
| 端口 48830 被占用 | 关闭占用程序；启动器不会自动换端口；开发可用 `node v4/server.js --port 其他` |
| 无 OneNote 面板不可用 | 确认安装 OneNote 2016 桌面版、PowerShell 可用；不装 OneNote 不影响其它功能 |
| OneNote 页面只有 `[图片]`/`[手写]` | 页面没有可用文本层（手写/图片），当前无 OCR；可系统打开 OneNote 查看原页 |
| PDF 打不开/无文本 | PDF 损坏/加密/超限/扫描件；尝试系统默认程序；扫描件只能阅读不做 OCR |
| 文件缺失 | 资源库/详情「重新定位」选新路径（保持 id/关联）；不删节点；缺失只是运行时状态 |
| 3D 显示降级/黑屏 | 浏览器/显卡 WebGL 不可用；使用 2D，或启用浏览器硬件加速；可查 `?nowebgl=1` 降级提示 |
| 空间切换后 3D 空 | 新空间默认空/未放置；点「初始化当前空间布局」（只当前空间；可撤销；需保存）或切换其它空间 |
| 右键菜单行为 | 页面/3D 用应用自己的右键；输入框/textarea 保留浏览器复制粘贴菜单 |
| 启动器/服务日志 | `v4\logs\launcher-server.log`；启动器托盘「查看服务状态 / 日志位置」 |

---

## 11. 文件结构与验证

```
KnowledgeSpace-v4-.../
├─ KnowledgeSpace.exe          启动器（WinForms/Tray，C# 5）
├─ v4/
│  ├─ server.js                 Node 本地服务（无 npm 依赖）
│  ├─ README.md                 开发/功能/测试详述
│  ├─ start-v4.bat              开发启动
│  ├─ launcher/Launcher.cs      启动器源码
│  ├─ connectors/onenote.ps1    只读 OneNote 连接器（UTF-8 BOM）
│  ├─ web/                      前端、model、PDF.js/Three.js vendor、内置测试辅助
│  ├─ tests/                    Node + 浏览器 smoke（合成数据/临时目录）
│  └─ screenshots/              各阶段验证截图
├─ docs/V4-*.md                 各阶段实现/限制/验收说明
├─ KnowledgeSpace-v4-使用说明书.md
├─ PACKAGE-README-v4.md
└─ THIRD-PARTY-NOTICES.md
```

- 本安装包**不含**用户数据（`data/`）、真实索引/缓存、旧 v3 代码/数据/exe、任务/回执、旧 zip；首次保存才创建 `data/v4`。
- 测试：`cd v4; node tests\*.test.js`（Node 回归；21 个测试文件）；浏览器 smoke 需本机 Edge（`node tests\phase5e-smoke.js` 等；详见 README）。测试只用临时目录/随机端口，但**不要把测试指向真实数据目录**。
- 旧 v3 版本（OneNoteMindMap v3）已冻结归档：不在此包内；仍保留在开发机的旧 zip/归档数据中，不再作为 v4 的依赖或迁移来源。

---

*Knowledge Space v4 · 最终阶段包（2026-12-26）*
