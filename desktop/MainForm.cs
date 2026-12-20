using System.Diagnostics;
using System.Runtime.InteropServices;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace D365DevAdminHub.Desktop;

public sealed class MainForm : Form
{
    private const string VirtualHost = "app.d365hub.local";
    private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    private readonly WebView2 _webView = new() { Dock = DockStyle.Fill };
    private readonly NativeHost _nativeHost = new();

    public MainForm()
    {
        Text = "D365 DevAdmin Hub — Windows Native";
        Width = 1080;
        Height = 760;
        MinimumSize = new Size(460, 600);
        BackColor = Color.FromArgb(15, 23, 42);
        StartPosition = FormStartPosition.CenterScreen;

        int useDark = 1;
        DwmSetWindowAttribute(Handle, DWMWA_USE_IMMERSIVE_DARK_MODE, ref useDark, sizeof(int));

        Controls.Add(_webView);
        Load += OnFormLoad;
    }

    private async void OnFormLoad(object? sender, EventArgs e)
    {
        var userDataDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "D365DevAdminHub",
            "WebView2");

        var env = await CoreWebView2Environment.CreateAsync(null, userDataDir);
        await _webView.EnsureCoreWebView2Async(env);
        _nativeHost.AttachUiContext(this, env);

        var wwwPath = Path.Combine(AppContext.BaseDirectory, "www");
        _webView.CoreWebView2.SetVirtualHostNameToFolderMapping(
            VirtualHost,
            wwwPath,
            CoreWebView2HostResourceAccessKind.Allow);

        _webView.CoreWebView2.AddHostObjectToScript("nativeHost", _nativeHost);

        _webView.CoreWebView2.NewWindowRequested += (_, args) =>
        {
            args.Handled = true;
            if (!string.IsNullOrWhiteSpace(args.Uri))
            {
                Process.Start(new ProcessStartInfo(args.Uri) { UseShellExecute = true });
            }
        };

        _webView.CoreWebView2.Settings.AreDevToolsEnabled = true;
        _webView.CoreWebView2.Settings.IsStatusBarEnabled = false;
        _webView.Source = new Uri($"https://{VirtualHost}/sidepanel/sidepanel.html");
    }
}
