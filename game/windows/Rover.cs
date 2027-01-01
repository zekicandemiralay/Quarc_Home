// "Quarc Rover.exe": starts the program behind the app without a console, and
// stands for it beside the clock, where it can be opened and closed. Started
// again, it only shows the app that is running.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Threading;
using System.Windows.Forms;

static class Rover
{
    static readonly string Here = AppDomain.CurrentDomain.BaseDirectory;
    static string given;  // flags for trying it out, such as --pretend

    static Process Start(string flags)
    {
        var how = new ProcessStartInfo(Path.Combine(Here, @"node\node.exe"),
            "\"" + Path.Combine(Here, @"app\game\play.mjs") + "\" --app --phone " + flags + " " + given)
        {
            UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true, WorkingDirectory = Path.Combine(Here, "app"),
        };
        return Process.Start(how);
    }

    // The language last chosen in the app; Turkish until then.
    static string Say(string turkish, string english)
    {
        try
        {
            var prefs = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"QuarcHome\rover\prefs.json");
            if (File.ReadAllText(prefs).Contains("\"language\":\"en\"")) return english;
        }
        catch (IOException) { }
        return turkish;
    }

    [STAThread]
    static void Main(string[] args)
    {
        given = string.Join(" ", args.Where(a => a.StartsWith("--")));
        bool first;
        // The installer looks for this too: it does not replace what is running.
        using (new Mutex(true, "QuarcRover", out first))
        {
            if (!first) { Start("--again"); return; }
            Application.EnableVisualStyles();
            var program = Start("--led");
            var closing = DateTime.MaxValue;
            // Closing the line to it ends it: it stops the robot's wheels and gives back its settings.
            Action close = () =>
            {
                if (closing != DateTime.MaxValue) return;
                closing = DateTime.Now;
                program.StandardInput.Close();
            };
            var open = new ToolStripMenuItem("", null, (s, e) => Start("--again"));
            var end = new ToolStripMenuItem("", null, (s, e) =>
            {
                var sure = MessageBox.Show(
                    Say("Robot olduğu yerde kalır. Uygulama yeniden açılana kadar zamanı gelince temizlemez.", "The robot stays where it is. It will not clean at set times until the app is started again."),
                    Say("Uygulama kapansın mı?", "Close the app?"), MessageBoxButtons.OKCancel, MessageBoxIcon.None);
                if (sure == DialogResult.OK) close();
            });
            var menu = new ContextMenuStrip();
            menu.Items.AddRange(new ToolStripItem[] { open, end });
            menu.Opening += (s, e) => { open.Text = Say("Aç", "Open"); end.Text = Say("Uygulamayı kapat", "Close the app"); };
            using (var icon = new NotifyIcon { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath), Text = "Quarc Rover", ContextMenuStrip = menu, Visible = true })
            using (var look = new System.Windows.Forms.Timer { Interval = 400, Enabled = true })
            {
                icon.MouseClick += (s, e) => { if (e.Button == MouseButtons.Left) Start("--again"); };
                look.Tick += (s, e) =>
                {
                    if (program.HasExited) { icon.Visible = false; Application.Exit(); }
                    else if (closing != DateTime.MaxValue && (DateTime.Now - closing).TotalSeconds > 20) program.Kill();
                };
                // Windows is being shut down.
                Microsoft.Win32.SystemEvents.SessionEnding += (s, e) => { close(); program.WaitForExit(4000); };
                Application.Run();
            }
        }
    }
}
