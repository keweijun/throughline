# Install or update Throughline on Windows, in PowerShell (single-file binary, no Python or Node needed):
#   irm https://raw.githubusercontent.com/keweijun/throughline/stable/install.ps1 | iex
# For the Chinese welcome guide, first run $env:THROUGHLINE_LANGUAGE = 'zh-CN'.
# With options:
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/keweijun/throughline/stable/install.ps1))) -Language zh-CN -NoOpen
#
# Environment overrides:
#   THROUGHLINE_DOWNLOAD_URL  base URL holding throughline-windows-<arch>.exe and SHA256SUMS
#   THROUGHLINE_INSTALL_DIR   folder to install into (default: %LOCALAPPDATA%\Programs\Throughline)
#   THROUGHLINE_LANGUAGE      welcome guide language (en or zh-CN) if -Language is not passed
#
# Courses are never touched. Codex is checked for, not installed.
param(
    [string]$Language = $env:THROUGHLINE_LANGUAGE,
    [switch]$NoOpen,
    [switch]$NoLauncher,
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$ExtraArgs
)
# No $ErrorActionPreference = 'Stop': under iex it would stay set in the learner's shell.
# Failures are checked where they matter.

$DefaultUrl = 'https://github.com/keweijun/throughline/releases/latest/download'
$BaseUrl = if ($env:THROUGHLINE_DOWNLOAD_URL) { $env:THROUGHLINE_DOWNLOAD_URL.TrimEnd('/') } else { $DefaultUrl }
$Bin = if ($env:THROUGHLINE_INSTALL_DIR) { $env:THROUGHLINE_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA 'Programs\Throughline' }

# Ensure TLS 1.2+ on Windows PowerShell 5.1.
try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
} catch { }

# Detect Windows architecture (respecting WoW64 when running 32-bit PowerShell on 64-bit Windows).
$RawArch = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
switch ($RawArch.ToUpperInvariant()) {
    'AMD64' { $Arch = 'x64' }
    'ARM64' { $Arch = 'arm64' }
    default { throw "Unsupported Windows architecture: $RawArch" }
}
$Asset = "throughline-windows-$Arch.exe"
$TargetExe = Join-Path $Bin 'throughline.exe'

# 1. Stop a running Throughline before replacing the binary.
if (Test-Path $TargetExe) {
    & $TargetExe stop *> $null
} elseif (Get-Command throughline -ErrorAction SilentlyContinue) {
    throughline stop *> $null
} elseif (Get-Command guided-learning -ErrorAction SilentlyContinue) {
    guided-learning stop *> $null
}

