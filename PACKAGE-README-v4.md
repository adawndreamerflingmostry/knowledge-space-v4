# Knowledge Space v4 · 最终阶段包（2026-12-26）

**版本**：`Knowledge Space v4 · Phase 3+4+5A+5B+5C+5D+5E`  
**包名**：`KnowledgeSpace-v4-20261226.zip`  
**适用**：Windows 10/11（开发/验证环境：Windows 10、Node 24、Edge、OneNote 2016、无头 SwiftShader）

---

## 1. 快速开始

1. 解压本包到一个新目录（路径可含中文；不要覆盖旧的 OneNoteMindMap 旧版）。
2. 确保本机有 **Node.js**（`node.exe` 在 PATH 中；开发机 `E:\nodejs\node.exe`）。
3. 双击 **`KnowledgeSpace.exe`**（或先创建它的桌面快捷方式；本包不携带桌面 .lnk，因盘符可能变化）。
4. 启动器会：
   - 检查 `http://127.0.0.1:48830/`（已运行 v4 则复用；否则隐藏启动 `node v4\server.js`）；
   - 打开/激活 Edge `--app` 窗口；无 Edge 时用默认浏览器；
   - 托盘常驻（打开/默认浏览器打开/数据目录/服务状态与日志/退出）。
5. 首次为空库；点「新建根节点」开始。**保存用按钮或 Ctrl+S**（无自动保存）。
6. 数据保存在解压目录 `data\v4\knowledge.json`（**首次保存才创建**；本包不含用户数据）。

> 开发/调试：`cd v4` → `node server.js`（或 `start-v4.bat`）→ 浏览器打开 `http://127.0.0.1:48830/`。  
> 只读：URL 加 `?readonly=1` 或 `node v4/server.js --readonly`。

---

## 2. 功能覆盖（最终阶段）

- **基础**：2D 思维导图/父子/自由布局/颜色/重点/隐藏；逻辑关系 9 类；节点资源（linked/managed）；保存/备份/撤销/只读/冲突/导入导出资源；内部空间节点全部可见（不再隐藏内部子树）。
- **5A**：3D 直接编辑（工具栏、拖节点、移动/旋转截面、约束/吸附/锁定/快捷键/撤销）+ WinForms 托盘启动器 `KnowledgeSpace.exe`。
- **5B**：PDF.js 3.11.174 本地离线阅读（翻页/缩放/跳页/缩略图侧栏/错误/加密/扫描件提示）；TXT/MD/PDF 文本抽取；本地内容索引（`data/v4/index`）；内容搜索（页码/片段/跳转/安全高亮）；PDF 首页缩略图缓存（`data/v4/cache/thumbnails`）；只读/缺失/清理。
- **5C**：OneNote 可选只读连接器（目录浏览/预览/打开/一次性导入新节点/仅引用到选中节点；不写回、不同步、不启动必需）；关系过滤（2D/3D 共用，类型+layer）；路径探索（有向/无向/跳数/结构边/过滤；BFS+有限备选；2D/3D 高亮）；轻美化。
- **5D**：Processes（过程）数据/2D 卡片/派生连线/编辑/拖拽/撤销/只读；3D 八面体标记/连线/过程层；500 节点/1000 关系基准与优化（3D InstancedMesh/合批边/按需渲染/标签 LOD、2D DOM/SVG 缓存）；1000 节点 2D compact/详细切换；自动/手动性能模式。
- **5E**：多 SpatialMap（新建/重命名/复制当前/删除/切换；每个空间独立 nodePositions/camera/sections(mapId)）；active map 视图状态（不写 knowledge；刷新回首 map）；空间管理/快捷切换/空空间提示；3D 编辑/布局/截面/Workspace/过程锚点按 active map；2D 全局不变。

> 各阶段实际行为、验证与限制：`docs\V4-PHASE1..5E-NOTES.md`；开发 README：`v4\README.md`。用户向总说明：`KnowledgeSpace-v4-使用说明书.md`。

---

## 3. 包内容

| 路径 | 内容 |
|---|---|
| `KnowledgeSpace.exe` | v4 启动器（WinForms/Tray，C# 5 编译） |
| `v4/server.js`、`v4/start-v4.bat` | Node 本地服务（无 npm 依赖）与开发启动 |
| `v4/launcher/Launcher.cs` | 启动器源码 |
| `v4/connectors/onenote.ps1` | 只读 OneNote 连接器（**UTF-8 with BOM 必须保留**） |
| `v4/onenote-connector.js` | OneNote 连接器服务端模块 |
| `v4/web/` | 原生前端/模型/渲染、`vendor/three.min.js`（r128）、`vendor/pdfjs/`（3.11.174，含 LICENSE） |
| `v4/tests/` | Node 测试与无头 Edge smoke（合成数据/临时 data） |
| `v4/screenshots/` | 各阶段验证截图（01..78，含重生成） |
| `v4/README.md` | 开发/功能/API/测试/限制详述 |
| `docs/V4-*.md` | Phase 1–5E 及启动器说明（含负责人真实 OneNote 补充） |
| `KnowledgeSpace-v4-使用说明书.md` | 最终用户使用说明书 |
| `PACKAGE-README-v4.md` | 本文件 |
| `THIRD-PARTY-NOTICES.md` | 第三方组件许可摘要 |

