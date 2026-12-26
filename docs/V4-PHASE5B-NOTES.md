# Knowledge Space v4 · Phase 5B 说明（PDF 离线阅读 / 文本抽取 / 内容索引与搜索 / 缩略图缓存）

日期：2026-12-26
范围：v4 独立应用（`v4/`）。未修改旧 v3 任何文件/数据/测试/文档/zip/C#/exe，未改启动器，未写/连接 OneNote，未新增 npm 运行时依赖，运行时无 CDN/外网。

---

## 1. PDF.js 本地 vendored

| 项 | 值 |
|---|---|
| 包 | `pdfjs-dist@3.11.174`（npm registry tarball `pdfjs-dist-3.11.174.tgz`） |
| 构建 | legacy UMD：`legacy/build/pdf.min.js` + `legacy/build/pdf.worker.min.js` |
| 许可 | Apache-2.0（`v4/web/vendor/pdfjs/LICENSE`） |
| 本地目录 | `v4/web/vendor/pdfjs/` |
| 文件与大小 | `pdf.min.js` 377,116 B；`pdf.worker.min.js` 1,133,660 B；`cmaps/` 169 个文件 1,167,747 B；`standard_fonts/` 16 个文件 780,306 B；`LICENSE` 10,174 B；`VERSION.txt`；合计 3,469,003 B（≈3.3 MB） |

运行时规则：
- 仅首次打开阅读器/索引 PDF 时由 `web/pdf-reader.js` 动态注入 `/vendor/pdfjs/pdf.min.js`（不在首页加载，无 CDN）。`GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.js'`。
- `getDocument({ isEvalSupported:false, disableAutoFetch:true, disableStream:true, disableRange:true, cMapUrl:'/vendor/pdfjs/cmaps/', cMapPacked:true, standardFontDataUrl:'/vendor/pdfjs/standard_fonts/', useSystemFonts:false, enableXfa:false, verbosity:0 })`。
- 不渲染 annotation/link 层：PDF 内链接不会自动打开、也不可点击；不执行 PDF 内嵌 JS/eval；不加载远程字体/图片。
- 中文渲染依赖本地 `cmaps/`（Adobe/CJK CMap）与 `standard_fonts/`；未嵌入字体的中文 PDF 由 PDF.js 用本地 CMap 映射，无外网请求。若 PDF 内嵌字体本身缺失/损坏，PDF.js 只能尽力回退。
- smoke 已断言：页面加载后所有请求 URL 均以本地 `http://127.0.0.1:<port>/`（或 `blob:`/`data:`/`about:`）开头，外部请求数 0；`pdfjsLib.version === '3.11.174'`；网络记录中 `/vendor/pdfjs/pdf.min.js` 与 `/vendor/pdfjs/pdf.worker.min.js` 均来自本地。

---

## 2. 服务端 API 与目录（`v4/server.js`）

新增目录（全部位于 `--data` 指定目录下，测试用 `%TEMP%` 临时目录）：
- 索引缓存：`<data>/index/text-index.json`（原子写：临时文件 + rename；写前校验；`ensureInsideDataDir` 防符号链接/越界）。
- 缩略图缓存：`<data>/cache/thumbnails/<resourceId>.png` + `<resourceId>.json`（meta：`resourceId/size/mtime/locatorPath/width/height/bytes/createdAt`）。
- 与 `knowledge.json`、`backups/`、`files/` 完全分离；不写 knowledge，不进入备份。

路由（仅 127.0.0.1，仅解析已保存资源 id，不接受任意路径参数）：

