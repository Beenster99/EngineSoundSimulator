# Serves the sound bench from this folder on http://localhost:8765/ and opens
# it in the default browser. Browsers won't load the bench's sounds straight
# from the disk, so it needs this small local web server. Close this window
# to stop it.
$ErrorActionPreference = "Stop"
$root = Join-Path $PSScriptRoot "bench"
$port = 8765
$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$port/")
$listener.Start()
Write-Host "Sound bench running at http://localhost:$port/  (close this window to stop it)"
Start-Process "http://localhost:$port/"
$types = @{ ".html" = "text/html; charset=utf-8"; ".js" = "text/javascript"; ".json" = "application/json";
            ".mp3" = "audio/mpeg"; ".wav" = "audio/wav"; ".css" = "text/css"; ".png" = "image/png" }
try {
    while ($listener.IsListening) {
        $ctx = $listener.GetContext()
        $path = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath.TrimStart('/'))
        if ($path -eq "") { $path = "index.html" }
        $file = [IO.Path]::GetFullPath((Join-Path $root $path))
        $res = $ctx.Response
        if ($file.StartsWith([IO.Path]::GetFullPath($root)) -and (Test-Path $file -PathType Leaf)) {
            $bytes = [IO.File]::ReadAllBytes($file)
            $ext = [IO.Path]::GetExtension($file).ToLowerInvariant()
            $res.ContentType = $(if ($types.ContainsKey($ext)) { $types[$ext] } else { "application/octet-stream" })
            $res.ContentLength64 = $bytes.Length
            $res.OutputStream.Write($bytes, 0, $bytes.Length)
        } else {
            $res.StatusCode = 404
        }
        $res.Close()
    }
} finally {
    $listener.Stop()
}
