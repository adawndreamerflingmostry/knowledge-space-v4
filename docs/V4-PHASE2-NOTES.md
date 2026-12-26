# Knowledge Space v4 · Phase 2 说明（新增文档，不改旧 docs）

> 对应实现：`OneNoteMindMap/v4/`（`server.js`、`web/model.js`、`web/preview.js`、`web/app.js`、`web/index.html`、`web/styles.css`、新增 tests、README、screenshots）。
> 回执：`OneNoteMindMap-WorkBuddy-receipt-v4-phase2.md`。
> 本文件记录 Phase 2 的模型扩展、API、安全规则、删除/清理规则、验证与限制。旧 v3 文档/代码/数据未修改。

## 1. 范围与边界

- 在 Phase 1 基础上增量实现：文件资源选择/托管复制、TXT/Markdown/图片预览、系统程序打开、缺失检查与重新定位、linked ↔ managed、待清理区与安全清理。
- 不重写 2D 导图；不修改旧 v3 任何文件/数据；不迁移旧数据；不连接/不写 OneNote；不引入 npm/外网/CDN；不做 3D / Section / 自动布局 / 内部空间 / PDF 内嵌阅读 / 文本索引 / 缩略图。
- 测试只使用系统临时 data 目录与临时源文件；不读写真实 `data/v4/`；不停止用户占用 48830 的服务（测试用随机端口）。
- 向后兼容：Phase 1 v4 文档（无 `pendingCleanup`、无 managed 字段）可正常加载/校验/保存/操作。

## 2. 模型扩展（`v4/web/model.js`）

- `Resource`：
  - `storage`: `linked`（默认）| `managed`；
  - managed：`locator.path` = 相对托管根路径 `<resourceId>/<safeName>`；`locator.originalPath` 保留原路径仅追溯/显示；复制时写 `mime/size/hash`（`sha256:<hex>`）；`meta.originalName`、`meta.managedAt`；
  - linked：`locator.path` 为外部绝对路径（保持 Phase 1 行为）；
  - missing 是运行时状态（由 `GET /api/resources/status` 返回），不写死进文档、不参与删除/校验。
- 顶层新增可选 `pendingCleanup: [{id, resourceId, title, relativePath, size, deletedAt}]`：
  - 新空文档 `createEmptyKnowledge` 默认 `[]`；旧文档缺省仍通过 `validateKnowledge`；
  - 校验：数组、条目 id 唯一、`resourceId/title` 字符串、`relativePath` 安全相对路径、`size` 数字或 null、`deletedAt` 有限数字；
  - `isSafeRelativePath`：拒绝绝对路径、盘符、`..`、`.`、空段、`//`、尾分隔符、NUL。
- 新增纯函数：`isSafeRelativePath`、`setResourceManaged`、`removePendingCleanup`；`deleteResource` 对 managed 资源追加 `pendingCleanup` 条目（linked 不加）。
- 删除/撤销规则：
  - 移除关联只删 link；删除节点沿用 Phase 1（资源与文件不删）；
  - 删除 linked 资源：删记录 + links，**永不删外部文件**，不进 pendingCleanup；
  - 删除 managed 资源：删记录 + links，文件不立即删 → 进入 `pendingCleanup`；
  - 撤销资源删除可恢复记录/关联/pendingCleanup 文档状态，但**不会自动重建已清理的文件**；文件复制/清理不可撤销（UI 明确提示）。

## 3. 服务端 API（`v4/server.js`，仅 127.0.0.1）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/fs/pick-file` | Windows 原生文件选择（PowerShell OpenFileDialog，固定脚本、超时默认 180s）；返回 `{ok,path,name,size,mime}`；取消 `{ok:false,error:'cancelled'}`；超时 504；禁用/无桌面 501 `picker-unavailable`；只读不写数据；支持 `--disable-picker` / 注入 `options.picker`，测试不弹真实窗 |
| POST | `/api/files/managed` | body `{resourceId, sourcePath, fileName?}`；校验 resourceId、sourcePath 为绝对存在文件、大小上限（默认 50MB）；`sanitizeFileName`（basename、非法字符→_、去首尾点、限 120、Windows 保留名前缀 _）；复制到 `data/v4/files/<resourceId>/<safeName>`，重名加 `-1/-2`；临时文件复制 + sha256 后 rename，失败清临时文件；不覆盖、不删源；返回 `{relativePath,size,mime,hash,originalName,managedAt}`；错误 `invalid-resource-id/invalid-source-path/source-missing/source-not-file/too-large/copy-failed`；只读 403 |
| GET | `/api/resources/preview?id=` | 只按已保存 knowledge 解析，不接受 path 参数。`txt/markdown`：UTF-8 去 BOM、读前 512KB（`truncated`）、NUL 检测 `415 binary-not-text`、空文本正常；`image`：仅 raster png/jpg/jpeg/gif/webp/bmp、≤10MB，返回二进制 + 正确 `Content-Type` + `nosniff`，SVG `415 unsupported-image`，过大 `413 too-large`；`pdf`/其他 `415 not-previewable` + `action:'open'`；缺失 `404 missing`；未知资源 `404 resource-not-found` |
| POST | `/api/resources/open` | body `{id}`；只按已保存资源解析；`url` 仅 http/https（`invalid-url`）；`folder` 打开资源管理器；文件交系统默认程序；OneNote `400 not-supported`；缺失 `404 missing`；`spawn` 参数数组；支持 `--dry-open` / 注入 `options.opener`，测试不真启动程序；只读允许 |
| GET | `/api/resources/status` | 只读、不写 knowledge；文件类 stat → `{exists,missing,size,mtime,kind:'file'|'folder',storage}`；url/onenote → `{exists:null,missing:false,kind:'reference',storage}`；相对路径等非法路径 → `{exists:false,missing:true,error:'invalid-path'}` |
| POST | `/api/cleanup` | body `{entryId}` 或 `{entryIds, confirm:true}`；必须 `confirm:true`（否则 `400 confirmation-required`）；仅删 `data/v4/files/` 内对应 managed 文件：`isInside` + `lstat` 非符号链接/非目录 + `realpath` 在 files 根内，越界/符号链接/目录/失败 `400 cleanup-failed` + results；未知条目 `404 entry-not-found`；文件已不存在 `{ok:true,alreadyMissing:true}`；只读 403 |