| 方法/路径 | 行为 |
|---|---|
| `GET/HEAD /api/resources/pdf?id=` | 返回已保存 PDF 资源二进制（`application/pdf`，`no-store`，`nosniff`）。linked/managed 走同一解析；缺失 404 `missing`；非 PDF 415；非绝对 linked 路径 400；超过 `--max-pdf-bytes`（默认 100MB）413 `too-large`；未知 id 404。 |
| `GET /api/text-index` | 读取索引。`{ok, exists, corrupted, index, errors, size, readonly}`；文件损坏/结构非法时 `corrupted:true` 且 `index:null`，可重建覆盖。 |
| `POST /api/text-index` | 保存索引（body 可为 `{index}` 或索引本身）。`--readonly` → 403；body 上限 50MB（可 `maxIndexBody` 配置）→ 413；严格校验（format/version/resources/kind/status/pages/字符上限/资源数上限/资源 id 安全）→ 400；成功后原子写，服务端设置 `updatedAt`。 |
| `POST /api/text-index/clear` | 删除 `index/text-index.json`（`--readonly` 403）。 |
| `GET /api/resources/thumbnail?id=` | 返回已缓存 PNG。无缓存 404 `not-cached`；文件 size/mtime 或 locatorPath 与 meta 不一致 → 404 `stale`（不自动删除，只提示重建）；PNG 校验失败 404 `invalid-cache`；非 PDF 415；未知 id/非法 id 400/404。 |
| `POST /api/resources/thumbnail` | body `{id, png}`（base64 或 data URL）。`--readonly` 403；校验 PNG 魔数/IHDR 尺寸（≤2048px）/大小（≤2MB）/资源存在且文件存在；原子写 PNG + meta（记录当前 size/mtime/locatorPath）。 |
| `POST /api/cache/thumbnails/clear` | 只删除 `cache/thumbnails/` 下符合 `<safe-id>.(png|json)` 的文件；`--readonly` 403。 |
| `GET /api/health` | `features` 新增 `pdf/textIndex/thumbnails/readonly`；保留 `phase:2` 以兼容旧测试。 |

安全/只读：
- `--readonly` 下 GET PDF/索引/缩略图可用；所有索引/缩略图写接口返回 403；不创建 index/cache 目录。
- 路径：资源 id 需匹配 `^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`；索引/缩略图文件名由服务端固定目录 + 校验后的 id 组成；写入前 `realpath` 校验仍在 data 目录内。
- 旧 `/api/resources/preview?id=` 对 PDF 仍返回 415 `not-previewable`（Phase 2 行为不变）；旧测试全部保持通过。
- 新增 CLI：`--max-pdf-bytes <n>`（或 `V4_MAX_PDF_BYTES`），用于限制应用内阅读 PDF 大小（默认 100MB）。

---

## 3. 纯模块 `v4/web/text-index.js`（UMD，浏览器与 Node 共用）

- 索引格式：`{ format:'ks-text-index', version:1, updatedAt, resources:{ <id>:{ kind, title, hash, size, mtime, indexedAt, status, pages:[{page,text}], chars, pageCount, truncated, error, errorCode } } }`。
- 常量上限：`MAX_PAGES=500`、`MAX_PAGE_CHARS=120000`、`MAX_TOTAL_CHARS=2000000`、`MAX_RESOURCES=2000`、`MAX_QUERY_CHARS=200`、`MAX_TERMS=8`、`MAX_RESULTS=50`、`SNIPPET_RADIUS=64`。
- `validateIndex`：严格校验并清洗（只保留已知字段）；`createEntry` 按上限截断（`truncated → status partial`）；`missing/unsupported/error` 不保留文本。
- `isEntryStale(entry, resource, stat)`：未索引/类型变化/大小或 mtime 变化/文件缺失/文件恢复/错误条目文件变化 → 过期；文件缺失仍缺失、错误条目文件未变 → 不过期（增量跳过；重建强制重算）。
- `parseQuery`：去控制字符、trim；空 → `empty`；>200 字符 → `query-too-long`；按空白分词（最多 8 个，去重，大小写不敏感）；所有字符按字面量处理，不做正则/不 eval。
- `searchIndex`：**同页 AND**：所有词必须出现在同一页/同一文本（大小写不敏感、中文按子串、英文/多词按子串 AND）；跳过 `missing/unsupported/error` 与已不在 knowledge 的资源；每页最多 1 条命中；上限 50，`total/truncated` 提示；结果按资源标题、资源 id、页码稳定排序。
- 片段：`makeSnippet` 取首个命中位置前后 64 字符、压缩空白；`renderSnippetHtml` 对片段与标题做 HTML 转义，仅 `<mark>` 为受控标签（XSS 安全）；`titleHtml` 同样转义。
- `stripMarkdown`：去 frontmatter、代码围栏标记（保留代码文本）、行内代码标记、图片→alt、链接→文字、HTML 标签、标题/引用/列表/强调标记；保留可读正文。
- `isThumbnailStale(meta, stat, locatorPath)`：meta 缺失/文件缺失/大小或 mtime 变化/重定位 → 过期。

