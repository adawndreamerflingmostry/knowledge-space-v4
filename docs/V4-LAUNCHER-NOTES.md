# Knowledge Space v4 · 启动器说明（2026-12-26）

## 文件

- `OneNoteMindMap\KnowledgeSpace.exe` — 启动器（WinForms 托盘程序，C# 5 / .NET Framework 4，csc 编译）
- `OneNoteMindMap\v4\launcher\Launcher.cs` — 源码
- `OneNoteMindMap\v4\logs\launcher-server.log` — 启动器拉起服务时的 Node 日志
- 桌面快捷方式：`知识空间 v4.lnk`（目标 `KnowledgeSpace.exe`，工作目录 `OneNoteMindMap`）
- 开发启动（未改）：`v4\start-v4.bat` / `node v4\server.js`；旧 v3 `OneNoteMindMap.exe` 冻结不动。

## 行为

1. 单实例（命名 Mutex `KnowledgeSpaceV4.Launcher`）：已有一个启动器在托盘时，再次双击只会激活已有 Edge 应用窗口（标题含 `Knowledge Space`）或新开窗口，不再起第二个托盘/服务。
2. 启动时先 GET `http://127.0.0.1:48830/api/health`：
   - 返回含 `knowledge-space-v4` → 复用已有服务（`ownsServer=false`）；
   - 端口被其它程序占用但非 v4 → 报错，不启动；
   - 未监听 → 在 PATH / 常见目录找 `node.exe`，以 `WorkingDirectory=v4` 隐藏启动 `node server.js`（`CreateNoWindow=true`，stdout/stderr 写入 `v4\logs\launcher-server.log`），轮询健康最多 25 秒；失败则停止自己启动的进程并提示日志位置。
3. 打开 Edge 应用窗口：若已有标题含 `Knowledge Space` 的 Edge 窗口，`ShowWindow/SetForegroundWindow` 激活；否则 `msedge.exe --app=http://127.0.0.1:48830/`；找不到 Edge 用默认浏览器打开 URL。
4. 托盘（图标为系统应用图标）：
   - 双击：激活/打开应用窗口；
   - 右键：打开 Knowledge Space / 在默认浏览器中打开 / 打开数据目录 / 查看服务状态与日志位置 / 退出；
   - 退出：若服务由启动器启动则先结束该 Node 进程；若为外部服务，仅退出启动器（菜单文字会区分）。
5. 启动器**不读写** `data/v4`、不保存知识；保存仍由应用内 Ctrl+S/保存按钮完成。打开数据目录只调用 Explorer。

## 已验证（本机）

- **冷启动**：停止 48830 后运行 `KnowledgeSpace.exe` → 启动器进程（1 个）+ Node 服务（1 个，`"E:\nodejs\node.exe" server.js`）+ Edge 窗口 `Knowledge Space v4 · Phase 3+4+5A`；`GET /api/health` 200；日志出现 `---- server healthy ----`。
- **单实例**：再次运行 `KnowledgeSpace.exe` → 启动器仍 1 个、Node 仍 1 个、窗口被激活（未重复起服务）。
- **数据安全**：真实 `data/v4/knowledge.json` 在冷启动/单实例测试前后 SHA-256 不变（`13F35314…FA87`，rev2，用户自己的 6 节点数据）；启动器不写数据。
- **未自动化验证**：托盘图标/菜单的真实鼠标点击、退出时结束自身 Node、无 Edge 回退默认浏览器、无 Node 报错弹窗（逻辑已写，需人工点一下托盘菜单确认）。
- 启动器未改旧 v3 任何文件；新增的 `v4\logs` 仅为服务日志目录；`start-v4.bat` 保留。

## 已知限制

- 依赖本机 Node.js（本机 `E:\nodejs\node.exe`，环境 PATH 可找到）；Node 不在 PATH/常见目录时启动器会提示，需安装或设置 `NODE_EXE` 环境变量。
- 图标为系统默认应用图标；无自定义图标/签名；非 MSI 安装包；不自动开机启动。
- 端口固定 48830；如果该端口被非 v4 程序占用会报错（不会自动换端口）。
- 退出启动器若服务是外部启动的，会保留外部 Node 服务（需自行停止/或改用启动器冷启动）。
- 启动器启动的 Node 日志不自动轮转。
