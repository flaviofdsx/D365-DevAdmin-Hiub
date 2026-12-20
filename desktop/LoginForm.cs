using System.Net;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace D365DevAdminHub.Desktop;

public sealed class LoginForm : Form
{
    private readonly WebView2 _webView = new() { Dock = DockStyle.Fill };
    private readonly string _orgUrl;
    private readonly CoreWebView2Environment _env;
    private bool _completed;

    public List<Cookie> CapturedCookies { get; } = new();

    public LoginForm(string orgUrl, CoreWebView2Environment env)
    {
        _orgUrl = orgUrl.TrimEnd('/');
        _env = env;

        Text = $"Entrar no Dynamics 365 — {_orgUrl}";
        Width = 540;
        Height = 680;
        StartPosition = FormStartPosition.CenterParent;
        Controls.Add(_webView);

        Load += OnLoad;
    }

    private async void OnLoad(object? sender, EventArgs e)
    {
        await _webView.EnsureCoreWebView2Async(_env);
        _webView.CoreWebView2.NavigationCompleted += OnNavigationCompleted;
        _webView.Source = new Uri(_orgUrl);
    }

    private async void OnNavigationCompleted(object? sender, CoreWebView2NavigationCompletedEventArgs e)
    {
        if (_completed || !e.IsSuccess) return;
        var current = _webView.Source?.ToString() ?? string.Empty;

        // Wait until redirected back from login.microsoftonline.com to the D365 org host
        if (!current.StartsWith(_orgUrl, StringComparison.OrdinalIgnoreCase)) return;

        try
        {
            var cookies = await _webView.CoreWebView2.CookieManager.GetCookiesAsync(_orgUrl);
            if (cookies.Count == 0) return;

            // Check if authenticated by probing WhoAmI via JS fetch inside the logged-in WebView2
            var probe = await _webView.CoreWebView2.ExecuteScriptAsync(
                "(async () => { try { const r = await fetch('/api/data/v9.2/WhoAmI', { credentials: 'include' }); return r.status; } catch { return 0; } })()");

            // If WhoAmI returns 200 (or main.aspx is loaded with session cookies), capture cookies and close
            if (probe == "200" || current.Contains("main.aspx", StringComparison.OrdinalIgnoreCase))
            {
                CapturedCookies.Clear();
                foreach (var c in cookies)
                {
                    CapturedCookies.Add(new Cookie(c.Name, c.Value, c.Path, c.Domain));
                }
                _completed = true;
                DialogResult = DialogResult.OK;
                Close();
            }
        }
        catch
        {
            // Continue waiting for login completion
        }
    }
}
