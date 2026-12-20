using System.Diagnostics;
using System.Net.Http.Headers;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;

namespace D365DevAdminHub.Desktop;

[ClassInterface(ClassInterfaceType.AutoDual)]
[ComVisible(true)]
public class NativeHost
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(30) };

    private static string StorageDir =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "D365DevAdminHub");

    private static string StorageFile => Path.Combine(StorageDir, "storage.json");

    public string LoadStorage()
    {
        try
        {
            if (!File.Exists(StorageFile)) return "{}";
            return File.ReadAllText(StorageFile, Encoding.UTF8);
        }
        catch
        {
            return "{}";
        }
    }

    public void SaveStorage(string json)
    {
        Directory.CreateDirectory(StorageDir);
        File.WriteAllText(StorageFile, json ?? "{}", Encoding.UTF8);
    }

    public async Task<string> DataverseRequest(
        string method,
        string url,
        string bearerToken,
        string impersonateUserId,
        string body)
    {
        try
        {
            using var req = new HttpRequestMessage(new HttpMethod(method.ToUpperInvariant()), url);
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", bearerToken);
            req.Headers.Add("OData-MaxVersion", "4.0");
            req.Headers.Add("OData-Version", "4.0");
            req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
            req.Headers.Add("Prefer", "odata.include-annotations=\"*\"");

            if (!string.IsNullOrWhiteSpace(impersonateUserId))
            {
                req.Headers.Add("MSCRMCallerID", impersonateUserId.Trim());
            }

            if (!string.IsNullOrWhiteSpace(body) && method.ToUpperInvariant() is "POST" or "PATCH" or "PUT")
            {
                req.Content = new StringContent(body, Encoding.UTF8, "application/json");
            }

            using var res = await Http.SendAsync(req);
            var text = await res.Content.ReadAsStringAsync();

            object? data = null;
            if (!string.IsNullOrWhiteSpace(text))
            {
                try { data = JsonSerializer.Deserialize<JsonElement>(text); }
                catch { data = text; }
            }

            if (!res.IsSuccessStatusCode)
            {
                return JsonSerializer.Serialize(new
                {
                    ok = false,
                    status = (int)res.StatusCode,
                    error = $"HTTP {(int)res.StatusCode} {res.ReasonPhrase}",
                    data
                });
            }

            return JsonSerializer.Serialize(new { ok = true, status = (int)res.StatusCode, data });
        }
        catch (Exception ex)
        {
            return JsonSerializer.Serialize(new { ok = false, status = 0, error = ex.Message });
        }
    }

    public async Task<string> AcquireTokenViaAzCli(string orgUrl)
    {
        try
        {
            var psi = new ProcessStartInfo
            {
                FileName = "cmd.exe",
                Arguments = $"/c az account get-access-token --resource \"{orgUrl}\" --query accessToken -o tsv",
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
                CreateNoWindow = true
            };

            using var proc = Process.Start(psi);
            if (proc is null)
            {
                return JsonSerializer.Serialize(new { ok = false, error = "Não foi possível iniciar o Azure CLI." });
            }

            var stdout = (await proc.StandardOutput.ReadToEndAsync()).Trim();
            var stderr = (await proc.StandardError.ReadToEndAsync()).Trim();
            await proc.WaitForExitAsync();

            if (proc.ExitCode != 0 || string.IsNullOrWhiteSpace(stdout))
            {
                return JsonSerializer.Serialize(new
                {
                    ok = false,
                    error = string.IsNullOrWhiteSpace(stderr) ? "Execute 'az login' primeiro." : stderr
                });
            }

            return JsonSerializer.Serialize(new { ok = true, token = stdout });
        }
        catch (Exception ex)
        {
            return JsonSerializer.Serialize(new { ok = false, error = ex.Message });
        }
    }
}