---

## 4. PDF 阅读器（`v4/web/pdf-reader.js` + `#pdfReaderModal`）

- 入口：资源库/节点资源项的「预览」（PDF 预览弹窗提供主按钮「在应用内阅读」+ 保留「用系统默认程序打开」）、资源库「阅读」、节点资源「在应用内阅读」、内容搜索命中点击。
- 功能：单页 canvas 渲染（DPR 适配，最高 2×）；上一页/下一页；页码输入跳页；总页数；放大/缩小（±20%，25%–600%）；适合宽度；适合页面；键盘 ←/→/PageUp/PageDown 翻页、`+`/`-` 缩放、`Esc` 关闭；页面缩略图侧栏（按需生成前 40 页缩略图，点击跳页，内存缓存；其余页显示页码按钮仍可跳转）；加载中可取消；窗口 resize 自动重排（fit 模式）。
- 错误/边界：损坏/无效 PDF（`invalid-pdf`/`parse-failed`）→ 错误面板 + 用系统程序打开 + 重试；文件缺失（`missing`）→ 错误面板 + 重新定位入口（只读时提示不可重定位）；加密（PDF.js `PasswordException`）→ 明确提示「需要密码；应用内暂不支持密码输入，请用系统程序打开」；超过 500 页（`too-many-pages`）或 100MB / 服务端 `--max-pdf-bytes`（`too-large`）→ 提示用系统程序打开；渲染超时 20s 取消（`render-timeout`）；扫描件/无文本层：仍可阅读并显示「未检测到文本层（可能是扫描件）」提示。
- 关闭时取消渲染任务、`doc.destroy()`、`loadingTask.destroy()`，清空页面/缩略图缓存；阅读不修改 PDF/资源/knowledge。
- 「用系统程序打开」保留：调用现有 `/api/resources/open`；`--dry-open` 下不真正启动进程（smoke 验证 toast 含 dry-run）。

---

## 5. 内容索引构建（`v4/web/app.js` 侧栏「内容索引 · 本地全文搜索」面板）

- 仅显式点击按钮触发写入：`更新索引`（增量：只处理新增/变化/缺失/文件恢复的资源，跳过未变；删除已不存在资源的索引条目）、`重建索引`（清空条目后重算全部可索引资源）、`取消`（当前批次完成后停止并保存已完成条目）、`清空索引`（二次确认后删除 `index/text-index.json`）。
- 索引来源：`txt`（`/api/resources/preview` 读取，512KB 截断标记 `truncated`）、`markdown`（同上原文 + `stripMarkdown`）、`pdf`（`/api/resources/pdf` + 本地 PDF.js 逐页 `getTextContent()`；`pdfItemsToText` 合并文本项：英文/数字间补空格、中文保持连续，避免 CJK 被空格拆散；上限 500 页 / 200 万字符，超限 `truncated`）。
- 不索引：image/url/onenote/folder/不支持类型；缺失文件记为 `missing`，加密/损坏/超限记为 `error`（含 `errorCode`），不阻塞其它资源；扫描件记 `ok` 且 `chars:0`（面板不报错，搜索无内容命中）。
- 进度/状态：面板显示已索引资源数、PDF/TXT/MD 分类、页/段数、字符数、缓存大小、更新时间、待更新数量、进度条与当前资源名、错误/缺失/截断列表（最多 8 条 + 其余计数）。
- 持久化：POST `/api/text-index` 保存到 `<data>/index/text-index.json`；刷新/重开页面后自动读取并可直接搜索；损坏时提示可重建；只读模式禁用全部索引按钮，已有索引仍可搜索，无索引时提示「只读模式：尚无内容索引，不能建立索引」。
- 不自动构建/自动写盘（搜索不会触发索引写）。

