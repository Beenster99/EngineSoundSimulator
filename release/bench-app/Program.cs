using System;
using System.Drawing;
using System.IO;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace BenchApp
{
    // Engine Sound Bench: the listening bench (the "bench" folder beside this
    // exe) in its own window. The folder is served as https://bench.local/ so
    // the page loads its sounds exactly as it does on the web.
    static class Program
    {
        [STAThread]
        static void Main()
        {
            ApplicationConfiguration.Initialize();
            Application.Run(new BenchWindow());
        }
    }

    class BenchWindow : Form
    {
        readonly WebView2 view = new WebView2 { Dock = DockStyle.Fill };

        public BenchWindow()
        {
            var version = typeof(Program).Assembly.GetName().Version;
            Text = $"Engine Sound Bench {version.Major}.{version.Minor}.{version.Build}";
            ClientSize = new Size(1280, 860);
            MinimumSize = new Size(800, 600);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(20, 22, 26);
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
            Controls.Add(view);
            Load += async (s, e) => await Start();
        }

        async Task Start()
        {
            string root = Path.Combine(AppContext.BaseDirectory, "bench");
            if (!File.Exists(Path.Combine(root, "index.html")))
            {
                MessageBox.Show(this, "The \"bench\" folder is missing. Keep Engine Sound Bench.exe in the folder it was unzipped to.",
                    "Engine Sound Bench", MessageBoxButtons.OK, MessageBoxIcon.Error);
                Close();
                return;
            }
            try
            {
                // Keep the browser data out of Program Files and away from the exe
                string data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "EngineSoundBench");
                var options = new CoreWebView2EnvironmentOptions("--autoplay-policy=no-user-gesture-required");
                var env = await CoreWebView2Environment.CreateAsync(null, data, options);
                await view.EnsureCoreWebView2Async(env);
            }
            catch (WebView2RuntimeNotFoundException)
            {
                MessageBox.Show(this, "This needs Microsoft Edge WebView2, which comes with Windows 10 and 11. " +
                    "Install it from https://go.microsoft.com/fwlink/p/?LinkId=2124703 and try again.",
                    "Engine Sound Bench", MessageBoxButtons.OK, MessageBoxIcon.Error);
                Close();
                return;
            }
            var core = view.CoreWebView2;
            core.SetVirtualHostNameToFolderMapping("bench.local", root, CoreWebView2HostResourceAccessKind.Allow);
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreDefaultContextMenusEnabled = false;
            // Links to other sites open in the normal browser
            core.NewWindowRequested += (s, e) =>
            {
                e.Handled = true;
                try { System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(e.Uri) { UseShellExecute = true }); } catch { }
            };
            core.Navigate("https://bench.local/index.html");
        }
    }
}