**排除**：用户数据 `data/`（含真实 `knowledge.json`、backups、files、index、cache、logs）、旧 v3（`web/`、`src/`、`tests/`、`tools/`、`OneNoteMindMap.exe`、旧 README/说明书/zip）、旧设计文档/任务/回执、`prototype/` PoC、`v4/logs`、临时文件。  
旧 v3 已冻结；不迁移旧数据；真实 OneNote 不写入/不移动/不改名/不删除；v4 可在无 OneNote 环境使用。

---

## 4. 测试/验证摘要（2026-12-26）

- Phase 5E 回执：`phase5e-multimap` 16 checks 通过；phase5e 浏览器 smoke PASSED；v4 全部 Node 测试（21 文件）通过；旧浏览器 smoke 9 个通过；旧 v3 23 个测试通过。
- 负责人复核：5E 实际运行 `phase5e-multimap` 16 项与 `phase5e-smoke` 通过（0 异常），真实 `data/v4` 哈希前后一致；已用启动器重启至 Phase 5E。
- Phase 5C 负责人额外真实 OneNote 只读验证：status/hierarchy/page 读取成功；修复 PS1 UTF-8 BOM、OneNote 页面 XML 解析；未执行真实 NavigateTo/导入。
- 5B 负责人复核：phase5b Node 28 项 + smoke 通过；真实 `data/v4` 未变。
- 5D 负责人复核：phase5d-process 17 项、phase5d-perf 19 项、phase5d smoke PASSED；真实数据未变。
- 这些测试均使用临时 data/随机端口/临时 profile/合成数据，不依赖用户真实数据；本包不含测试运行产物（日志/临时）。

> **未完成/未签字**：规格 §13 的 15 项 v1 最终验收中「真实用户场景/人工逐项点验」尚未正式签字；自动化/无头 smoke 覆盖大部分技术路径。详见 `docs/V4-PHASE5E-NOTES.md` 及以下限制。

---

## 5. 已知限制（摘要；详细见说明书/各阶段 NOTES）

- 无云/协作/自动保存/多标签合并；本地单用户。
- 无 OCR；PDF 无编辑/批注/内嵌密码输入；PDF 单页模式；页面缩略图前 40 页仅在内存；内容搜索为字面量（中文子串/多词同页 AND，50 条上限）。
- OneNote 快照纯文本（图片/手写为占位），不随 OneNote 更新；真实 `NavigateTo`/导入/引用未自动化测试；无 OneNote 时面板不可用但不影响应用；OneNote 连接器依赖 OneNote 2016 COM + Windows PowerShell；`onenote.ps1` 的 BOM 不能丢。
- 截面/平面通过数值/预设编辑（无 3D 拖拽平面）；pinned 只投影不改 3D 坐标；不自动升为几何；Section 不参与布局优化（只预览 `sectionImpact`）；跨 map 无交点。
- 3D 编辑：无多选/框选，节点无独立 X/Y/Z 轴手柄；pinned 快捷关联仍走侧栏/弹窗。
- 多 map：active 不持久化（刷新回首 map）；camera 不自动回写；每 map 不独立 2D 布局/过滤预设；无跨 map 合并/移动。
- 性能：1000 节点 3D 未专项优化；>1000 未专项；无头软件 WebGL 不代表真实 GPU；3D 标签贪心避让。
- 过程：不进入 Section/Workspace/端口/`sectionImpact`/路径/搜索分组；无过程间连线/自动推导；3D 过程只读（质心锚点）；证据仅文本/单行 JSON。
- 内部空间完整 UI 未实现（v4 节点全部可见；标签/轻量组织）；旧 v3 来源空间/空间节点/旧布局不迁移。
- 启动器依赖 Node；端口固定 48830；自定义图标/签名/开机自启未做；旧 v3 的 C# 托盘 exe 不包含。
- **最终验收**：规格 §13 的 15 项尚未人工逐项签字；真实 GPU 3D 性能未复测。

---

## 6. 旧 v3 归档关系

- 旧 v3 应用、旧数据、旧备份、旧文档/zip **不在此包**；仍保留在开发机工作区（旧 v4 之前的 zip 与归档）。
- 本包是独立的新应用；**不要**把 v4 的 `data/v4` 与旧 `data/knowledge.json` 混用；旧 v3 不再启动/不迁移。
- 真实 OneNote 笔记本/页面与旧 v3 数据在本次工作中未被删除/改写。

---

*最终阶段包 · 2026-12-26*
