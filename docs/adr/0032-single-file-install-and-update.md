# Single-file executables, installers, and deterministic self-update

**Status:** Proposed (for Throughline 1.0; supersedes [ADR 0021](0021-releases-are-tagged-from-main.md) and the update mechanism in [ADR 0004](0004-throughline-is-the-product-codex-builds-courses.md) at cut-over).

Throughline 0.x is a Python package installed through `uv` from the `stable` git branch (ADR 0021). Installing requires fetching `uv`, a Python runtime, and wheel dependencies; one-click updates start a background `codex exec --dangerously-bypass-approvals-and-sandbox` turn that follows the README's install steps because a deterministic updater would have to replace the Python environment it is running inside (ADR 0004). That coupling means updates fail if Codex is unavailable, logged out, or slow, and requires running an unsandboxed agent just to upgrade the app.

With the 1.0 rewrite in TypeScript on Bun, the entire local application — CLI, HTTP host, SQLite engine, PDFium WebAssembly, embedded Svelte interface, Codex skill, and launcher icons — compiles into one native executable per OS and CPU architecture.

## Decision

- **Releases publish six single-file executables plus `SHA256SUMS`.** On a release (a version bump merged to `main` after CI passes, keeping ADR 0021's tag-on-bump model), one Linux CI job runs `bun scripts/build.ts` to build `throughline-linux-x64`, `throughline-linux-arm64`, `throughline-darwin-x64`, `throughline-darwin-arm64`, `throughline-windows-x64.exe`, and `throughline-windows-arm64.exe` with the built web interface embedded via `--asset=dist/web`, writes `SHA256SUMS` (`<hex>  <filename>`), attaches all seven files to the GitHub Release `v<version>`, and moves `stable` forward to that tag. Before cut-over, CI on `rewrite` builds the same assets and uploads them only as workflow artifacts (never tagging or releasing).
- **Installers fetch one binary and verify `SHA256SUMS`.**
  - macOS and Linux (`install.sh`): detects OS/arch, stops any running Throughline host, downloads `SHA256SUMS` and `throughline-<os>-<arch>` from `THROUGHLINE_DOWNLOAD_URL` (default `https://github.com/keweijun/throughline/releases/latest/download`, which redirects without using the rate-limited REST API), verifies the SHA-256 digest before touching the installed file, stages and atomically moves it to `~/.local/bin/throughline` (or `$XDG_BIN_HOME`), and runs `throughline setup "$@"`.
  - Windows (`install.ps1`): stops any running host, downloads and verifies `throughline-windows-<arch>.exe` against `SHA256SUMS`, stages and swaps it into `%LOCALAPPDATA%\Programs\Throughline\throughline.exe`, adds that folder to the user's `PATH`, and runs `throughline setup`.
  - Neither installer requires Python, `uv`, or Node.
- **Self-update is deterministic and runs inside the host.**
  - **Version check (`GET /api/update`):** reads the version declared on `stable` (`package.json`, or `THROUGHLINE_UPDATE_URL` in tests), caches a successful check for 6 hours unless `?fresh=1`, compares versions numerically, never reports a development checkout (`development`, `*-dev`) as behind, and returns `502` (`update_check_failed`) without caching on error.
  - **Install (`POST /api/update/install`):** refuses if Studio has an active turn (`studio_running`), an update is already running (`update_running`), no newer version exists (`update_not_available`), or the process is not a compiled executable (`update_not_compiled`). Otherwise it records `running` in `<library>/.throughline/update.json`, downloads `SHA256SUMS` and `throughline-<os>-<arch>[.exe]` from `THROUGHLINE_DOWNLOAD_URL`, verifies the SHA-256 digest, stages the new binary beside the running executable, renames the running executable to `<exe>.old` (which Windows permits on a running `.exe`), moves the new executable into place, writes `<library>/.throughline/update-result.json`, stops its HTTP listener and removes `host.json`, spawns `<exe> open --port <port> --no-browser` detached, and exits.
  - **Cleanup and completion:** the restarted executable deletes `<exe>.old` on startup (with a short delayed retry if the old process is still exiting on Windows). Once the new host answers on the same port with the new version, `GET /api/update/install` clears `update.json` and `update-result.json` and returns `{ update: null }`. Failures during download, verification, or swap leave the existing executable untouched and record `state: "failed"` with the reason.
- **No Codex involvement in updates.** Codex is no longer spawned to update Throughline, removing `--dangerously-bypass-approvals-and-sandbox` from the update path.

## Considered

- **Keeping `uv` + Python packaging or distributing on npm.** Still requires learners to install a runtime/toolchain and leaves the self-update problem unsolved.
- **Node SEA (`--build-sea`) or `deno compile`.** Node SEA cannot cross-compile with its code cache from Linux and lacks built-in SQLite/image maturity for our dependencies; Deno produces smaller binaries (~36 MB gzipped) and remains the fallback if Bun's packaging hits a blocker, but Bun covers SQLite, image resizing, argon2, tests, and 6-target cross-compilation in ~13 seconds from one Linux runner.
- **Helper updater binary / platform auto-update frameworks (Squirrel, Sparkle).** Unnecessary once a running `.exe` can be renamed to `.old` on Windows and atomically replaced on POSIX; a single-binary swap keeps the mechanism tiny, auditable, and identical across platforms.

## Consequences

- **Faster, simpler install and updates.** Installing needs only `curl`/`wget` or PowerShell; updates take seconds instead of a Codex turn and work even when Codex is signed out or missing.
- **Larger download per update.** Each binary is ~103–129 MB uncompressed (~48–62 MB gzipped), compared to a few hundred KB for a Python wheel diff. Releases should note the size in the changelog.
- **Unsigned-binary friction before code signing.** On Windows, an unsigned ~129 MB executable can trigger SmartScreen ("Windows protected your PC") or Defender `!ml` heuristics; `app/install/README.md` gives plain guidance, and Windows code signing (e.g. Azure Trusted Signing) should be in place before the first public 1.0 Windows release. On macOS, `curl | sh` avoids the quarantine attribute and Bun writes an ad-hoc `LC_CODE_SIGNATURE`, while manual browser downloads require clearing quarantine or Apple Developer ID notarization.
- **Rollbacks and migrations.** As in ADR 0021, downgrading cannot open a course whose format was migrated by a newer release (ADR 0007).

**Before cut-over:** `stable` still holds the Python app, which has no top-level `package.json`, so the new app's update
check finds no version there and reports `update_check_failed` (shown as nothing in the page). Cut-over must put
`app/package.json`'s version where `LATEST_URL` reads it (or point `LATEST_URL` at the released layout).
