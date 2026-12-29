# Knowledge Space v4

本地优先、离线运行、**不依赖 OneNote** 的个人知识研究环境：2D 思维导图 + 真正的 3D 知识空间 + 研究截面 + 文件资源 / PDF / 文本索引 + 过程 / 路径探索 / 多空间。

> 状态：`v4 · Phase 3+4+5A+5B+5C+5D+5E`（最终阶段代码，2026-12-26）
> 旧 OneNote 目录镜像（v3）已冻结归档；本仓库是独立的新应用，**不迁移旧数据、不改写 OneNote**。

![Knowledge Space v4 · 3D 空间与多 SpatialMap](v4/screenshots/71-multimap-3d-main.png)

## 它是什么

- **节点独立**：节点是知识主体，可没有任何资源；可关联 PDF / TXT / Markdown / 图片 / URL / 文件夹 / OneNote 页；
- **3D 不是示意图**：真正的 `SpatialMap`，节点有可编辑 3D 位置、锁/手动/自动状态；逻辑关系与结构父子层在 3D 中显示；布局引擎可初始化/局部/全局优化（先预览再确认）；
- **研究截面（Research Section）**：几何平面（origin/normal/basis/厚度）+ 人工 pinned 成员；区分几何交点/关联交点；Section Workspace 做 2D 投影，显示截面内关系与**截面外关系端口**；
- **文件资源**：linked（默认）/ managed（复制进 vault）；PDF 离线阅读（PDF.js 本地 vendored）、TXT/Markdown/图片预览、缩略图缓存、缺失/重新定位、本地全文索引与内容搜索；
- **可选 OneNote 只读连接器**：目录浏览 / 页面预览 / 在 OneNote 中打开 / 一次性导入新节点或仅引用；**不写回、不同步、不启动必需**；
- **过程（Processes）**：独立于节点/关系的复合知识对象；2D 卡片 + 派生输入/输出连线；3D 八面体标记与连线；
- **关系过滤 + 路径探索**：2D/3D 共用类型/layer 过滤；有向/无向、跳数、结构边、有限备选路径；2D/3D 高亮；
- **多 SpatialMap**：每个空间独立 3D 位置/camera/Sections；新建/重命名/复制/删除/切换；2D 全局共享；
- **性能模式**：500 节点/1000 关系基准；3D InstancedMesh/合批边、2D DOM/SVG 缓存；1000 节点 2D compact/详细；
- **安全**：显式保存、自动备份、只读模式、撤销/重做；无云端、无账号、无外部 AI、无 npm 运行时依赖、无 CDN/外网。

## 右侧栏按模块切换（最新）

- 搜索框常驻；右侧标签：节点 / 关系 / 路径 / 过程 / 索引 / 性能 / 空间（3D）。一次只显示一个模块，索引/设置等不再一直堆在侧栏。
- 点击 2D 节点自动切「节点」；进入 3D 自动切「空间」；顶栏「过程」切「过程」。

## 2D 节点交互（最新）

- **多选**：`Shift` / `Ctrl`（⌘）+ 点击；`Shift` + 拖空白框选；`Ctrl+A` 全选可见节点；`Esc` 或点空白清除；底部选择条显示数量。
- **整组拖动**：多选后拖任一选中节点一起移动（仅 2D 位置、不改父级；一次撤销）。
- **复制节点**：`Ctrl+D` / 右键「复制节点」/ 选择条；复制节点副本（标题加「 副本」，同父级、位置偏移）、内容/类型/颜色/重点、资源引用、选中节点之间的内部关系；不复制外部关系/子节点；副本 3D 未放置。
- **删除**：`Delete`/`Del`（先确认；多选一次确认/撤销）。
- **改父级**：右键节点 →「改父级…」→ 点击新父节点（不能选自己/子孙；Esc/空白取消）；右键「设为顶层（无父级）」；侧栏父节点下拉与单选拖拽改父级仍可用；多选拖拽只移动不换父级。
- **关系编辑**：单击 2D 关系线/标签（或右键关系线）打开关系弹窗，改起点/终点/类型/标签/备注或删除；右键节点 →「添加关系…」→ 点击另一个节点 → 在弹窗确认类型；或「编辑已有关系」；全部走撤销。
- 测试：`v4/tests/phase6-interactions-smoke.js`（无头 Edge + 临时数据），旧 smoke 回归。

## 触屏操控（最新）

- 2D：单指拖空白平移、单指拖节点/过程；双指捏合缩放 + 平移；tap 选中；长按节点约 600ms 打开右键菜单。
- 3D：浏览下单指旋转、双指捏合缩放/平移相机；捏合不写节点/截面，不 dirty。
- 触屏只改变视图或按原规则拖动节点/过程；仍需 Ctrl+S；只读不可编辑；鼠标操作不变。

## 快速开始（Windows）

1. 安装 **Node.js**（`node.exe` 在 PATH；开发机 Node 24）。不需要安装 OneNote。
2. 从 Releases 下载 `KnowledgeSpace-v4-20261226.zip`（或使用源码构建）→ 解压到新目录。
3. 双击 **`KnowledgeSpace.exe`**（启动器）：
   - 检查 `127.0.0.1:48830`，没有服务则隐藏启动 `node v4\server.js`；
   - 打开/激活 Edge `--app` 窗口；否则用默认浏览器；
   - 托盘菜单：打开 Knowledge Space / 默认浏览器 / 数据目录 / 服务状态与日志 / 退出。
