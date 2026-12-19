# Installing Throughline (single-file executable)

Throughline 1.0 ships as one self-contained executable per platform (no Python, `uv`, or Node required). Each release publishes the binaries and a `SHA256SUMS` file on GitHub Releases.

## Install commands

**macOS and Linux** (installs to `~/.local/bin/throughline`, or `$XDG_BIN_HOME/throughline`):

```sh
curl -fsSL https://raw.githubusercontent.com/keweijun/throughline/stable/install.sh | sh
```

Pass `setup` flags after `--` (for example `--no-open`, `--no-launcher`, or `--language zh-CN`):

```sh
curl -fsSL https://raw.githubusercontent.com/keweijun/throughline/stable/install.sh | sh -s -- --language zh-CN
```

**Windows (PowerShell)** (installs to `%LOCALAPPDATA%\Programs\Throughline\throughline.exe` and adds that folder to the user `PATH`):

```powershell
irm https://raw.githubusercontent.com/keweijun/throughline/stable/install.ps1 | iex
```

With options:

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/keweijun/throughline/stable/install.ps1))) -Language zh-CN -NoOpen
```

Both scripts stop any running Throughline host, download `throughline-<os>-<arch>[.exe]` and `SHA256SUMS`, verify the SHA-256 digest before touching the installed executable, and run `throughline setup`.

### Overrides (for local testing or mirrors)

- `THROUGHLINE_DOWNLOAD_URL`: base URL serving `throughline-<os>-<arch>[.exe]` and `SHA256SUMS` (default: `https://github.com/keweijun/throughline/releases/latest/download`).
- `THROUGHLINE_INSTALL_DIR`: destination folder instead of `~/.local/bin` or `%LOCALAPPDATA%\Programs\Throughline`.
- `THROUGHLINE_LANGUAGE`: default language (`en` or `zh-CN`) when `--language` / `-Language` is omitted.

## Windows: SmartScreen and Windows Defender

Before Throughline is signed with a code-signing certificate, Windows treats a newly downloaded `throughline.exe` as an executable from an unknown publisher:

- **SmartScreen ("Windows protected your PC")**: if SmartScreen appears when opening `throughline.exe`, choose **More info**, confirm the file is `%LOCALAPPDATA%\Programs\Throughline\throughline.exe`, and choose **Run anyway**.
- **Windows Defender**: Defender's machine-learning heuristics occasionally pause or quarantine large newly built executables (common for single-file Bun, Go, and PyInstaller binaries). If `throughline.exe` disappears or fails to start right after download, open **Windows Security → Virus & threat protection → Protection history** to inspect the entry. You can verify the binary's SHA-256 yourself against `SHA256SUMS` from the release page:
  ```powershell
  Get-FileHash -Algorithm SHA256 "$env:LOCALAPPDATA\Programs\Throughline\throughline.exe"
  ```
- Throughline 1.0 ships without Windows code signing for now; code signing (for example via Azure Trusted Signing) may be added in a later release so learners do not see these prompts.

## macOS notes

- **Installing with `curl | sh`**: files downloaded by `curl` do not receive the `com.apple.quarantine` extended attribute, and Bun's compiled Mach-O binaries include an ad-hoc `LC_CODE_SIGNATURE`, so Gatekeeper does not block `throughline` when installed by `install.sh`.
- **Manual browser downloads**: if you download `throughline-darwin-<arch>` directly from GitHub in a browser, macOS adds a quarantine flag and Gatekeeper will block an unnotarized binary. Either use `install.sh` or clear the quarantine attribute after verifying `SHA256SUMS`:
  ```sh
  shasum -a 256 throughline-darwin-arm64
  xattr -d com.apple.quarantine throughline-darwin-arm64
  ```
  Apple Developer ID notarization is needed if browser downloads are ever offered directly.
