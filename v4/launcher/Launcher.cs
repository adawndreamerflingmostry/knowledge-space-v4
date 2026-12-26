// Knowledge Space v4 launcher (Windows tray). C# 5 / .NET Framework 4.
// Starts the local Node v4 server hidden (if not already running), opens the
// Edge app window, and keeps a tray icon for open/stop/exit. It never touches
// knowledge data itself; the Node server and the UI own that.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Threading;
using System.Windows.Forms;

namespace KnowledgeSpaceV4
{
    internal static class Program
    {
        [STAThread]
        private static void Main(string[] args)
        {
            bool createdNew;
            using (Mutex mutex = new Mutex(true, "KnowledgeSpaceV4.Launcher", out createdNew))
            {
                if (!createdNew)
                {
                    // A launcher is already in the tray; just bring up / open the app.
                    Launcher.ActivateOrOpenApp();
                    return;
                }
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Launcher launcher = new Launcher();
                if (!launcher.EnsureServer())
                {
                    return;
                }
                launcher.InitTray();
                launcher.OpenApp();
                Application.Run(launcher);
            }
        }
    }

    internal sealed class Launcher : ApplicationContext
    {
        private const string HostUrl = "http://127.0.0.1:48830/";
        private const string HealthUrl = "http://127.0.0.1:48830/api/health";
        private const int Port = 48830;

        private readonly string _root;
        private readonly string _v4Dir;
        private readonly string _logDir;
        private readonly string _logPath;

        private NotifyIcon _tray;
        private Process _serverProcess;
        private bool _ownsServer;
        private string _nodePath;
        private bool _exiting;

        public Launcher()
        {
            _root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
            _v4Dir = Path.Combine(_root, "v4");
            _logDir = Path.Combine(_v4Dir, "logs");
            _logPath = Path.Combine(_logDir, "launcher-server.log");
        }

        // ---------------- server lifecycle ----------------