4. 首次是空库；点「新建根节点」。**保存用按钮或 Ctrl+S**（无自动保存）。
5. 数据在解压目录的 `data\v4\knowledge.json`（首次保存才创建；**本仓库不含用户数据**）。

没有 `KnowledgeSpace.exe` 时也可以：`cd v4` → `node server.js` → 打开 `http://127.0.0.1:48830/`。

## 截图

| 3D 与多 SpatialMap | 研究截面 Workspace |
|---|---|
| ![3D](v4/screenshots/71-multimap-3d-main.png) | ![Section Workspace](v4/screenshots/22-workspace-a-members-ports.png) |

| PDF 离线阅读 | 内容搜索与索引 |
|---|---|
| ![PDF Reader](v4/screenshots/41-pdf-reader-page1.png) | ![Content Search](v4/screenshots/49-content-search-hits.png) |

| 过程（2D） | 3D 过程 |
|---|---|
| ![Process 2D](v4/screenshots/63-process-2d.png) | ![Process 3D](v4/screenshots/65-process-3d.png) |

更多截图在 `v4/screenshots/`（01–78，按阶段）。

## 使用文档

- [用户使用说明书](KnowledgeSpace-v4-使用说明书.md)
- [包说明（内容清单、验证摘要、限制）](PACKAGE-README-v4.md)
- 开发/API/测试详述：[v4/README.md](v4/README.md)
- 分阶段实现说明：[docs/V4-PHASE1-NOTES.md](docs/V4-PHASE1-NOTES.md) … [V4-PHASE5E-NOTES.md](docs/V4-PHASE5E-NOTES.md)、[V4-LAUNCHER-NOTES.md](docs/V4-LAUNCHER-NOTES.md)
- 第三方组件许可：[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)（Three.js r128 MIT、PDF.js 3.11.174 Apache-2.0）

## 仓库结构

```
KnowledgeSpace.exe          启动器（WinForms/Tray；源码在 v4/launcher）
v4/
  server.js                 Node 本地 HTTP 服务（无 npm 依赖）
  web/                      原生前端、model、3D/PDF/OneNote/过程/多空间
    vendor/                 Three.js r128、PDF.js 3.11.174 + LICENSE/cmaps/fonts
  tests/                    Node 测试 + 无头 Edge smoke（合成数据/临时目录）
  screenshots/              阶段截图
  connectors/onenote.ps1    只读 OneNote COM 连接器（UTF-8 with BOM）
  start-v4.bat              开发启动
docs/V4-*.md                各阶段说明
KnowledgeSpace-v4-使用说明书.md
PACKAGE-README-v4.md
THIRD-PARTY-NOTICES.md
```

**不包含**：用户数据 `data/`（真实知识、备份、index/cache）、旧 v3 代码/数据/exe/旧 zip、任务/回执、PoC、日志、临时文件。数据、真实 OneNote 与旧 v3 未被修改或上传。

## 验证

- 自动化：各阶段 Node 测试（21 个文件，Phase 1–5E）与无头 Edge smoke（9 个旧 smoke + 各阶段 smoke）通过；旧 v3 23 个测试保持通过（回执记录）。
- 5E 最终阶段：`phase5e-multimap` 16 项 + phase5e 浏览器 smoke 通过；真实 `data/v4` 哈希未变。
- 5C 真实 OneNote 只读：status / hierarchy / page 读取成功（真实 `NavigateTo`/导入未人工执行）。
- 从最终 zip 全新解压后验证：`/api/health` 200、首页 200、`phase5e-multimap` 16 项通过；`onenote.ps1` BOM 保留。
- 详见 `v4/README.md`、各 `docs/V4-*` 与 `PACKAGE-README-v4.md`。

## 已知限制（如实）

- **规格 §13 的 15 项 v1 最终人工验收尚未逐项签字**；真实 GPU 3D 性能、真实 OneNote `NavigateTo`/导入/引用未做人工完整验收（自动化/mock 与真实只读部分已验证）。
- 无云端/协作/自动保存/多标签合并；无 OCR；PDF 无编辑/批注/内嵌密码输入、单页模式；内容搜索是本地字面量（中文子串/多词同页 AND，50 条上限）。
- OneNote 导入为纯文本快照（图片/手写为占位），不随 OneNote 更新；无 OneNote/PowerShell 时面板不可用但应用可用；`onenote.ps1` 的 UTF-8 BOM 不能丢。
- 截面平面目前用数值/预设编辑（无 3D 拖拽平面）；pinned 只投影不改 3D 坐标；不做 Section-aware 布局（只预览 `sectionImpact`）；跨 map 无交点。
- 多空间 active 不持久化（刷新回首空间）；camera 不自动回写；2D 布局全局共享。
- 1000 节点 3D 未专项优化；>1000 未专项；无头软件 WebGL 不代表真实 GPU。
- 过程不进 Section/Workspace/端口/路径/搜索分组；3D 过程只读（质心锚点）；内部空间完整 UI 未做（节点全可见）。
- 启动器依赖 Node；端口固定 48830；无自定义图标/签名/开机自启。
- 完整列表见用户说明书 §9 / `PACKAGE-README-v4.md` §5。

## 许可

本项目自身未声明开源许可证。第三方组件许可见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。  
（如不使用即保留所有权利；第三方许可仅适用于对应 vendors。）