- `GET /api/health` 返回 `phase: 2` 与 `features:{preview,open,managed,cleanup,picker}`。
- CLI：`--port --data --host --readonly --disable-picker --dry-open`；env：`V4_PORT V4_DATA_DIR V4_READONLY V4_DISABLE_PICKER V4_DRY_OPEN`。
- `createV4Server({dataDir, quiet, readonly, disablePicker, dryOpen, maxManagedBytes, maxPreviewTextBytes, maxPreviewImageBytes, picker, opener})` 供测试注入。
- 未知 API 404、错误方法 405；静态服务仅 `v4/web/` 且禁止路径穿越。

## 4. 前端（`v4/web/`）

- `preview.js`：UMD 安全 Markdown 渲染器（标题/列表/粗斜体/行内与围栏代码/引用/链接/hr/段落；先 escape 所有文本，raw HTML 不解释；不生成 img/script/iframe；仅 `http/https` URL 生成 `<a target="_blank" rel="noopener noreferrer">`，其他协议/含引号空格 URL 降级纯文本；支持 `\r\n`）。
- `index.html` / `styles.css`：新增预览弹窗、重新定位弹窗、待清理区、缺失/状态徽标、tiny 按钮与预览排版样式；更新只读横幅、资源弹窗托管行与帮助说明。
- `app.js`：
  - 资源弹窗：文件类显示路径 +「选择本地文件…」+「复制到托管目录」；勾选托管时先调 `/api/files/managed` 成功才保存为 managed，失败不保存；已有 managed 显示相对路径并锁定路径；url/OneNote 引用保留；
  - 节点卡片/节点详情/资源库：显示 kind、linked/managed、主资源、关联数、缺失徽标、预览/打开/重新定位…/复制到托管/检查状态按钮；
  - 预览弹窗：TXT 等宽、Markdown 安全渲染、图片 blob、PDF 提示 + 打开按钮、加载/错误/缺失状态、Esc/遮罩/关闭并释放 objectURL；
  - 打开：缺失且非只读时提示并自动打开重新定位弹窗；OneNote 提示暂不支持；
  - 重新定位：只改 locator（保持 ID/标题/关联/角色/主资源），保存后自动写盘 + 重新检查状态；linked 可保持 linked 或复制为 managed；managed 重新复制；
  - 复制到托管：已有 linked 资源可一键转换（自动保存，原文件保留）；
  - 删除 managed：确认文案明确进入待清理；待清理区逐个/全部清理需二次确认并明确不可撤销，清理成功后移除条目并自动保存；
  - 只读：预览/打开/状态可用；编辑/复制/重定位/清理禁用且函数入口拒绝；
  - `window.__v4` 暴露 Phase 2 函数供 smoke 测试。

## 5. 测试与验收

- `node v4/tests/model.test.js` → 通过（Phase 1 回归）。
- `node v4/tests/server.test.js` → 通过（Phase 1 回归）。
- `node v4/tests/phase2-model.test.js` → 通过。
- `node v4/tests/phase2-server.test.js` → 通过（符号链接子测试本机权限跳过，代码保留 lstat/realpath 防护）。
- `node v4/tests/phase2-preview.test.js` → 通过。
- `node v4/tests/browser-smoke.js` → 通过，0 error（Phase 1 回归）。
- `node v4/tests/phase2-smoke.js` → 通过，0 error；新增 6 张截图 `06-preview-txt.png`、`07-preview-markdown.png`、`08-preview-image.png`、`09-missing-relocate.png`、`10-managed-cleanup.png`、`11-readonly-preview.png`。
- 旧 `OneNoteMindMap/tests/*.test.js` 23 个 → 全部通过。
- 真实数据隔离：测试全部用 `os.tmpdir()` 临时目录并在结束时清理；未创建/读写 `data/v4/`；旧 `data/knowledge.json` 哈希与 Phase 1 基线一致（回执列明）。

## 6. 未做 / 已知限制

- PDF 内嵌阅读、文本索引、缩略图缓存、SVG 内嵌预览（后续 Phase 5 / 安全策略）。
- OneNote 连接器/打开/写回（仍仅手动引用）。
- 拖拽上传 / 浏览器直接上传到托管目录；文件夹选择（picker 仅文件）；managed 转回 linked。
- 新资源弹窗中托管复制发生在保存 knowledge 之前，放弃未保存修改可能留下未引用托管副本（不自动清理；README 已说明）。
- 删除 managed 后撤销恢复记录但不重建已清理文件；清理不可撤销。
- 文件选择依赖 Windows PowerShell/桌面会话；打开依赖系统默认程序。
- 无自动保存、无冲突合并、备份不自动清理、无多标签并发锁、无认证（仅 127.0.0.1）。
