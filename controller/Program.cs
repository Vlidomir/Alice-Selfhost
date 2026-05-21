using System.Diagnostics;
using System.Net.Http.Json;
using System.Text;
using System.Text.RegularExpressions;

var app = new Controller();
await app.RunAsync();

sealed class Controller
{
    private const int Port = 3030;
    private readonly string _root;
    private readonly string _envPath;
    private readonly string _serverLog;
    private readonly string _serverErrLog;
    private readonly string _cloudflaredLog;
    private readonly string _cloudflaredErrLog;
    private readonly string _cloudflaredDir;
    private readonly string _cloudflaredTokenFile;

    public Controller()
    {
        _root = FindRoot();
        _envPath = Path.Combine(_root, ".env");
        _serverLog = Path.Combine(_root, "server.log");
        _serverErrLog = Path.Combine(_root, "server.err.log");
        _cloudflaredLog = Path.Combine(_root, "cloudflared.log");
        _cloudflaredErrLog = Path.Combine(_root, "cloudflared.err.log");
        _cloudflaredDir = Path.Combine(_root, ".cloudflared");
        _cloudflaredTokenFile = Path.Combine(_cloudflaredDir, "tunnel-token.txt");
    }

    public async Task RunAsync()
    {
        Console.OutputEncoding = Encoding.UTF8;
        Console.Title = "Alice Selfhost Control";

        while (true)
        {
            SafeClear();
            await PrintStatusAsync();
            Console.WriteLine();
            Console.WriteLine("1. Start all");
            Console.WriteLine("2. Stop all");
            Console.WriteLine("3. Restart all");
            Console.WriteLine("4. Use Station replies (inline)");
            Console.WriteLine("5. Use PC speaker replies (background)");
            Console.WriteLine("6. Open .env");
            Console.WriteLine("7. Open logs folder");
            Console.WriteLine("8. Test public webhook");
            Console.WriteLine("9. Print webhook URL");
            Console.WriteLine("10. Set inline timeout");
            Console.WriteLine("11. Start WSL Home Assistant");
            Console.WriteLine("12. Set Cloudflare mode (quick/named)");
            Console.WriteLine("0. Exit");
            Console.WriteLine();
            Console.Write("Choose: ");

            switch (Console.ReadLine()?.Trim())
            {
                case "1":
                    await StartAllAsync();
                    Pause();
                    break;
                case "2":
                    StopAll();
                    Pause();
                    break;
                case "3":
                    StopAll();
                    await StartAllAsync();
                    Pause();
                    break;
                case "4":
                    SetEnv("YANDEX_REPLY_MODE", "inline");
                    if (string.IsNullOrWhiteSpace(GetEnv("YANDEX_INLINE_TIMEOUT_MS")))
                    {
                        SetEnv("YANDEX_INLINE_TIMEOUT_MS", "7600");
                    }
                    SetEnv("SPEAK_INLINE_RESPONSES", "false");
                    RestartServer();
                    Pause("Station reply mode enabled.");
                    break;
                case "5":
                    SetEnv("YANDEX_REPLY_MODE", "background");
                    RestartServer();
                    Pause("PC speaker reply mode enabled.");
                    break;
                case "6":
                    OpenFile(_envPath);
                    break;
                case "7":
                    OpenFile(_root);
                    break;
                case "8":
                    await TestWebhookAsync();
                    Pause();
                    break;
                case "9":
                    Console.WriteLine();
                    Console.WriteLine(GetWebhookUrl() ?? "Tunnel URL not found yet. Start all first.");
                    Pause();
                    break;
                case "10":
                    SetInlineTimeout();
                    RestartServer();
                    Pause("Inline timeout updated.");
                    break;
                case "11":
                    await StartWslHomeAssistantAsync();
                    Pause("WSL Home Assistant start requested.");
                    break;
                case "12":
                    SetCloudflareMode();
                    Pause("Cloudflare mode updated.");
                    break;
                case "0":
                    return;
            }
        }
    }