## 6. 内容搜索（沿用并扩展 `renderSearch`）

- 现有节点/资源标题命中保留；结果分组：`节点 (n)`、`资源 (n)`、`内容命中 (n)`。
- 每条内容命中显示：类型标签（PDF/TXT/MD）、资源标题、位置（PDF「第 N 页」/文本「文本」）、片段（转义 + `<mark>` 高亮，带前后省略号）。
- 点击：PDF → 打开阅读器并跳到该页（缺失时阅读器错误面板提供重新定位）；TXT/MD → 打开预览弹窗并用安全 DOM 高亮命中词（`mark.search-hit-mark`）并滚动到首个命中；其它类型回退到编辑资源弹窗。
- 规则：大小写不敏感、中文子串、多词同页 AND、特殊字符按字面量、空查询清空、超长（>200）提示、结果上限 50 并提示截断、无结果提示；输入防抖（内存搜索即时）。
- 缺失资源：索引中为 `missing` 无文本不产生命中；若索引后文件被移走，点击旧命中 → 阅读器/预览显示缺失 + 重新定位入口。
- 搜索不写任何数据；只读可搜索已有索引。

## 7. 缩略图缓存

- 生成：打开 PDF 阅读器首屏渲染完成后（非只读）自动把第 1 页渲染为宽 220px PNG 并 POST 缓存（若已有新鲜缓存则跳过）；资源库每条 PDF 也有「生成缩略图」按钮（不打开阅读器，用 PDF.js 离屏渲染第 1 页后缓存）；只读模式不生成、不写缓存。
- 展示：资源库 PDF 条目通过 fetch 读取 `/api/resources/thumbnail` 成功才显示（无缓存/过期显示 PDF 占位，不产生 404 控制台噪声）；PDF 预览弹窗显示已缓存首页缩略图。
- 失效：服务端按 meta 中 `size/mtime/locatorPath` 与当前文件/资源比较；文件变化、重新定位（locatorPath 变化）或缓存损坏 → 404 `stale`/`invalid-cache`，前端显示占位并可重新生成（重新定位后旧 meta 因 locatorPath 不同自动失效）；缺失文件不生成；资源删除后 GET 返回 404 且缓存不可访问。
- 清理：资源库「清理缩略图缓存」二次确认后删除缓存目录中的 png/json（只读禁用），不影响 PDF/资源/节点。
- 缩略图不进入 knowledge.json/备份；页面缩略图（阅读器侧栏）仅内存缓存，不落盘。

---

## 8. 测试与验证

Node（全部通过）：
- 新增 `v4/tests/phase5b-pdf-index.test.js`：28 项检查通过。覆盖：`validateIndex`（格式/版本/字段/越界/非法 id/未知字段剥离）、`createEntry`（截断/partial/missing/error/pdf 多页）、set/remove/prune、`isEntryStale` 全分支、`parseQuery`（空/空白/控制字符/超长/大小写/去重/8 词上限/特殊字符字面量）、`findMatches`/`makeSnippet`/`renderSnippetHtml` XSS 转义、`searchIndex`（大小写/中文子串/同页 AND/页码/片段/高亮/上限截断/排序/跳过错误缺失/跳过已删资源/标题与片段转义）、`stripMarkdown`、`indexStats`、`staleResources`、`isThumbnailStale`、`isValidId`、`formatBytes`；服务端：`/api/resources/pdf`（linked 二进制、HEAD、缺失/非 PDF/超大 413/相对路径 400/未知 id/旧 preview 兼容）、`/api/text-index`（初始缺失、校验失败 400、原子写无 tmp 残留、body 上限 413、GET 回读、损坏 JSON/结构非法报告、重建覆盖、清空）、缩略图（GET/POST/非法 id/非法 PNG/尺寸超限/超大/非 PDF/缺失、缓存命中、文件变化 stale、重生成、清理仅删合法缓存、body 上限 413）、只读服务器（读可用、四类写全部 403、文件不变）、数据隔离（knowledge 哈希不变、无备份、仅新增 index/cache 目录、无越界文件）、合成 PDF 结构校验。
- 回归：v4 Phase 1–5A 全部 Node 测试通过（model/server/phase2/phase3/phase4/phase5a）；旧 v3 23 个测试通过（23/23）。