        public bool EnsureServer()
        {
            if (IsHealthy()) return true;

            if (IsPortOpen())
            {
                MessageBox.Show(
                    "端口 " + Port + " 已被其它程序占用，但不是 Knowledge Space v4 服务。\r\n" +
                    "请先关闭占用该端口的程序，再重新启动。",
                    "Knowledge Space v4", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return false;
            }

            _nodePath = FindNode();
            if (_nodePath == null)
            {
                MessageBox.Show(
                    "没有找到 node.exe。\r\n" +
                    "Knowledge Space v4 需要 Node.js 运行时（本机测试版本为 Node 24）。\r\n" +
                    "请安装 Node.js 或把 node.exe 加入 PATH 后重试。",
                    "Knowledge Space v4", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return false;
            }

            string serverJs = Path.Combine(_v4Dir, "server.js");
            if (!File.Exists(serverJs))
            {
                MessageBox.Show(
                    "找不到 v4 服务文件：\r\n" + serverJs + "\r\n" +
                    "请确认启动器位于 OneNoteMindMap 项目根目录、v4 目录完整。",
                    "Knowledge Space v4", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return false;
            }

            try
            {
                Directory.CreateDirectory(_logDir);
                AppendLog("---- launcher starting node server ----");
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = _nodePath;
                psi.Arguments = "server.js";
                psi.WorkingDirectory = _v4Dir;
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                psi.StandardOutputEncoding = System.Text.Encoding.UTF8;
                psi.StandardErrorEncoding = System.Text.Encoding.UTF8;

                _serverProcess = new Process();
                _serverProcess.StartInfo = psi;
                _serverProcess.OutputDataReceived += delegate(object s, DataReceivedEventArgs e)
                {
                    if (e.Data != null) AppendLog(e.Data);
                };
                _serverProcess.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e)
                {
                    if (e.Data != null) AppendLog("[err] " + e.Data);
                };
                _serverProcess.Start();
                _serverProcess.BeginOutputReadLine();
                _serverProcess.BeginErrorReadLine();
                _ownsServer = true;

                bool ok = WaitHealthy(25000);
                if (!ok)
                {
                    string detail = _serverProcess.HasExited
                        ? "服务进程已退出（退出码 " + _serverProcess.ExitCode + "）。"
                        : "服务启动超时。";
                    StopOwnedServer();
                    MessageBox.Show(
                        "Knowledge Space v4 服务启动失败。\r\n" + detail + "\r\n" +
                        "日志：" + _logPath + "\r\n" +
                        "也可以先手动运行 v4\\start-v4.bat 查看报错。",
                        "Knowledge Space v4", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    return false;
                }
                AppendLog("---- server healthy ----");
                return true;
            }
            catch (Exception ex)
            {
                StopOwnedServer();
                MessageBox.Show(
                    "启动 Knowledge Space v4 失败：\r\n" + ex.Message + "\r\n" +
                    "日志：" + _logPath,
                    "Knowledge Space v4", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return false;
            }
        }

        private void StopOwnedServer()
        {
            try
            {
                if (_ownsServer && _serverProcess != null && !_serverProcess.HasExited)
                {
                    _serverProcess.Kill();
                    _serverProcess.WaitForExit(2000);
                }
            }
            catch { /* ignore */ }
            _ownsServer = false;
        }

        private bool WaitHealthy(int timeoutMs)
        {
            Stopwatch sw = Stopwatch.StartNew();
            while (sw.ElapsedMilliseconds < timeoutMs)
            {
                if (_serverProcess != null && _serverProcess.HasExited) return false;
                if (IsHealthy()) return true;
                Thread.Sleep(250);
            }
            return false;
        }

        public static bool IsHealthy()
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(HealthUrl);
                req.Timeout = 1200;
                req.ReadWriteTimeout = 1200;
                req.Proxy = null;
                using (WebResponse resp = req.GetResponse())
                using (StreamReader sr = new StreamReader(resp.GetResponseStream(), System.Text.Encoding.UTF8))
                {
                    string body = sr.ReadToEnd();
                    return body.IndexOf("knowledge-space-v4", StringComparison.Ordinal) >= 0;
                }
            }
            catch
            {
                return false;
            }
        }

        private static bool IsPortOpen()
        {
            TcpClient c = new TcpClient();
            try
            {
                IAsyncResult ar = c.BeginConnect("127.0.0.1", Port, null, null);
                bool connected = ar.AsyncWaitHandle.WaitOne(450);
                if (!connected) return false;
                c.EndConnect(ar);
                return true;
            }
            catch
            {
                return false;
            }
            finally
            {
                try { c.Close(); } catch { /* ignore */ }
            }
        }

        // ---------------- paths / open app ----------------

        private static string FindNode()
        {
            string env = Environment.GetEnvironmentVariable("NODE_EXE");
            if (!string.IsNullOrEmpty(env) && File.Exists(env)) return env;

            string path = Environment.GetEnvironmentVariable("PATH") ?? "";
            string[] parts = path.Split(';');
            for (int i = 0; i < parts.Length; i++)
            {
                string dir = parts[i].Trim().Trim('"');
                if (dir.Length == 0) continue;
                try
                {
                    string candidate = Path.Combine(dir, "node.exe");
                    if (File.Exists(candidate)) return candidate;
                }
                catch { /* invalid PATH entry */ }
            }

            string[] common = new string[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "nodejs", "node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "nodejs", "node.exe"),
                @"C:\nodejs\node.exe"
            };
            for (int i = 0; i < common.Length; i++)
            {
                if (!string.IsNullOrEmpty(common[i]) && File.Exists(common[i])) return common[i];
            }
            return null;
        }

        private static string FindEdge()
        {
            string[] paths = new string[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Microsoft", "Edge", "Application", "msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Microsoft", "Edge", "Application", "msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Microsoft", "Edge", "Application", "msedge.exe")
            };
            for (int i = 0; i < paths.Length; i++)
            {
                if (File.Exists(paths[i])) return paths[i];
            }
            return null;
        }

        public static bool ActivateOrOpenApp()
        {
            try
            {
                Process[] procs = Process.GetProcessesByName("msedge");
                for (int i = 0; i < procs.Length; i++)
                {
                    try
                    {
                        if (procs[i].MainWindowHandle != IntPtr.Zero &&
                            procs[i].MainWindowTitle != null &&
                            procs[i].MainWindowTitle.IndexOf("Knowledge Space", StringComparison.OrdinalIgnoreCase) >= 0)
                        {
                            ShowWindow(procs[i].MainWindowHandle, 9);
                            SetForegroundWindow(procs[i].MainWindowHandle);
                            return true;
                        }
                    }
                    catch { /* ignore one process */ }
                }
            }
            catch { /* ignore */ }

            try
            {
                string edge = FindEdge();
                if (edge != null)
                {
                    ProcessStartInfo psi = new ProcessStartInfo();
                    psi.FileName = edge;
                    psi.Arguments = "--app=" + HostUrl;
                    psi.UseShellExecute = false;
                    Process.Start(psi);
                    return true;
                }
                Process.Start(HostUrl);
                return true;
            }
            catch
            {
                return false;
            }
        }

        public void OpenApp()
        {
            if (!IsHealthy())
            {
                EnsureServer();
            }
            ActivateOrOpenApp();
        }

        // ---------------- tray ----------------

        public void InitTray()
        {
            _tray = new NotifyIcon();
            _tray.Icon = SystemIcons.Application;
            _tray.Text = "Knowledge Space v4";
            _tray.Visible = true;

            ContextMenuStrip menu = new ContextMenuStrip();
            menu.Items.Add("打开 Knowledge Space", null, delegate { OpenApp(); });
            menu.Items.Add("在默认浏览器中打开", null, delegate
            {
                try { Process.Start(HostUrl); } catch { /* ignore */ }
            });
            menu.Items.Add("打开数据目录", null, delegate { OpenDataDir(); });
            menu.Items.Add("查看服务状态 / 日志位置", null, delegate { ShowStatus(); });
            menu.Items.Add(new ToolStripSeparator());
            string exitText = _ownsServer ? "退出（停止由启动器启动的 v4 服务）" : "退出启动器（外部启动的 v4 服务保持运行）";
            menu.Items.Add(exitText, null, delegate { ExitLauncher(); });

            _tray.ContextMenuStrip = menu;
            _tray.DoubleClick += delegate { OpenApp(); };
        }

        private void OpenDataDir()
        {
            try
            {
                string dataDir = Path.Combine(_root, "data", "v4");
                if (Directory.Exists(dataDir)) Process.Start("explorer.exe", dataDir);
                else Process.Start("explorer.exe", _root);
            }
            catch { /* ignore */ }
        }

        private void ShowStatus()
        {
            bool healthy = IsHealthy();
            bool running = _serverProcess != null && !_serverProcess.HasExited;
            string mode = _ownsServer ? "由启动器启动" : "外部启动（启动器退出不会停止它）";
            string text =
                "Knowledge Space v4\r\n" +
                "状态：" + (healthy ? "运行中" : "未运行 / 无法连接") + "\r\n" +
                "地址：" + HostUrl + "\r\n" +
                "服务：" + (running ? "Node 进程运行中（" + mode + "）" : mode) + "\r\n" +
                "Node：" + (_nodePath ?? "(未由启动器启动)") + "\r\n" +
                "数据目录：" + Path.Combine(_root, "data", "v4") + "\r\n" +
                "服务日志：" + _logPath + "\r\n\r\n" +
                "说明：启动器不直接读写知识数据；保存由应用内 Ctrl+S / 保存按钮完成。";
            MessageBox.Show(text, "Knowledge Space v4", MessageBoxButtons.OK, MessageBoxIcon.Information);
        }

        private void ExitLauncher()
        {
            if (_exiting) return;
            _exiting = true;
            if (_ownsServer)
            {
                StopOwnedServer();
            }
            try { if (_tray != null) { _tray.Visible = false; _tray.Dispose(); } } catch { /* ignore */ }
            ExitThread();
        }

        // ---------------- helpers ----------------

        private static void AppendLog(string line)
        {
            try
            {
                string dir = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "v4", "logs");
                Directory.CreateDirectory(dir);
                string file = Path.Combine(dir, "launcher-server.log");
                string entry = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "  " + line + Environment.NewLine;
                lock (typeof(Launcher))
                {
                    File.AppendAllText(file, entry, System.Text.Encoding.UTF8);
                }
            }
            catch { /* logging must never break launch */ }
        }

        [System.Runtime.InteropServices.DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        [System.Runtime.InteropServices.DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    }
}
