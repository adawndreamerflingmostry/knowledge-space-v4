# Knowledge Space v4 · Phase 1 说明（新增文档，不改旧 docs）

> 对应实现：`OneNoteMindMap/v4/`（服务、前端、测试、README）。
> 回执：`OneNoteMindMap-WorkBuddy-receipt-v4-phase1.md`。
> 本文件记录 Phase 1 的数据协议、规则决策与后续接口，供 Phase 2+ 参考。旧 v3 文档/代码/数据未修改。

## 1. 范围与边界

- Phase 1 交付一个**不需要 OneNote** 的独立 v4 应用：空库起步、2D 思维导图、逻辑关系、资源表与节点-资源关联、保存/读取/备份/回滚、只读模式。
- 不做 v3→v4 迁移；不读旧 `data/knowledge.json`；不写 OneNote；不修改旧 `web/`、`tests/`、`tools/`、`src/`、`exe`、旧 README/说明书/zip、旧 docs。
- 不做 3D / Research Section / 自动布局 / 文件预览 / 托管复制 / OneNote 连接器（Phase 2+）。
- 已拍板规则在数据层落实：
  - 内部空间/标签不隐藏任何节点（`metadata.tags` 仅标签；无隐藏子树规则）。
  - 2D 布局与未来 3D 坐标分离：`layouts[]` 存 2D，`spatialMaps[]` 预留 3D。
  - 3D 导图父子关系后续加可选结构层；Phase 1 只维护 `mapParentId/mapOrder` 与 2D 树边。
  - 布局 vs 截面：Phase 1 不做；预留 `spatialMaps`/`researchSections`。

## 2. 数据文件

- 默认：`OneNoteMindMap/data/v4/knowledge.json`；备份：`data/v4/backups/knowledge-<timestamp>.json`。
- 与旧 `data/knowledge.json`、`data/backups/` 完全隔离（目录不同；v4 代码不引用旧路径）。
- 数据文件不存在时打开为空库，不写盘；首次保存创建文件（`revision=1`）。
- 每次覆盖保存先把旧文件原始字节备份到 `backups/`，再写临时文件 + rename 原子替换；任何校验/写入失败保留原文件。

## 3. 协议摘要

- 顶层：`format="knowledge-space"`, `version=4`, `revision`, `savedAt`, `nodes`, `relations`, `processes`, `resources`, `nodeResourceLinks`, `layouts`, `settings`, `spatialMaps`, `researchSections`, `createdAt`, `updatedAt`。
- Node：`id/type/title/content/contentFormat/mapParentId/mapOrder/metadata{tags,custom,nodeColor,emphasis}/createdAt/updatedAt`。无 OneNote `source/containerId`。
- Resource：`id/kind/title/storage/locator/mime/size/hash/addedAt/updatedAt/meta`。`kind` 9 类（onenote-page、onenote-section、pdf、txt、markdown、image、url、folder、file）；`storage` 默认 `linked`，`managed` 仅记录。
- NodeResourceLink：`id/nodeId/resourceId/role/isPrimary/order/createdAt`；多对多；每节点最多一个 `isPrimary`。
- Relation：`id/from/to/type/layer/label/note/evidence/style/spaceIds/createdAt/updatedAt`；9 类型同 v3。
- Process：保留数组与唯一 id；无 UI。
- Layout：默认 `{id:"layout-main", name:"默认 2D 导图", type:"mindmap-2d", nodes:{id:{x,y}}, hiddenNodeIds:[]}`；坐标仅 2D。

校验（`v4/web/model.js` `validateKnowledge`）拒绝：格式/版本不符、id 重复、父子悬空/自引用/环、关系端点缺失或自连、未知关系类型、未知资源类型/存储模式、关联引用缺失、每节点多个主资源、布局/隐藏引用不存在节点、非有限坐标等。所有写操作构造新文档后整体校验。

## 4. 操作规则

- 删除节点：移除节点 + 其关系 + 其资源关联；**不删资源、不删外部文件**；子节点回退到被删节点父级（根被删则子节点变顶层）；清理布局位置与隐藏标记；可撤销。
- 删除资源：移除资源记录与其全部关联；不删外部文件；可撤销。
- 移除关联：只删 `nodeResourceLinks` 记录；资源保留。
- 主资源：`linkResource` / `updateLink` 设置 `isPrimary:true` 时清除同节点其他主资源；校验兜底。
- 改父级：排除自身与后代（防环）；新位置排到目标父级末尾。
- 隐藏：`hiddenNodeIds` 仅当前 2D 视图；隐藏节点不隐藏子节点，子节点提升到最近可见祖先/顶层。
- 折叠：前端内存 Set，不写数据；折叠隐藏后代（UI 行为）。
- 撤销/重做：前端快照栈（≤80），覆盖节点/父子/位置/隐藏/关系/资源/关联/颜色/重点；不含外部文件、视图状态、磁盘历史。
- 只读：`?readonly=1`（客户端）或 `--readonly`（服务端 403）；只读下所有变更入口禁用/拒绝，仍可浏览与搜索。

## 5. 服务 API

- `GET /api/health`、`GET /api/knowledge`、`POST /api/knowledge`、`GET /api/backups`；静态 `/` 等。
- 保存请求 `{knowledge, baseRevision}`；`baseRevision` 必须等于服务器当前 revision（空库为 0）；成功服务器设置 `revision=旧+1`、`savedAt=now`；冲突 409；校验失败 400；损坏数据 500 且不覆盖；只读 403。

## 6. 验证

- `node v4/tests/model.test.js` → 通过。
- `node v4/tests/server.test.js` → 通过（临时数据目录）。
- `node v4/tests/browser-smoke.js` → 通过，0 console error / 0 异常；5 张截图在 `v4/screenshots/`（临时数据目录，自动清理）。
- 旧 `tests/*.test.js` 23 个 → 全部通过（未改动旧测试）。

## 7. Phase 2 待办接口

- 资源打开/预览/重新定位、`missing` 运行时状态、managed 文件复制到 `data/v4/files/`。
- OneNote 可选连接器（只读打开/一次性导入；不写回、不阻塞启动）。
- 内部空间/标签 UI（不隐藏节点）。
- 3D SpatialMap 与 Research Section（复用 Phase 0 PoC 几何/布局纯函数）；布局预览列出截面成员/交点变化 + 确认 + 撤销。
- 服务端事务/备份索引/指定备份恢复；可选自动保存策略。