浏览器 smoke（无头 Edge + 临时 data + 随机端口 + 临时 profile + 合成 fixture；无外网；真实数据不触碰）：
- 新增 `v4/tests/phase5b-smoke.js`：通过，0 console.error / 0 异常 / 0 外部请求。覆盖：初始无索引（不自动写盘）、搜索前仅标题命中 + 建立索引提示、资源库 PDF 操作与占位缩略图、PDF 预览弹窗「在应用内阅读」+「用系统默认程序打开」、本地 PDF.js 打开并真实渲染（canvas 非白像素校验）、翻页/跳页/缩放/适合宽度/适合页面、页面缩略图侧栏与点击跳页、系统打开 dry-run、Esc 关闭、损坏/缺失/扫描件/超大错误提示与按钮、索引更新（7 个可索引资源：PDF 3 页文本抽取、TXT/MD 抽取、扫描件 0 字符、损坏/超大/缺失记为错误不阻塞、image/url 跳过）、无变化增量跳过、TXT 变化后仅重算该资源、重建、刷新后索引持久化可搜索、内容命中分组/页码/片段/高亮、多词同页 AND、中文子串、特殊字符/空/超长/无结果、XSS 片段安全、点击 PDF 命中跳第 2 页、索引后文件缺失的重新定位提示、TXT/MD 命中预览高亮、节点/资源搜索行为保留、缩略图库内显示/改文件失效/按钮重生成/清理、只读服务器（读+搜索已有索引、按钮禁用、不写缩略图/索引、四类写 403、无索引只读提示）、真实 `data/v4` 与旧 v3 哈希前后一致。
- 回归：`browser-smoke.js`、`phase2-smoke.js`、`phase3-smoke.js`、`phase4-smoke.js`、`phase5a-smoke.js`、`context-menu-smoke.js` 全部通过（0 异常）。
- 截图（`v4/screenshots/`，新编号 39..53）：`39-resource-library.png`、`40-pdf-preview-modal.png`、`41-pdf-reader-page1.png`、`42-pdf-reader-page2-fitpage.png`、`43-pdf-reader-thumbs-sidebar.png`、`44-pdf-reader-error-corrupt.png`、`45-pdf-reader-missing.png`、`46-pdf-reader-scanned-notice.png`、`47-pdf-reader-too-large.png`、`48-index-built-status.png`、`49-content-search-hits.png`、`50-search-jump-page2.png`、`51-txt-preview-highlight.png`、`52-thumbnail-library.png`、`53-readonly-pdf-search.png`。

运行命令（在 `v4/` 下）：
```
node tests/phase5b-pdf-index.test.js
node tests/phase5b-smoke.js
```

---

## 9. 未做 / 限制

- 不做 OCR：扫描件/无文本层 PDF 可阅读但无内容索引；不执行 PDF 内嵌 JS、不渲染链接/注释层（PDF 内链接不可点击）、不加载远程资源。
- 加密 PDF 仅提示不支持应用内密码输入并引导系统程序打开（未实现密码输入框）。
- 阅读器为单页模式（非连续滚动）；页面缩略图侧栏仅生成前 40 页（其余页显示页码按钮可跳转）；页面缩略图不落盘。
- 搜索为本地字面量全文检索（大小写不敏感、中文子串、多词同页 AND）；不做语义向量/embedding/模糊纠错/正则；每次内容命中按页最多 1 条，最多返回 50 条。
- 只读模式不构建内存索引（仅搜索已有索引并提示）。
- 索引/缩略图缓存不随资源删除自动清理磁盘文件（索引在下次更新/重建时移除条目；缩略图仅在有清理按钮时清理，且删除后不可访问）。
- 未修改 knowledge 模型/字段；未改启动器/C#/exe/旧 v3。
- 真实 `data/v4` 由用户运行实例使用；全部测试仅使用 `%TEMP%` 临时数据 + 合成 fixture 并在结束后清理。