# 2. Download the executable and SHA256SUMS into a temporary folder.
$Tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("throughline-install-" + [System.Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $Tmp -Force | Out-Null

$PrevProgressPreference = $ProgressPreference
$StagedExe = $null
try {
    $SumsPath = Join-Path $Tmp 'SHA256SUMS'
    $TmpExe = Join-Path $Tmp $Asset

    Write-Host "Downloading $Asset..."
    $ProgressPreference = 'SilentlyContinue'
    Invoke-WebRequest -UseBasicParsing -ErrorAction Stop -Uri "$BaseUrl/SHA256SUMS" -OutFile $SumsPath
    if (-not (Test-Path $SumsPath)) { throw "Could not download $BaseUrl/SHA256SUMS" }
    Invoke-WebRequest -UseBasicParsing -ErrorAction Stop -Uri "$BaseUrl/$Asset" -OutFile $TmpExe
    if (-not (Test-Path $TmpExe)) { throw "Could not download $BaseUrl/$Asset" }

    # 3. Verify the SHA-256 checksum before placing the binary.
    $Expected = $null
    foreach ($Line in (Get-Content -Path $SumsPath -Encoding UTF8)) {
        if ($Line -match '^\s*([0-9a-fA-F]{64})\s+\*?(.+?)\s*$') {
            if ($Matches[2] -eq $Asset) {
                $Expected = $Matches[1].ToLowerInvariant()
                break
            }
        }
    }
    if (-not $Expected) {
        throw "SHA256SUMS does not contain an entry for $Asset."
    }
    $Sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $Stream = [System.IO.File]::OpenRead($TmpExe)
        try {
            $Actual = ([System.BitConverter]::ToString($Sha.ComputeHash($Stream)) -replace '-', '').ToLowerInvariant()
        } finally {
            $Stream.Dispose()
        }
    } finally {
        $Sha.Dispose()
    }
    if ($Actual -ne $Expected) {
        throw "Checksum mismatch for $Asset (expected $Expected, got $Actual)."
    }

    # 4. Stage inside $Bin and swap into place.
    New-Item -ItemType Directory -Path $Bin -Force | Out-Null
    $StagedExe = Join-Path $Bin (".throughline.tmp-" + [System.Guid]::NewGuid().ToString('N') + ".exe")
    Move-Item -Path $TmpExe -Destination $StagedExe -Force -ErrorAction Stop
    $OldExe = "$TargetExe.old"
    if (Test-Path $OldExe) {
        try { Remove-Item -Path $OldExe -Force -ErrorAction SilentlyContinue } catch { }
    }
    $MovedOld = $false
    if (Test-Path $TargetExe) {
        try {
            Move-Item -Path $TargetExe -Destination $OldExe -Force -ErrorAction Stop
            $MovedOld = $true
        } catch {
            throw "Could not replace $TargetExe (is Throughline still running?): $_"
        }
    }
    try {
        Move-Item -Path $StagedExe -Destination $TargetExe -Force -ErrorAction Stop
        $StagedExe = $null
    } catch {
        if ($MovedOld -and (Test-Path $OldExe) -and -not (Test-Path $TargetExe)) {
            try { Move-Item -Path $OldExe -Destination $TargetExe -Force -ErrorAction SilentlyContinue } catch { }
        }
        throw
    }
    try { Remove-Item -Path $OldExe -Force -ErrorAction SilentlyContinue } catch { }
    # The command's name before 0.66, kept through 1.x (docs/stability.md): a small launcher script beside it.
    Set-Content -Path (Join-Path $Bin 'guided-learning.cmd') -Value "@set THROUGHLINE_CALLED_AS=guided-learning& `"%~dp0throughline.exe`" %*" -Encoding ASCII -ErrorAction SilentlyContinue
} catch {
    throw
} finally {
    $ProgressPreference = $PrevProgressPreference
    if ($StagedExe -and (Test-Path $StagedExe)) {
        Remove-Item -Path $StagedExe -Force -ErrorAction SilentlyContinue
    }
    if (Test-Path $Tmp) {
        Remove-Item -Path $Tmp -Recurse -Force -ErrorAction SilentlyContinue
    }
}

# 5. Add the install folder to the user's PATH if it is not already there.
$UserPath = [Environment]::GetEnvironmentVariable('Path', 'User')
$UserParts = if ($UserPath) { $UserPath -split ';' | Where-Object { $_ -ne '' } } else { @() }
$NormalizedBin = $Bin.TrimEnd('\')
$InUserPath = $false
foreach ($Part in $UserParts) {
    if ($Part.TrimEnd('\').Equals($NormalizedBin, [System.StringComparison]::OrdinalIgnoreCase)) {
        $InUserPath = $true
        break
    }
}
if (-not $InUserPath) {
    $NewUserPath = if ($UserPath) { "$UserPath;$Bin" } else { $Bin }
    [Environment]::SetEnvironmentVariable('Path', $NewUserPath, 'User')
}
$SessionParts = $env:Path -split ';' | Where-Object { $_ -ne '' }
$InSessionPath = $false
foreach ($Part in $SessionParts) {
    if ($Part.TrimEnd('\').Equals($NormalizedBin, [System.StringComparison]::OrdinalIgnoreCase)) {
        $InSessionPath = $true
        break
    }
}
if (-not $InSessionPath) {
    $env:Path = "$Bin;$env:Path"
}

# 6. Run setup.
$SetupArgs = @('setup')
if ($Language -eq 'zh-CN') { $SetupArgs += '--language', 'zh-CN' }
if ($NoOpen) { $SetupArgs += '--no-open' }
if ($NoLauncher) { $SetupArgs += '--no-launcher' }
if ($ExtraArgs) { $SetupArgs += $ExtraArgs }
& $TargetExe @SetupArgs
if ($LASTEXITCODE -ne 0) { throw 'Setup did not finish; see the messages above.' }

$CodexApp = Join-Path $env:LOCALAPPDATA 'OpenAI\Codex\bin'
if (-not (Get-Command codex -ErrorAction SilentlyContinue) -and -not (Test-Path $CodexApp)) {
    Write-Host ''
    Write-Host 'Throughline needs Codex to teach, and Codex was not found.'
    Write-Host 'Install Codex (the desktop app or the CLI: https://learn.chatgpt.com/docs/codex/cli), sign in, then open Throughline again.'
}
if (-not $InSessionPath) {
    Write-Host ''
    Write-Host "Open a new terminal to use the throughline command, or run $TargetExe now."
}