    private async Task PrintStatusAsync()
    {
        Console.WriteLine("Alice Selfhost Control");
        Console.WriteLine($"Project: {_root}");
        Console.WriteLine();
        Console.WriteLine($"Node server: {(FindServerProcesses().Any() ? "running" : "stopped")}");
        Console.WriteLine($"Cloudflare:  {(FindCloudflaredProcesses().Any() ? "running" : "stopped")}");
        Console.WriteLine($"Tunnel mode: {GetTunnelMode()}");
        Console.WriteLine($"Mode:        {GetEnv("YANDEX_REPLY_MODE") ?? "background"}");
        Console.WriteLine($"Timeout:     {GetEnv("YANDEX_INLINE_TIMEOUT_MS") ?? "3800"} ms");
        Console.WriteLine($"Provider:    {GetEnv("AI_PROVIDER") ?? "mock"}");
        Console.WriteLine($"HA local:    {await ProbeUrlAsync("http://127.0.0.1:8123")}");

        try
        {
            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(2) };
            var health = await http.GetFromJsonAsync<Dictionary<string, object>>($"http://127.0.0.1:{Port}/health");
            Console.WriteLine($"Health:      ok ({health?["provider"]})");
        }
        catch
        {
            Console.WriteLine("Health:      unavailable");
        }

        Console.WriteLine($"Tunnel:      {GetTunnelUrl() ?? "not ready"}");
    }

    private async Task StartAllAsync()
    {
        EnsureEnv();
        await StartWslHomeAssistantAsync();
        if (!FindServerProcesses().Any())
        {
            StartProcess(
                "node",
                "src/server.js",
                _root,
                _serverLog,
                _serverErrLog);
            Console.WriteLine("Node server started.");
        }
        else
        {
            Console.WriteLine("Node server already running.");
        }

        if (!FindCloudflaredProcesses().Any())
        {
            var cloudflared = FindCloudflaredPath();
            try
            {
                if (GetTunnelMode() == "named")
                {
                    EnsureNamedTunnelTokenFile();
                    StartProcess(
                        cloudflared,
                        $"tunnel run --token-file \"{_cloudflaredTokenFile}\" --no-autoupdate",
                        _root,
                        _cloudflaredLog,
                        _cloudflaredErrLog);
                    Console.WriteLine("Cloudflare named tunnel started.");
                }
                else
                {
                    StartProcess(
                        cloudflared,
                        "tunnel --url http://127.0.0.1:3030 --no-autoupdate",
                        _root,
                        _cloudflaredLog,
                        _cloudflaredErrLog);
                    Console.WriteLine("Cloudflare quick tunnel started.");
                }
            }
            catch (Exception ex)
            {
                Console.WriteLine($"Cloudflare tunnel was not started: {ex.Message}");
            }
        }
        else
        {
            Console.WriteLine("Cloudflare tunnel already running.");
        }

        await Task.Delay(3000);
        Console.WriteLine(GetWebhookUrl() ?? "Tunnel URL not ready yet. Wait a few seconds and choose option 9.");
    }

    private void StopAll()
    {
        foreach (var process in FindServerProcesses().Concat(FindCloudflaredProcesses()))
        {
            try
            {
                process.Kill(entireProcessTree: true);
                Console.WriteLine($"Stopped PID {process.Id}: {process.ProcessName}");
            }
            catch (Exception ex)
            {
                Console.WriteLine($"Failed to stop PID {process.Id}: {ex.Message}");
            }
        }
    }

    private void RestartServer()
    {
        foreach (var process in FindServerProcesses())
        {
            process.Kill(entireProcessTree: true);
        }

        StartProcess("node", "src/server.js", _root, _serverLog, _serverErrLog);
    }

    private async Task TestWebhookAsync()
    {
        var url = GetWebhookUrl();
        if (url is null)
        {
            Console.WriteLine("Webhook URL not ready.");
            return;
        }

        var body = """
        {
          "request": {
            "command": "ответь одним словом станция",
            "original_utterance": "ответь одним словом станция",
            "type": "SimpleUtterance"
          },
          "session": {
            "session_id": "control-exe-test"
          },
          "version": "1.0"
        }
        """;

        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(20) };
        var started = Stopwatch.StartNew();
        var response = await http.PostAsync(url, new StringContent(body, Encoding.UTF8, "application/json"));
        var text = await response.Content.ReadAsStringAsync();
        started.Stop();

        Console.WriteLine($"HTTP {(int)response.StatusCode} in {started.ElapsedMilliseconds} ms");
        Console.WriteLine(text);
    }

    private async Task StartWslHomeAssistantAsync()
    {
        EnsureWslKeepalive();
        await RunProcessAsync("wsl.exe", "-d Ubuntu -- sh -lc \"docker start home-assistant >/dev/null 2>&1 || docker run -d --name home-assistant --restart unless-stopped --privileged -p 8123:8123 -e TZ=Asia/Yekaterinburg -v ~/alice-home-assistant/config:/config ghcr.io/home-assistant/home-assistant:stable\"");
    }

    private static void EnsureWslKeepalive()
    {
        var existing = Process.GetProcessesByName("wsl")
            .Any(process => TryGetCommandLine(process).Contains("alice-ha-keepalive", StringComparison.OrdinalIgnoreCase));
        if (existing)
        {
            return;
        }

        Process.Start(new ProcessStartInfo
        {
            FileName = "wsl.exe",
            Arguments = "-d Ubuntu -- sh -lc \"echo alice-ha-keepalive; while true; do sleep 3600; done\"",
            UseShellExecute = false,
            CreateNoWindow = true
        });
    }

    private static async Task RunProcessAsync(string fileName, string arguments)
    {
        using var process = new Process
        {
            StartInfo = new ProcessStartInfo
            {
                FileName = fileName,
                Arguments = arguments,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            }
        };

        process.Start();
        var stdout = process.StandardOutput.ReadToEndAsync();
        var stderr = process.StandardError.ReadToEndAsync();
        await process.WaitForExitAsync();

        var output = $"{await stdout}{await stderr}".Trim();
        if (!string.IsNullOrWhiteSpace(output))
        {
            Console.WriteLine(output);
        }
    }

    private static async Task<string> ProbeUrlAsync(string url)
    {
        try
        {
            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(2) };
            using var response = await http.GetAsync(url);
            return $"{(int)response.StatusCode}";
        }
        catch
        {
            return "unavailable";
        }
    }

    private void SetInlineTimeout()
    {
        Console.Write("Timeout in milliseconds (for example 7600): ");
        var value = Console.ReadLine()?.Trim();
        if (!int.TryParse(value, out var timeoutMs) || timeoutMs < 1000 || timeoutMs > 15000)
        {
            Console.WriteLine("Invalid timeout. Use a number from 1000 to 15000.");
            return;
        }

        SetEnv("YANDEX_INLINE_TIMEOUT_MS", timeoutMs.ToString());
        Console.WriteLine($"YANDEX_INLINE_TIMEOUT_MS={timeoutMs}");
    }

    private void SetCloudflareMode()
    {
        Console.Write("Cloudflare mode (quick/named): ");
        var value = (Console.ReadLine() ?? "").Trim().ToLowerInvariant();
        if (value is not ("quick" or "named"))
        {
            Console.WriteLine("Invalid mode. Use quick or named.");
            return;
        }

        SetEnv("CLOUDFLARE_TUNNEL_MODE", value);
        if (value == "named")
        {
            Console.WriteLine("Named mode selected. Make sure .env contains CLOUDFLARE_TUNNEL_TOKEN and CLOUDFLARE_TUNNEL_HOSTNAME.");
        }
    }

    private string? GetWebhookUrl()
    {
        var tunnel = GetTunnelUrl();
        var token = GetEnv("WEBHOOK_TOKEN");
        if (tunnel is null)
        {
            return null;
        }

        return string.IsNullOrWhiteSpace(token)
            ? $"{tunnel}/yandex-webhook"
            : $"{tunnel}/yandex-webhook?token={Uri.EscapeDataString(token)}";
    }

    private string? GetTunnelUrl()
    {
        if (GetTunnelMode() == "named")
        {
            var hostname = GetEnv("CLOUDFLARE_TUNNEL_HOSTNAME");
            if (!string.IsNullOrWhiteSpace(hostname))
            {
                return $"https://{hostname.Trim()}";
            }
        }

        foreach (var file in new[] { _cloudflaredErrLog, _cloudflaredLog })
        {
            if (!File.Exists(file))
            {
                continue;
            }

            var text = ReadAllTextShared(file);
            var match = Regex.Match(text, @"https://[a-z0-9-]+\.trycloudflare\.com", RegexOptions.IgnoreCase);
            if (match.Success)
            {
                return match.Value;
            }
        }

        return null;
    }

    private static void StartProcess(string fileName, string arguments, string workingDir, string stdout, string stderr)
    {
        using var stdoutStream = new FileStream(stdout, FileMode.Create, FileAccess.Write, FileShare.ReadWrite);
        using var stderrStream = new FileStream(stderr, FileMode.Create, FileAccess.Write, FileShare.ReadWrite);

        var process = new Process
        {
            StartInfo = new ProcessStartInfo
            {
                FileName = fileName,
                Arguments = arguments,
                WorkingDirectory = workingDir,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            },
            EnableRaisingEvents = true
        };

        process.OutputDataReceived += (_, e) =>
        {
            if (e.Data is not null)
            {
                File.AppendAllText(stdout, e.Data + Environment.NewLine, Encoding.UTF8);
            }
        };
        process.ErrorDataReceived += (_, e) =>
        {
            if (e.Data is not null)
            {
                File.AppendAllText(stderr, e.Data + Environment.NewLine, Encoding.UTF8);
            }
        };

        process.Start();
        process.BeginOutputReadLine();
        process.BeginErrorReadLine();
    }

    private static string ReadAllTextShared(string path)
    {
        using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
        using var reader = new StreamReader(stream, Encoding.UTF8, detectEncodingFromByteOrderMarks: true);
        return reader.ReadToEnd();
    }

    private IEnumerable<Process> FindServerProcesses() =>
        Process.GetProcessesByName("node")
            .Where(p => TryGetCommandLine(p).Contains("src/server.js", StringComparison.OrdinalIgnoreCase));

    private IEnumerable<Process> FindCloudflaredProcesses() =>
        Process.GetProcessesByName("cloudflared")
            .Where(p =>
            {
                var commandLine = TryGetCommandLine(p);
                return commandLine.Contains("tunnel --url http://127.0.0.1:3030", StringComparison.OrdinalIgnoreCase) ||
                       commandLine.Contains(_cloudflaredTokenFile, StringComparison.OrdinalIgnoreCase);
            });

    private static string TryGetCommandLine(Process process)
    {
        try
        {
            using var searcher = new System.Management.ManagementObjectSearcher(
                $"SELECT CommandLine FROM Win32_Process WHERE ProcessId = {process.Id}");
            return searcher.Get().Cast<System.Management.ManagementObject>().FirstOrDefault()?["CommandLine"]?.ToString() ?? "";
        }
        catch
        {
            return "";
        }
    }

    private string? GetEnv(string key)
    {
        if (!File.Exists(_envPath))
        {
            return null;
        }

        foreach (var line in File.ReadLines(_envPath))
        {
            if (line.StartsWith($"{key}=", StringComparison.OrdinalIgnoreCase))
            {
                return line[(key.Length + 1)..].Trim();
            }
        }

        return null;
    }

    private void SetEnv(string key, string value)
    {
        EnsureEnv();
        var lines = File.ReadAllLines(_envPath).ToList();
        var index = lines.FindIndex(line => line.StartsWith($"{key}=", StringComparison.OrdinalIgnoreCase));
        if (index >= 0)
        {
            lines[index] = $"{key}={value}";
        }
        else
        {
            lines.Add($"{key}={value}");
        }

        File.WriteAllLines(_envPath, lines, Encoding.UTF8);
    }

    private void EnsureEnv()
    {
        if (!File.Exists(_envPath))
        {
            File.Copy(Path.Combine(_root, ".env.example"), _envPath);
        }
    }

    private string GetTunnelMode()
    {
        var mode = (GetEnv("CLOUDFLARE_TUNNEL_MODE") ?? "quick").Trim().ToLowerInvariant();
        return mode == "named" ? "named" : "quick";
    }

    private void EnsureNamedTunnelTokenFile()
    {
        var token = GetEnv("CLOUDFLARE_TUNNEL_TOKEN");
        if (string.IsNullOrWhiteSpace(token))
        {
            throw new InvalidOperationException("CLOUDFLARE_TUNNEL_TOKEN is empty. Add the tunnel token to .env first.");
        }

        Directory.CreateDirectory(_cloudflaredDir);
        File.WriteAllText(_cloudflaredTokenFile, token.Trim(), new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
    }

    private static string FindCloudflaredPath()
    {
        var candidates = new[]
        {
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "cloudflared", "cloudflared.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "cloudflared", "cloudflared.exe"),
            "cloudflared"
        };

        return candidates.FirstOrDefault(File.Exists) ?? "cloudflared";
    }

    private static void OpenFile(string path)
    {
        Process.Start(new ProcessStartInfo
        {
            FileName = path,
            UseShellExecute = true
        });
    }

    private static string FindRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null)
        {
            if (File.Exists(Path.Combine(dir.FullName, "package.json")) &&
                File.Exists(Path.Combine(dir.FullName, "src", "server.js")))
            {
                return dir.FullName;
            }

            dir = dir.Parent;
        }

        var cwd = new DirectoryInfo(Environment.CurrentDirectory);
        while (cwd is not null)
        {
            if (File.Exists(Path.Combine(cwd.FullName, "package.json")) &&
                File.Exists(Path.Combine(cwd.FullName, "src", "server.js")))
            {
                return cwd.FullName;
            }

            cwd = cwd.Parent;
        }

        throw new InvalidOperationException("Project root not found. Run this exe inside the project folder.");
    }

    private static void Pause(string message = "Done.")
    {
        Console.WriteLine();
        Console.WriteLine(message);
        Console.Write("Press Enter...");
        Console.ReadLine();
    }

    private static void SafeClear()
    {
        try
        {
            Console.Clear();
        }
        catch
        {
            Console.WriteLine();
        }
    }
}
