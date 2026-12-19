#!/usr/bin/env python3
"""Cross-platform end-to-end walkthrough of the Throughline 1.0 install, setup, command, and self-update path.

Runs the real platform installers (`sh install.sh`, `powershell -File install.ps1`)
against a local HTTP server serving the built single-file executables, with Bun, Node, and Python stripped
from the PATH the installer and Throughline see.

Checks (phases 1-7):
  1. install     - installer downloads, verifies SHA256SUMS, places executable where README says,
                   runs it, and refuses a tampered binary without touching the installed executable.
  2. setup       - platform launcher (.lnk / Throughline.app / .desktop), Codex skill, and library folder.
  3. command     - `throughline open --no-browser --port <n>`, HTTP UI & API auth, reuse on second start,
                   stop, and replacing a host with a mismatched key.
  4. self-update - `GET /api/update` and `POST /api/update/install` swapping a running executable in place,
                   coming back on the same port with the new version, clearing update state, and deleting `.old`.
  5. upgrade     - running the new installer over a Python 0.x install removes the old install, puts 1.0 first on
                   PATH, lists the course without premature conversion, and converts on first open with backup.
  6. update-path - a running Python 0.x host detects 1.0 on `stable`, the README's Codex update steps run as
                   written, and the new 1.0 host answers on the same port with the course converted.
  7. skill-update-path - a running Python 0.76.1 host runs 0.76.1's own SKILL.md update steps as written
                   against a local `stable` mirror of this branch at 1.0.0, redirecting through the Python
                   package shim to the single-file 1.0 executable with no Python `throughline` left on PATH
                   and the course converted with its backup kept.
"""

from __future__ import annotations

import argparse
import hashlib
import http.server
import json
import os
import platform
import re
import shlex
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

REPO = Path(__file__).resolve().parent.parent.parent
LIBRARY_MARKER = "<!-- Written by throughline setup; rerunning setup replaces this file. -->"


class CheckFailure(RuntimeError):
    def __init__(self, check: str, message: str):
        super().__init__(f"[{check}] {message}")
        self.check = check
        self.message = message


def log(msg: str) -> None:
    print(msg, flush=True)


def host_target() -> str:
    sys_name = platform.system().lower()
    if sys_name == "windows":
        os_name = "windows"
    elif sys_name == "darwin":
        os_name = "darwin"
    elif sys_name == "linux":
        os_name = "linux"
    else:
        raise RuntimeError(f"Unsupported OS: {platform.system()}")

    machine = platform.machine().lower()
    if machine in ("x86_64", "amd64"):
        arch = "x64"
    elif machine in ("arm64", "aarch64"):
        arch = "arm64"
    else:
        raise RuntimeError(f"Unsupported arch: {platform.machine()}")
    return f"{os_name}-{arch}"


def asset_name(target: str) -> str:
    return f"throughline-{target}.exe" if target.startswith("windows") else f"throughline-{target}"


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while True:
            chunk = f.read(1024 * 1024)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def is_dev_version(version: str) -> bool:
    v = version.strip()
    if not v or v.lower() == "development":
        return True
    if re.search(r"(^|[-+.])dev($|[-+.])", v, re.IGNORECASE):
        return True
    return not re.search(r"\d", v)


def make_clean_path(scratch: Path) -> str:
    """Return a PATH containing OS shell/utilities needed by installers and setup, with NO bun/node/python/uv."""
    if os.name == "nt":
        sysroot = os.environ.get("SystemRoot", r"C:\Windows")
        parts = [
            os.path.join(sysroot, "System32"),
            sysroot,
            os.path.join(sysroot, "System32", "WindowsPowerShell", "v1.0"),
        ]
        clean = os.pathsep.join(parts)
    else:
        clean_bin = scratch / "clean-bin"
        clean_bin.mkdir(parents=True, exist_ok=True)
        # POSIX tools used by install.sh, setup, and the macOS bundle script (intentionally excluding bun/node/python/uv/open/xdg-open).
        tools = [
            "sh",
            "uname",
            "curl",
            "wget",
            "sha256sum",
            "shasum",
            "openssl",
            "awk",
            "mktemp",
            "cp",
            "chmod",
            "mv",
            "ln",
            "rm",
            "mkdir",
            "env",
            "dirname",
            "basename",
            "cat",
            "sed",
            "tr",
            "head",
            "tail",
            "grep",
            "test",
            "[",
            "kill",
            "ps",
            "id",
            "readlink",
            "date",
            "sleep",
            "true",
            "false",
            "wc",
            "sort",
            "cut",
        ]
        # Prefer standard system directories so we don't pick up shims from Homebrew/pyenv/nvm/bun.
        sys_path = os.pathsep.join(["/usr/bin", "/bin", "/usr/sbin", "/sbin"])
        for tool in tools:
            found = shutil.which(tool, path=sys_path) or shutil.which(tool)
            if found:
                dst = clean_bin / tool
                if not dst.exists():
                    os.symlink(found, dst)
        clean = str(clean_bin)

    for forbidden in ("bun", "node", "python", "python3", "uv"):
        found = shutil.which(forbidden, path=clean)
        if found is not None:
            raise CheckFailure("env", f"Clean PATH unexpectedly still resolves {forbidden!r} to {found}")
    return clean


class LocalArtifactServer:
    """Serves release, tampered, update-from, and update-to directories over loopback HTTP."""

    def __init__(self, routes: dict[str, Path], tampered_asset: str, tampered_sums: Path):
        self.routes = routes
        self.tampered_asset = tampered_asset
        self.tampered_sums = tampered_sums
        self._server: http.server.ThreadingHTTPServer | None = None
        self._thread: threading.Thread | None = None
        self.port: int = 0

    def start(self) -> None:
        routes = self.routes
        tampered_asset = self.tampered_asset
        tampered_sums = self.tampered_sums

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: Any) -> None:
                # Quiet unless debugging; requests are visible in step logs.
                pass

            def _send_file(self, path: Path) -> None:
                if not path.is_file():
                    self.send_error(404, f"Not found: {path.name}")
                    return
                size = path.stat().st_size
                content_type = (
                    "text/plain; charset=utf-8"
                    if path.suffix in (".sh", ".ps1", ".toml", ".json") or path.name == "SHA256SUMS"
                    else "application/octet-stream"
                )
                self.send_response(200)
                self.send_header("Content-Type", content_type)
                self.send_header("Content-Length", str(size))
                self.end_headers()
                with path.open("rb") as f:
                    shutil.copyfileobj(f, self.wfile, length=1024 * 1024)

            def _send_bytes(self, data: bytes, content_type: str = "application/octet-stream") -> None:
                self.send_response(200)
                self.send_header("Content-Type", content_type)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def do_GET(self) -> None:
                path = self.path.split("?", 1)[0].lstrip("/")
                if "/" not in path:
                    self.send_error(404, "Missing route prefix")
                    return
                prefix, rel = path.split("/", 1)
                if ".." in Path(rel).parts:
                    self.send_error(403, "Forbidden")
                    return
                if prefix == "tampered":
                    if rel == "SHA256SUMS":
                        self._send_file(tampered_sums)
                    elif rel == tampered_asset:
                        self._send_bytes(b"TAMPERED-THROUGHLINE-BINARY-BYTES\n")
                    else:
                        self.send_error(404, "Not found")
                    return
                folder = routes.get(prefix)
                if folder is None:
                    self.send_error(404, f"Unknown prefix: {prefix}")
                    return
                self._send_file(folder / rel)

        self._server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.port = int(self._server.server_address[1])
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()

    @property
    def base_url(self) -> str:
        return f"http://127.0.0.1:{self.port}"

    def stop(self) -> None:
        if self._server is not None:
            self._server.shutdown()
            self._server.server_close()
            self._server = None


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def http_request(
    url: str,
    *,
    method: str = "GET",
    headers: dict[str, str] | None = None,
    body: bytes | None = None,
    timeout: float = 15.0,
    follow_redirects: bool = True,
) -> tuple[int, dict[str, str], bytes]:
    handlers: list[Any] = [urllib.request.ProxyHandler({})]
    if not follow_redirects:
        handlers.append(_NoRedirect())
    opener = urllib.request.build_opener(*handlers)
    req = urllib.request.Request(url, data=body, headers=headers or {}, method=method)
    try:
        with opener.open(req, timeout=timeout) as resp:
            resp_headers = {k.lower(): v for k, v in resp.headers.items()}
            # Preserve all Set-Cookie headers if multiple.
            cookies = resp.headers.get_all("Set-Cookie")
            if cookies:
                resp_headers["set-cookie"] = "\n".join(cookies)
            return resp.status, resp_headers, resp.read()
    except urllib.error.HTTPError as e:
        resp_headers = {k.lower(): v for k, v in e.headers.items()}
        cookies = e.headers.get_all("Set-Cookie")
        if cookies:
            resp_headers["set-cookie"] = "\n".join(cookies)
        return e.code, resp_headers, e.read()


def run_cmd(
    cmd: list[str],
    *,
    env: dict[str, str],
    cwd: Path | None = None,
    stdin_text: str | None = None,
    timeout: float = 120.0,
) -> subprocess.CompletedProcess[str]:
    proc = subprocess.Popen(
        cmd,
        cwd=str(cwd) if cwd else None,
        env=env,
        stdin=subprocess.PIPE if stdin_text is not None else subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    try:
        stdout, stderr = proc.communicate(input=stdin_text, timeout=timeout)
    except subprocess.TimeoutExpired:
        if os.name == "nt":
            subprocess.run(["taskkill", "/F", "/T", "/PID", str(proc.pid)], capture_output=True, check=False)
        else:
            proc.kill()
        try:
            stdout, stderr = proc.communicate(timeout=5.0)
        except subprocess.TimeoutExpired:
            stdout, stderr = "", f"(timed out after {timeout}s and pipe stayed open by a detached child)"
        raise subprocess.TimeoutExpired(cmd, timeout, output=stdout, stderr=stderr)
    return subprocess.CompletedProcess(cmd, proc.returncode, stdout, stderr)


def dump_host_logs(library: Path) -> None:
    state = library / ".throughline"
    for name in ("host.json", "host.log", "host-output.log", "update.json", "update-result.json", "update.log"):
        p = state / name
        if p.is_file():
            log(f"--- {p} ---")
            try:
                log(p.read_text(encoding="utf-8", errors="replace")[-4000:])
            except OSError as exc:
                log(f"(could not read {p}: {exc})")


def get_windows_machine_path() -> str:
    import winreg  # type: ignore[import-not-found]

    with winreg.OpenKey(
        winreg.HKEY_LOCAL_MACHINE,
        r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment",
        0,
        winreg.KEY_READ,
    ) as key:
        try:
            value, _ = winreg.QueryValueEx(key, "Path")
            return str(value)
        except FileNotFoundError:
            return ""


def get_windows_user_path() -> str:
    import winreg  # type: ignore[import-not-found]

    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment", 0, winreg.KEY_READ) as key:
        try:
            value, _ = winreg.QueryValueEx(key, "Path")
            return str(value)
        except FileNotFoundError:
            return ""


def set_windows_user_path(value: str) -> None:
    import winreg  # type: ignore[import-not-found]

    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment", 0, winreg.KEY_SET_VALUE) as key:
        winreg.SetValueEx(key, "Path", 0, winreg.REG_EXPAND_SZ, value)


def run_installer(
    *,
    download_url: str,
    base_env: dict[str, str],
    install_dir: Path | None = None,
    no_launcher: bool = False,
) -> subprocess.CompletedProcess[str]:
    env = dict(base_env)
    env["THROUGHLINE_DOWNLOAD_URL"] = download_url
    if install_dir is not None:
        env["THROUGHLINE_INSTALL_DIR"] = str(install_dir)
    else:
        env.pop("THROUGHLINE_INSTALL_DIR", None)

    if os.name == "nt":
        cmd = [
            "powershell",
            "-NoProfile",
            "-File",
            str(REPO / "install.ps1"),
            "-NoOpen",
        ]
        if no_launcher:
            cmd.append("-NoLauncher")
    else:
        cmd = ["sh", str(REPO / "install.sh"), "--no-open"]
        if no_launcher:
            cmd.append("--no-launcher")
    return run_cmd(cmd, env=env, timeout=180.0)


def expected_default_exe(env: dict[str, str]) -> Path:
    if os.name == "nt":
        return Path(env["LOCALAPPDATA"]) / "Programs" / "Throughline" / "throughline.exe"
    return Path(env["HOME"]) / ".local" / "bin" / "throughline"


def expected_library(env: dict[str, str]) -> Path:
    if env.get("THROUGHLINE_HOME"):
        return Path(env["THROUGHLINE_HOME"]).resolve()
    home = Path(env["USERPROFILE"] if os.name == "nt" else env["HOME"])
    return (home / "Throughline").resolve()


def expected_skills_dir(env: dict[str, str]) -> Path:
    if env.get("THROUGHLINE_SKILLS_DIR"):
        return Path(env["THROUGHLINE_SKILLS_DIR"]).resolve()
    home = Path(env["USERPROFILE"] if os.name == "nt" else env["HOME"])
    return (home / ".agents" / "skills").resolve()


def wait_for_health(port: int, timeout: float = 20.0) -> dict[str, Any]:
    deadline = time.monotonic() + timeout
    last_err: str = "no response"
    while time.monotonic() < deadline:
        try:
            status, _, body = http_request(f"http://127.0.0.1:{port}/api/health", timeout=2.0)
            if status == 200:
                return json.loads(body.decode("utf-8"))
            last_err = f"HTTP {status}: {body[:200]!r}"
        except Exception as exc:
            last_err = str(exc)
        time.sleep(0.25)
    raise RuntimeError(f"Timed out waiting for /api/health on port {port}: {last_err}")


def wait_for_host_stopped(port: int, library: Path, timeout: float = 15.0) -> None:
    deadline = time.monotonic() + timeout
    host_json = library / ".throughline" / "host.json"
    last_health = None
    while time.monotonic() < deadline:
        alive = False
        try:
            status, _, body = http_request(f"http://127.0.0.1:{port}/api/health", timeout=1.0)
            if status == 200:
                alive = True
                last_health = body.decode("utf-8", errors="replace")
        except Exception:
            alive = False
        if not alive and not host_json.exists():
            return
        time.sleep(0.25)
    dump_host_logs(library)
    raise RuntimeError(
        f"Host on port {port} did not stop cleanly (alive={alive}, last_health={last_health!r}, host.json exists={host_json.exists()})"
    )


def check_install(server: LocalArtifactServer, base_env: dict[str, str], expected_version: str) -> Path:
    log("\n=== Check 1: install ===")
    res = run_installer(download_url=f"{server.base_url}/release", base_env=base_env)
    log(res.stdout)
    if res.stderr:
        log(f"[installer stderr]\n{res.stderr}")
    if res.returncode != 0:
        raise CheckFailure("install", f"Installer exited with {res.returncode}")

    exe = expected_default_exe(base_env)
    if not exe.is_file():
        raise CheckFailure("install", f"Expected executable not found at README path: {exe}")
    if os.name != "nt" and not os.access(exe, os.X_OK):
        raise CheckFailure("install", f"Installed executable is not marked executable: {exe}")

    # Check backward-compat alias beside the executable.
    if os.name == "nt":
        alias = exe.parent / "guided-learning.cmd"
        if not alias.is_file():
            raise CheckFailure("install", f"Expected guided-learning.cmd beside {exe}")
        user_path = get_windows_user_path()
        norm_bin = os.path.normcase(str(exe.parent).rstrip("\\"))
        parts = [os.path.normcase(p.strip().rstrip("\\")) for p in user_path.split(";") if p.strip()]
        if norm_bin not in parts:
            raise CheckFailure("install", f"Install dir {exe.parent} was not added to Windows User PATH: {user_path!r}")
    else:
        alias = exe.parent / "guided-learning"
        if not alias.is_symlink():
            raise CheckFailure("install", f"Expected guided-learning symlink beside {exe}")

    ver = run_cmd([str(exe), "--version"], env=base_env)
    if ver.returncode != 0:
        raise CheckFailure("install", f"`{exe} --version` failed (rc={ver.returncode}): {ver.stderr}")
    actual_version = ver.stdout.strip()
    if actual_version != expected_version:
        raise CheckFailure("install", f"`throughline --version` printed {actual_version!r}, expected {expected_version!r}")

    alias_cmd = ["cmd", "/c", str(alias), "--version"] if os.name == "nt" else [str(alias), "--version"]
    alias_ver = run_cmd(alias_cmd, env=base_env)
    if alias_ver.returncode != 0 or alias_ver.stdout.strip() != expected_version:
        raise CheckFailure(
            "install",
            f"guided-learning alias `--version` failed (rc={alias_ver.returncode}, out={alias_ver.stdout!r}, err={alias_ver.stderr!r})",
        )

    before_sha = sha256_file(exe)
    before_size = exe.stat().st_size

    # Tampered binary must be refused and leave the installed executable untouched.
    log("Testing tampered binary rejection...")
    bad = run_installer(download_url=f"{server.base_url}/tampered", base_env=base_env)
    if bad.returncode == 0:
        raise CheckFailure("install", "Installer succeeded on a tampered binary whose bytes do not match SHA256SUMS")
    combined = (bad.stdout + "\n" + bad.stderr).lower()
    if "checksum mismatch" not in combined:
        raise CheckFailure("install", f"Installer failed on tampered binary without checksum mismatch message:\n{bad.stdout}\n{bad.stderr}")

    after_sha = sha256_file(exe)
    after_size = exe.stat().st_size
    if after_sha != before_sha or after_size != before_size:
        raise CheckFailure("install", f"Tampered install modified installed executable ({before_sha} -> {after_sha})")

    leftover_tmp = [p.name for p in exe.parent.iterdir() if ".throughline.tmp" in p.name]
    if leftover_tmp:
        raise CheckFailure("install", f"Leftover temp files in {exe.parent} after failed install: {leftover_tmp}")

    log(f"PASS [install]: {exe} ({actual_version}, sha256={before_sha[:12]}...), tampered binary refused")
    return exe


def read_windows_shortcut(lnk: Path, env: dict[str, str], check_name: str) -> dict[str, str]:
    ps = (
        "$s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:TL_CHECK_LNK);"
        "Write-Output $s.TargetPath;Write-Output $s.Arguments;Write-Output $s.IconLocation"
    )
    res = run_cmd(["powershell", "-NoProfile", "-NonInteractive", "-Command", ps], env=dict(env, TL_CHECK_LNK=str(lnk)))
    if res.returncode != 0:
        raise CheckFailure(check_name, f"Could not resolve {lnk}: {res.stderr}")
    lines = res.stdout.splitlines()
    if len(lines) < 3:
        raise CheckFailure(check_name, f"Unexpected shortcut output for {lnk}: {res.stdout!r}")
    return {"target": lines[0].strip(), "args": lines[1].strip(), "icon": lines[2].strip()}


def write_windows_shortcut(lnk: Path, target: str, args: str, env: dict[str, str], check_name: str) -> None:
    lnk.parent.mkdir(parents=True, exist_ok=True)
    ps = (
        "$s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:TL_WRITE_LNK);"
        "$s.TargetPath=$env:TL_WRITE_TARGET;$s.Arguments=$env:TL_WRITE_ARGS;$s.Save()"
    )
    res = run_cmd(
        ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps],
        env=dict(env, TL_WRITE_LNK=str(lnk), TL_WRITE_TARGET=target, TL_WRITE_ARGS=args),
    )
    if res.returncode != 0:
        raise CheckFailure(check_name, f"Could not write shortcut {lnk}: {res.stderr}")


def check_setup(exe: Path, base_env: dict[str, str]) -> Path:
    log("\n=== Check 2: setup ===")

    # 1. Codex skill
    skill_dir = expected_skills_dir(base_env) / "throughline"
    if not skill_dir.is_dir():
        raise CheckFailure("setup", f"Codex skill directory missing: {skill_dir}")
    skill_md = skill_dir / "SKILL.md"
    if not skill_md.is_file() or "name: throughline" not in skill_md.read_text(encoding="utf-8"):
        raise CheckFailure("setup", f"Invalid or missing SKILL.md in {skill_dir}")

    repo_skill = REPO / "throughline" / "skill"
    expected_files = sorted(p.relative_to(repo_skill).as_posix() for p in repo_skill.rglob("*") if p.is_file())
    actual_files = sorted(p.relative_to(skill_dir).as_posix() for p in skill_dir.rglob("*") if p.is_file())
    if actual_files != expected_files:
        raise CheckFailure("setup", f"Installed skill files {actual_files} != repo skill files {expected_files}")
    for rel in expected_files:
        actual_text = (skill_dir / rel).read_text(encoding="utf-8").replace("\r\n", "\n")
        expected_text = (repo_skill / rel).read_text(encoding="utf-8").replace("\r\n", "\n")
        if actual_text != expected_text:
            raise CheckFailure("setup", f"Installed skill file differs from repo: {rel}")

    # 2. Library folder
    library = expected_library(base_env)
    if not library.is_dir():
        raise CheckFailure("setup", f"Course library folder missing: {library}")
    agents_md = library / "AGENTS.md"
    if not agents_md.is_file():
        raise CheckFailure("setup", f"Library AGENTS.md missing: {agents_md}")
    if not agents_md.read_text(encoding="utf-8").startswith(LIBRARY_MARKER):
        raise CheckFailure("setup", f"Library AGENTS.md does not start with expected marker: {agents_md}")

    # 3. Platform launcher
    sys_name = platform.system().lower()
    if sys_name == "windows":
        lnk = Path(base_env["APPDATA"]) / "Microsoft" / "Windows" / "Start Menu" / "Programs" / "Throughline.lnk"
        if not lnk.is_file():
            raise CheckFailure("setup", f"Windows Start Menu shortcut missing: {lnk}")
        info = read_windows_shortcut(lnk, base_env, "setup")
        resolved_target = os.path.normcase(os.path.realpath(info["target"]))
        resolved_exe = os.path.normcase(os.path.realpath(str(exe)))
        if resolved_target != resolved_exe:
            raise CheckFailure("setup", f"Shortcut target {info['target']!r} != installed exe {str(exe)!r}")
        if info["args"].strip() != "open":
            raise CheckFailure("setup", f"Shortcut arguments {info['args']!r} != 'open'")
        icon_path = Path(info["icon"].split(",", 1)[0])
        if not icon_path.is_file() or icon_path.stat().st_size == 0:
            raise CheckFailure("setup", f"Shortcut icon missing or empty: {info['icon']!r}")
        log(f"Windows launcher OK: {lnk} -> {info['target']} {info['args']} (icon {icon_path})")

    elif sys_name == "darwin":
        app_dirs = [Path(base_env.get("THROUGHLINE_APPLICATIONS", "/Applications")), Path(base_env["HOME"]) / "Applications"]
        bundle = next((d / "Throughline.app" for d in app_dirs if (d / "Throughline.app").is_dir()), None)
        if bundle is None:
            raise CheckFailure("setup", f"macOS app bundle Throughline.app not found in {[str(d) for d in app_dirs]}")
        plist = bundle / "Contents" / "Info.plist"
        if not plist.is_file():
            raise CheckFailure("setup", f"Info.plist missing in {bundle}")
        lint = run_cmd(["/usr/bin/plutil", "-lint", str(plist)], env=base_env)
        if lint.returncode != 0:
            raise CheckFailure("setup", f"plutil -lint failed on {plist}: {lint.stdout} {lint.stderr}")
        icns = bundle / "Contents" / "Resources" / "throughline.icns"
        if not icns.is_file() or icns.stat().st_size == 0:
            raise CheckFailure("setup", f"macOS icon missing or empty: {icns}")
        bundle_exe = bundle / "Contents" / "MacOS" / "Throughline"
        if not bundle_exe.is_file() or not os.access(bundle_exe, os.X_OK):
            raise CheckFailure("setup", f"macOS bundle executable missing or not executable: {bundle_exe}")
        script_text = bundle_exe.read_text(encoding="utf-8")
        if str(exe) not in script_text:
            raise CheckFailure("setup", f"macOS bundle executable does not reference {exe}: {script_text!r}")

        # Launching the bundle's executable must start the host.
        log(f"Launching macOS bundle executable {bundle_exe}...")
        launched = run_cmd([str(bundle_exe)], env=base_env, timeout=45.0)
        if launched.returncode != 0:
            dump_host_logs(library)
            raise CheckFailure(
                "setup",
                f"Launching {bundle_exe} exited with {launched.returncode}: {launched.stdout}\n{launched.stderr}",
            )
        host_json = library / ".throughline" / "host.json"
        if not host_json.is_file():
            dump_host_logs(library)
            raise CheckFailure("setup", f"Launching {bundle_exe} did not create {host_json}")
        rec = json.loads(host_json.read_text(encoding="utf-8"))
        try:
            health = wait_for_health(int(rec["port"]), timeout=15.0)
            if health.get("pid") != rec.get("pid"):
                raise CheckFailure("setup", f"Bundle host /api/health pid {health} != host.json {rec}")
        finally:
            stop_res = run_cmd([str(exe), "stop"], env=base_env)
            if stop_res.returncode != 0:
                log(f"Warning: stop after macOS bundle check returned {stop_res.returncode}: {stop_res.stderr}")
            wait_for_host_stopped(int(rec["port"]), library, timeout=15.0)
        log(f"macOS launcher OK: {bundle} (Info.plist valid, bundle executable started host on port {rec['port']})")

    else:
        xdg_data = Path(base_env.get("XDG_DATA_HOME") or (Path(base_env["HOME"]) / ".local" / "share"))
        desktop = xdg_data / "applications" / "throughline.desktop"
        if not desktop.is_file():
            raise CheckFailure("setup", f"Linux desktop entry missing: {desktop}")
        validator = shutil.which("desktop-file-validate")
        if not validator:
            raise CheckFailure("setup", "desktop-file-validate not installed on Linux runner")
        val = run_cmd([validator, str(desktop)], env=os.environ.copy())
        if val.returncode != 0:
            raise CheckFailure("setup", f"desktop-file-validate failed on {desktop}:\n{val.stdout}\n{val.stderr}")
        text = desktop.read_text(encoding="utf-8")
        expected_exec = f'Exec="{exe}" open'
        if expected_exec not in text:
            raise CheckFailure("setup", f"Desktop entry missing {expected_exec!r}:\n{text}")
        m = re.search(r"^Icon=(.+)$", text, re.MULTILINE)
        if not m or not Path(m.group(1).strip()).is_file() or Path(m.group(1).strip()).stat().st_size == 0:
            raise CheckFailure("setup", f"Desktop entry icon missing or empty:\n{text}")
        log(f"Linux launcher OK: {desktop} (desktop-file-validate passed)")

    log(f"PASS [setup]: launcher, Codex skill ({len(expected_files)} files), and library ({library}) verified")
    return library


def check_command(exe: Path, library: Path, base_env: dict[str, str], expected_version: str, scratch: Path) -> None:
    log("\n=== Check 3: command ===")

    # Quick CLI JSON operation smoke test against a throwaway workspace.
    smoke_course = scratch / "smoke-course"
    init_res = run_cmd([str(exe), "--workspace", str(smoke_course)], env=base_env, stdin_text='{"op":"course.init","title":"Smoke"}')
    if init_res.returncode != 0 or not json.loads(init_res.stdout).get("ok"):
        raise CheckFailure("command", f"CLI course.init failed (rc={init_res.returncode}): {init_res.stdout} {init_res.stderr}")
    status_res = run_cmd([str(exe), "--workspace", str(smoke_course)], env=base_env, stdin_text='{"op":"course.status"}')
    if status_res.returncode != 0 or not json.loads(status_res.stdout).get("ok"):
        raise CheckFailure("command", f"CLI course.status failed (rc={status_res.returncode}): {status_res.stdout} {status_res.stderr}")

    port1 = free_port()
    port2 = free_port()
    while port2 == port1:
        port2 = free_port()

    try:
        # 1. Start host with `throughline open --no-browser --port <port1>`.
        open1 = run_cmd([str(exe), "open", "--no-browser", "--port", str(port1)], env=base_env, timeout=45.0)
        if open1.returncode != 0:
            dump_host_logs(library)
            raise CheckFailure("command", f"`throughline open` failed (rc={open1.returncode}): {open1.stdout}\n{open1.stderr}")

        m = re.search(rf"http://127\.0\.0\.1:{port1}/\?code=([0-9a-f]+)", open1.stdout)
        if not m:
            dump_host_logs(library)
            raise CheckFailure("command", f"`throughline open` did not print expected sign-in URL for port {port1}: {open1.stdout!r}")
        signin_url = m.group(0)

        host_json = library / ".throughline" / "host.json"
        if not host_json.is_file():
            raise CheckFailure("command", f"host.json missing after `open`: {host_json}")
        rec1 = json.loads(host_json.read_text(encoding="utf-8"))
        if rec1.get("port") != port1 or not isinstance(rec1.get("pid"), int):
            raise CheckFailure("command", f"Unexpected host.json: {rec1}")

        health1 = wait_for_health(port1)
        if health1.get("pid") != rec1["pid"]:
            raise CheckFailure("command", f"/api/health pid {health1} != host.json {rec1}")

        # Unauthenticated API call must be rejected with 401.
        st_unauth, _, body_unauth = http_request(f"http://127.0.0.1:{port1}/api/library")
        if st_unauth != 401:
            raise CheckFailure("command", f"Unauthenticated /api/library returned {st_unauth}, expected 401: {body_unauth!r}")

        # Redeem one-time sign-in URL and verify cookie + HTML page + static asset + API.
        st_red, hdr_red, _ = http_request(signin_url, follow_redirects=False)
        if st_red != 303:
            raise CheckFailure("command", f"Sign-in URL returned {st_red}, expected 303")
        set_cookie = hdr_red.get("set-cookie", "")
        cm = re.search(rf"(throughline-{port1}=[^;\r\n]+)", set_cookie)
        if not cm:
            raise CheckFailure("command", f"Sign-in redirect did not set throughline-{port1} cookie: {set_cookie!r}")
        cookie_header = cm.group(1)

        st_html, _, body_html = http_request(f"http://127.0.0.1:{port1}/", headers={"Cookie": cookie_header})
        html_text = body_html.decode("utf-8", errors="replace")
        if st_html != 200 or "<html" not in html_text.lower():
            raise CheckFailure("command", f"GET / returned status {st_html} without HTML page: {html_text[:300]!r}")
        asset_m = re.search(r'(?:src|href)="(/assets/[^"]+)"', html_text)
        if not asset_m:
            raise CheckFailure("command", f"GET / HTML did not reference any /assets/... bundle: {html_text[:500]!r}")
        st_asset, _, body_asset = http_request(f"http://127.0.0.1:{port1}{asset_m.group(1)}", headers={"Cookie": cookie_header})
        if st_asset != 200 or len(body_asset) == 0:
            raise CheckFailure("command", f"Embedded asset {asset_m.group(1)} returned status {st_asset}, len={len(body_asset)}")

        st_about, _, body_about = http_request(f"http://127.0.0.1:{port1}/api/about", headers={"Cookie": cookie_header})
        if st_about != 200 or json.loads(body_about).get("version") != expected_version:
            raise CheckFailure("command", f"GET /api/about with cookie returned {st_about} {body_about!r}")

        st_lib, _, body_lib = http_request(f"http://127.0.0.1:{port1}/api/library", headers={"Cookie": cookie_header})
        if st_lib != 200 or not isinstance(json.loads(body_lib).get("courses"), list):
            raise CheckFailure("command", f"GET /api/library returned {st_lib} {body_lib!r}")

        host_key = (library / ".throughline" / "host.key").read_text(encoding="ascii").strip()
        st_key, _, body_key = http_request(f"http://127.0.0.1:{port1}/api/about", headers={"X-Throughline-Key": host_key})
        if st_key != 200 or json.loads(body_key).get("version") != expected_version:
            raise CheckFailure("command", f"GET /api/about with X-Throughline-Key returned {st_key} {body_key!r}")

        # 2. Second `open` must reuse the running host on port1 with the same PID.
        open2 = run_cmd([str(exe), "open", "--no-browser", "--port", str(port2)], env=base_env, timeout=45.0)
        if open2.returncode != 0:
            raise CheckFailure("command", f"Second `throughline open` failed (rc={open2.returncode}): {open2.stderr}")
        if f"http://127.0.0.1:{port1}/?code=" not in open2.stdout:
            raise CheckFailure("command", f"Second `open` did not reuse running host on port {port1}: {open2.stdout!r}")
        health2 = wait_for_health(port1)
        if health2.get("pid") != rec1["pid"]:
            raise CheckFailure("command", f"Second `open` changed PID ({rec1['pid']} -> {health2.get('pid')}) instead of reusing")

        # 3. `throughline stop` stops the host cleanly, and a second `stop` reports not running.
        stop1 = run_cmd([str(exe), "stop"], env=base_env, timeout=30.0)
        if stop1.returncode != 0:
            raise CheckFailure("command", f"`throughline stop` failed (rc={stop1.returncode}): {stop1.stdout} {stop1.stderr}")
        wait_for_host_stopped(port1, library)

        stop2 = run_cmd([str(exe), "stop"], env=base_env, timeout=15.0)
        if stop2.returncode != 0 or "No learning host is running" not in stop2.stdout:
            raise CheckFailure("command", f"Second `throughline stop` unexpected: rc={stop2.returncode}, out={stop2.stdout!r}")

        # 4. Replacing a host that refuses the current key (as when host.key changed / older host).
        open3 = run_cmd([str(exe), "open", "--no-browser", "--port", str(port1)], env=base_env, timeout=45.0)
        if open3.returncode != 0:
            raise CheckFailure("command", f"Restart `throughline open` failed: {open3.stderr}")
        pid_old = wait_for_health(port1)["pid"]

        # Rotate host.key on disk so the running host rejects the new key, then run `open --port port2`.
        new_key = hashlib.sha256(f"rotated-{time.time_ns()}".encode()).hexdigest()
        (library / ".throughline" / "host.key").write_text(new_key, encoding="ascii")

        open4 = run_cmd([str(exe), "open", "--no-browser", "--port", str(port2)], env=base_env, timeout=45.0)
        if open4.returncode != 0:
            dump_host_logs(library)
            raise CheckFailure("command", f"Replacement `throughline open` failed (rc={open4.returncode}): {open4.stdout}\n{open4.stderr}")
        if f"http://127.0.0.1:{port2}/?code=" not in open4.stdout:
            raise CheckFailure("command", f"Replacement `open` did not start fresh host on port {port2}: {open4.stdout!r}")
        pid_new = wait_for_health(port2)["pid"]
        if pid_new == pid_old:
            raise CheckFailure("command", f"Replacement `open` kept old PID {pid_old}")
        st_new_about, _, _ = http_request(f"http://127.0.0.1:{port2}/api/about", headers={"X-Throughline-Key": new_key})
        if st_new_about != 200:
            raise CheckFailure("command", f"Replacement host did not accept new host.key (status {st_new_about})")

        # Stop replacement host cleanly.
        stop3 = run_cmd([str(exe), "stop"], env=base_env, timeout=30.0)
        if stop3.returncode != 0:
            raise CheckFailure("command", f"Final `throughline stop` failed: {stop3.stderr}")
        wait_for_host_stopped(port2, library)
    except Exception:
        # Best-effort cleanup so we don't leave a stray host running.
        run_cmd([str(exe), "stop"], env=base_env, timeout=15.0)
        raise

    log(f"PASS [command]: open/HTML/API/auth, reuse (port {port1}), stop, and stale-key replacement (port {port2}) verified")


def check_self_update(
    server: LocalArtifactServer,
    base_env: dict[str, str],
    installed_exe: Path,
    installed_version: str,
    update_from_version: str,
    update_to_version: str,
    scratch: Path,
) -> None:
    log("\n=== Check 4: self-update ===")

    # Use an isolated install dir and library for self-update so we also verify THROUGHLINE_INSTALL_DIR
    # and handle dev builds (1.0.0-dev) where newer() intentionally reports available: false.
    update_bin_dir = scratch / "update-bin"
    update_library = scratch / "update-library"
    update_env = dict(base_env)
    update_env["THROUGHLINE_HOME"] = str(update_library)
    update_env["THROUGHLINE_UPDATE_URL"] = f"{server.base_url}/update-to/package.json"
    update_env["THROUGHLINE_DOWNLOAD_URL"] = f"{server.base_url}/update-to"

    saved_win_path = get_windows_user_path() if os.name == "nt" else None

    try:
        # If the main artifact is a dev build, verify dev builds report available: false first,
        # then install the release-versioned `update-from` binary via THROUGHLINE_INSTALL_DIR.
        if is_dev_version(installed_version):
            log(f"Main artifact is a dev build ({installed_version}); installing release-versioned {update_from_version} into THROUGHLINE_INSTALL_DIR={update_bin_dir}...")
            res = run_installer(
                download_url=f"{server.base_url}/update-from",
                base_env=update_env,
                install_dir=update_bin_dir,
                no_launcher=True,
            )
            if res.returncode != 0:
                raise CheckFailure("self-update", f"Installing {update_from_version} into THROUGHLINE_INSTALL_DIR failed:\n{res.stdout}\n{res.stderr}")
            exe = update_bin_dir / ("throughline.exe" if os.name == "nt" else "throughline")
            from_version = update_from_version
        else:
            # Main artifact is already a release version; copy it into update_bin_dir so Check 4 stays isolated.
            update_bin_dir.mkdir(parents=True, exist_ok=True)
            exe = update_bin_dir / installed_exe.name
            shutil.copy2(installed_exe, exe)
            from_version = installed_version

        if not exe.is_file():
            raise CheckFailure("self-update", f"Executable for self-update missing at {exe}")

        ver0 = run_cmd([str(exe), "--version"], env=update_env)
        if ver0.returncode != 0 or ver0.stdout.strip() != from_version:
            raise CheckFailure("self-update", f"Pre-update `--version` returned {ver0.stdout!r}, expected {from_version!r}")

        port = free_port()
        open_res = run_cmd([str(exe), "open", "--no-browser", "--port", str(port)], env=update_env, timeout=45.0)
        if open_res.returncode != 0:
            dump_host_logs(update_library)
            raise CheckFailure("self-update", f"Starting {from_version} host failed: {open_res.stdout}\n{open_res.stderr}")

        health_before = wait_for_health(port)
        old_pid = health_before["pid"]
        key = (update_library / ".throughline" / "host.key").read_text(encoding="ascii").strip()
        auth = {"X-Throughline-Key": key}

        st_about, _, body_about = http_request(f"http://127.0.0.1:{port}/api/about", headers=auth)
        if st_about != 200 or json.loads(body_about).get("version") != from_version:
            raise CheckFailure("self-update", f"Pre-update /api/about returned {st_about} {body_about!r}")

        st_upd, _, body_upd = http_request(f"http://127.0.0.1:{port}/api/update?fresh=1", headers=auth)
        if st_upd != 200:
            dump_host_logs(update_library)
            raise CheckFailure("self-update", f"GET /api/update?fresh=1 failed ({st_upd}): {body_upd!r}")
        upd = json.loads(body_upd)
        if upd != {"version": from_version, "latest": update_to_version, "available": True}:
            raise CheckFailure("self-update", f"Unexpected GET /api/update response: {upd}")

        log(f"Triggering POST /api/update/install on port {port} (PID {old_pid}: {from_version} -> {update_to_version})...")
        st_inst, _, body_inst = http_request(
            f"http://127.0.0.1:{port}/api/update/install",
            method="POST",
            headers={**auth, "Content-Type": "application/json"},
            body=b"{}",
        )
        if st_inst != 200:
            dump_host_logs(update_library)
            raise CheckFailure("self-update", f"POST /api/update/install returned {st_inst}: {body_inst!r}")
        inst = json.loads(body_inst).get("update", {})
        if inst.get("state") != "running" or inst.get("to") != update_to_version:
            raise CheckFailure("self-update", f"Unexpected POST /api/update/install response: {body_inst!r}")

        # Poll the SAME port until the restarted host answers with the new version.
        deadline = time.monotonic() + 60.0
        new_version = None
        new_pid = None
        update_json_path = update_library / ".throughline" / "update.json"
        while time.monotonic() < deadline:
            if update_json_path.is_file():
                try:
                    ujson = json.loads(update_json_path.read_text(encoding="utf-8"))
                    if ujson.get("state") == "failed":
                        dump_host_logs(update_library)
                        raise CheckFailure("self-update", f"Self-update failed: {ujson.get('message')}")
                except json.JSONDecodeError:
                    pass
            try:
                st, _, b = http_request(f"http://127.0.0.1:{port}/api/about", headers=auth, timeout=2.0)
                if st == 200:
                    v = json.loads(b).get("version")
                    if v == update_to_version:
                        h = wait_for_health(port, timeout=5.0)
                        new_version = v
                        new_pid = h.get("pid")
                        break
            except Exception:
                pass
            time.sleep(0.3)

        if new_version != update_to_version:
            dump_host_logs(update_library)
            raise CheckFailure("self-update", f"Host on port {port} did not come back on version {update_to_version} within 60s")
        if new_pid == old_pid:
            raise CheckFailure("self-update", f"Updated host still has old PID {old_pid}")

        # Calling GET /api/update/install on the new host clears update.json and update-result.json.
        st_prog, _, body_prog = http_request(f"http://127.0.0.1:{port}/api/update/install", headers=auth)
        if st_prog != 200 or json.loads(body_prog) != {"update": None}:
            dump_host_logs(update_library)
            raise CheckFailure("self-update", f"Post-update GET /api/update/install returned {st_prog} {body_prog!r}")
        for name in ("update.json", "update-result.json"):
            if (update_library / ".throughline" / name).exists():
                raise CheckFailure("self-update", f"Post-update state file was not cleared: {name}")

        # Wait up to 15s for `<exe>.old` to be deleted (Windows retries cleanup after 2s).
        old_exe = Path(f"{exe}.old")
        old_deadline = time.monotonic() + 15.0
        while old_exe.exists() and time.monotonic() < old_deadline:
            time.sleep(0.3)
        if old_exe.exists():
            dump_host_logs(update_library)
            raise CheckFailure("self-update", f"Old executable was not deleted after restart: {old_exe}")

        ver1 = run_cmd([str(exe), "--version"], env=update_env)
        if ver1.returncode != 0 or ver1.stdout.strip() != update_to_version:
            raise CheckFailure("self-update", f"Post-update `--version` returned {ver1.stdout!r}, expected {update_to_version!r}")

        stop_res = run_cmd([str(exe), "stop"], env=update_env, timeout=30.0)
        if stop_res.returncode != 0 or "No learning host is running" in stop_res.stdout:
            dump_host_logs(update_library)
            raise CheckFailure(
                "self-update",
                f"Stopping updated host failed (rc={stop_res.returncode}, out={stop_res.stdout!r}, err={stop_res.stderr!r})",
            )
        try:
            wait_for_host_stopped(port, update_library)
        except RuntimeError as exc:
            raise CheckFailure("self-update", f"{exc} (stop out={stop_res.stdout!r}, err={stop_res.stderr!r})") from exc
        log(f"PASS [self-update]: {from_version} (PID {old_pid}) -> {update_to_version} (PID {new_pid}) on port {port}, .old cleaned up")
    finally:
        if saved_win_path is not None:
            set_windows_user_path(saved_win_path)
        exe_cleanup = update_bin_dir / ("throughline.exe" if os.name == "nt" else "throughline")
        if exe_cleanup.is_file():
            run_cmd([str(exe_cleanup), "stop"], env=update_env, timeout=15.0)


def read_old_documents(db_path: Path) -> list[tuple[str, str, str]]:
    db = sqlite3.connect(str(db_path))
    try:
        return db.execute("SELECT namespace, key, value FROM documents ORDER BY namespace, key").fetchall()
    finally:
        db.close()


def load_python_fixture_course(course_dir: Path) -> list[tuple[str, str, str]]:
    """Materialize tests/fixtures/courses/format-7.sql into course_dir and return all format-7 documents."""
    fixture = REPO / "tests" / "fixtures" / "courses" / "format-7.sql"
    if not fixture.is_file():
        raise CheckFailure("upgrade", f"Course fixture missing: {fixture}")

    # Load NOTES from tests/fixtures/make_course.py without importing its runtime dependencies.
    make_course_text = (REPO / "tests" / "fixtures" / "make_course.py").read_text(encoding="utf-8")
    m = re.search(r"NOTES = '''(.*?)'''", make_course_text, re.DOTALL)
    if not m:
        raise CheckFailure("upgrade", "Could not extract NOTES from tests/fixtures/make_course.py")
    notes_bytes = m.group(1).encode("utf-8")

    course_dir.mkdir(parents=True, exist_ok=True)
    escaped_path = json.dumps(str(course_dir))[1:-1].replace("'", "''")
    db_path = course_dir / "course.sqlite3"
    db = sqlite3.connect(str(db_path))
    try:
        db.executescript(fixture.read_text(encoding="utf-8").replace("@COURSE@", escaped_path))
        sources = [json.loads(value) for (value,) in db.execute("SELECT value FROM documents WHERE namespace='sources'")]
    finally:
        db.close()

    (course_dir / "inputs").mkdir(parents=True, exist_ok=True)
    (course_dir / "inputs" / "notes.md").write_bytes(notes_bytes)
    notes_sha = hashlib.sha256(notes_bytes).hexdigest()
    for src in sources:
        if src.get("revision") != notes_sha:
            raise CheckFailure("upgrade", f"Fixture source revision {src.get('revision')} != NOTES sha256 {notes_sha}")
        src_dir = course_dir / "sources" / src["id"]
        src_dir.mkdir(parents=True, exist_ok=True)
        (src_dir / src["revision"]).write_bytes(notes_bytes)
    return read_old_documents(db_path)


def fresh_shell_which_throughline(env: dict[str, str]) -> tuple[str | None, str]:
    """Resolve `throughline` the way a brand-new user terminal would, returning (resolved_path, effective_path)."""
    if os.name == "nt":
        machine_path = get_windows_machine_path()
        user_path = get_windows_user_path()
        raw = ";".join(p for p in (machine_path, user_path) if p)
        # Expand %USERPROFILE%, %LOCALAPPDATA%, etc. against env.
        old_env = os.environ.copy()
        try:
            os.environ.update(env)
            effective = os.path.expandvars(raw)
        finally:
            os.environ.clear()
            os.environ.update(old_env)
        found = shutil.which("throughline", path=effective)
        return found, effective

    shell = "/bin/zsh" if platform.system().lower() == "darwin" else "/bin/bash"
    flags = "-lic" if platform.system().lower() == "darwin" else "-ic"
    probe_env = dict(env)
    probe_env["PATH"] = "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
    cmd = 'printf "\\n___TL_FOUND___%s\\n___TL_PATH___%s\\n" "$(command -v throughline || true)" "$PATH"'
    res = run_cmd([shell, flags, cmd], env=probe_env, timeout=30.0)
    found = None
    effective = ""
    for line in res.stdout.splitlines():
        if line.startswith("___TL_FOUND___"):
            val = line[len("___TL_FOUND___") :].strip()
            found = val or None
        elif line.startswith("___TL_PATH___"):
            effective = line[len("___TL_PATH___") :].strip()
    return found, effective


def clean_before_upgrade(base_env: dict[str, str]) -> None:
    """Remove any Throughline 1.0 install/setup artifacts from Checks 1-4 so Check 5 starts from a clean slate."""
    exe = expected_default_exe(base_env)
    if exe.is_file():
        run_cmd([str(exe), "stop"], env=base_env, timeout=15.0)
    if os.name == "nt":
        shutil.rmtree(exe.parent, ignore_errors=True)
        norm_bin = os.path.normcase(str(exe.parent).rstrip("\\"))
        cur_path = get_windows_user_path()
        kept = [p for p in cur_path.split(";") if p.strip() and os.path.normcase(p.strip().rstrip("\\")) != norm_bin]
        set_windows_user_path(";".join(kept))
        lnk = Path(base_env["APPDATA"]) / "Microsoft" / "Windows" / "Start Menu" / "Programs" / "Throughline.lnk"
        lnk.unlink(missing_ok=True)
        taskbar_dir = Path(base_env["APPDATA"]) / "Microsoft" / "Internet Explorer" / "Quick Launch" / "User Pinned" / "TaskBar"
        for name in ("Throughline (pinned).lnk", "Unrelated Python App.lnk"):
            (taskbar_dir / name).unlink(missing_ok=True)
    else:
        exe.unlink(missing_ok=True)
        (exe.parent / "guided-learning").unlink(missing_ok=True)
        if platform.system().lower() == "darwin":
            for d in (Path(base_env.get("THROUGHLINE_APPLICATIONS", "/Applications")), Path(base_env["HOME"]) / "Applications"):
                shutil.rmtree(d / "Throughline.app", ignore_errors=True)
        else:
            xdg_data = Path(base_env.get("XDG_DATA_HOME") or (Path(base_env["HOME"]) / ".local" / "share"))
            (xdg_data / "applications" / "throughline.desktop").unlink(missing_ok=True)
            (xdg_data / "icons" / "throughline.png").unlink(missing_ok=True)
    shutil.rmtree(expected_skills_dir(base_env) / "throughline", ignore_errors=True)
    shutil.rmtree(expected_library(base_env), ignore_errors=True)


OLD_PYTHON_TAG = "v0.76.1"
OLD_PYTHON_VERSION = "0.76.1"


def read_git_file_at_tag(tag: str, rel_path: str, check_name: str) -> str:
    """Read `rel_path` from git tag `tag`, fetching the tag lazily if shallow checkout omitted it."""
    git_env = dict(os.environ)
    show = run_cmd(["git", "show", f"{tag}:{rel_path}"], env=git_env, cwd=REPO, timeout=30.0)
    if show.returncode != 0:
        fetch = run_cmd(
            ["git", "fetch", "--no-tags", "--depth=1", "origin", f"refs/tags/{tag}:refs/tags/{tag}"],
            env=git_env,
            cwd=REPO,
            timeout=60.0,
        )
        if fetch.returncode != 0:
            raise CheckFailure(
                check_name,
                f"Could not fetch {tag} tag to read {rel_path} (rc={fetch.returncode}): {fetch.stderr}",
            )
        show = run_cmd(["git", "show", f"{tag}:{rel_path}"], env=git_env, cwd=REPO, timeout=30.0)
    if show.returncode != 0:
        raise CheckFailure(check_name, f"Could not read {tag}:{rel_path}: {show.stderr}")
    return show.stdout


def install_python_throughline_v0761(
    base_env: dict[str, str],
    scratch: Path,
    check_name: str,
) -> tuple[dict[str, str], str, str, str]:
    """Install Python Throughline 0.76.1 from the `v0.76.1` tag (never reading `stable`); return (stable_env, old_found, old_shell_path, old_ver)."""
    log(f"Installing Python Throughline {OLD_PYTHON_VERSION} from tag {OLD_PYTHON_TAG} (independent of `stable`)...")
    stable_env = dict(os.environ)
    for var in ("THROUGHLINE_HOME", "GUIDED_LEARNING_HOME", "THROUGHLINE_INSTALL_DIR", "THROUGHLINE_SKILLS_DIR", "THROUGHLINE_UPDATE_URL", "THROUGHLINE_DOWNLOAD_URL", "THROUGHLINE_INSTALL_SCRIPT_URL", "XDG_BIN_HOME"):
        stable_env.pop(var, None)

    script_name = "install.ps1" if os.name == "nt" else "install.sh"
    raw_installer = read_git_file_at_tag(OLD_PYTHON_TAG, script_name, check_name)
    stable_pkg = "throughline[pdf] @ git+https://github.com/keweijun/throughline@stable"
    tagged_pkg = f"throughline[pdf] @ git+https://github.com/keweijun/throughline@{OLD_PYTHON_TAG}"
    if raw_installer.count(stable_pkg) != 1:
        raise CheckFailure(
            check_name,
            f"Expected {OLD_PYTHON_TAG}:{script_name} to contain {stable_pkg!r} once, found {raw_installer.count(stable_pkg)}",
        )
    patched_installer = raw_installer.replace(stable_pkg, tagged_pkg, 1)
    non_comment_stable = [
        line.strip()
        for line in patched_installer.splitlines()
        if line.strip() and not line.lstrip().startswith("#") and "stable" in line
    ]
    if non_comment_stable:
        raise CheckFailure(
            check_name,
            f"Patched {OLD_PYTHON_TAG}:{script_name} still references `stable` in executable lines: {non_comment_stable!r}",
        )
    script_dir = scratch / f"v0761-installer-{check_name}"
    script_dir.mkdir(parents=True, exist_ok=True)
    installer_path = script_dir / script_name
    installer_path.write_text(patched_installer, encoding="utf-8")

    if os.name == "nt":
        stable_env["USERPROFILE"] = base_env["USERPROFILE"]
        stable_env["LOCALAPPDATA"] = base_env["LOCALAPPDATA"]
        stable_env["APPDATA"] = base_env["APPDATA"]
        # GitHub Actions runs steps in pwsh (PowerShell 7), whose PSModulePath breaks Windows PowerShell 5.1 modules.
        # Python uppercases env var keys on Windows, so strip case-insensitively.
        for k in list(stable_env):
            if k.lower() == "psmodulepath":
                del stable_env[k]
        old_inst = run_cmd(
            ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(installer_path), "-NoOpen"],
            env=stable_env,
            timeout=300.0,
        )
    else:
        stable_env["HOME"] = base_env["HOME"]
        if "XDG_CONFIG_HOME" in base_env:
            stable_env["XDG_CONFIG_HOME"] = base_env["XDG_CONFIG_HOME"]
        if "XDG_DATA_HOME" in base_env:
            stable_env["XDG_DATA_HOME"] = base_env["XDG_DATA_HOME"]
        if "THROUGHLINE_APPLICATIONS" in base_env:
            stable_env["THROUGHLINE_APPLICATIONS"] = base_env["THROUGHLINE_APPLICATIONS"]
        # Give 0.76.1's installer a realistic learner PATH (without ~/.local/bin) and SHELL so `uv tool update-shell`
        # updates the shell rc files just as it does on a learner's computer.
        if platform.system().lower() == "darwin":
            stable_env["SHELL"] = "/bin/zsh"
            stable_env["PATH"] = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
        else:
            stable_env["SHELL"] = "/bin/bash"
            stable_env["PATH"] = "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
        old_inst = run_cmd(["sh", str(installer_path), "--no-open"], env=stable_env, timeout=300.0)

    log(old_inst.stdout)
    if old_inst.stderr:
        log(f"[{OLD_PYTHON_TAG} installer stderr]\n{old_inst.stderr}")
    if old_inst.returncode != 0:
        raise CheckFailure(check_name, f"Installing Python Throughline from {OLD_PYTHON_TAG} failed (rc={old_inst.returncode})")

    old_found, old_shell_path = fresh_shell_which_throughline(stable_env)
    log(f"After {OLD_PYTHON_TAG} install, fresh shell resolves `throughline` -> {old_found!r}")
    if not old_found:
        raise CheckFailure(check_name, f"Fresh shell could not find Python Throughline after {OLD_PYTHON_TAG} install (PATH={old_shell_path!r})")
    old_ver_res = run_cmd([old_found, "--version"], env=dict(stable_env, PATH=old_shell_path), timeout=30.0)
    old_ver = old_ver_res.stdout.strip()
    log(f"Python Throughline version: {old_ver!r}")
    if old_ver_res.returncode != 0 or old_ver != OLD_PYTHON_VERSION:
        raise CheckFailure(
            check_name,
            f"Expected Python Throughline {OLD_PYTHON_VERSION!r}, got rc={old_ver_res.returncode} out={old_ver!r} err={old_ver_res.stderr!r}",
        )
    return stable_env, old_found, old_shell_path, old_ver


def verify_converted_course(
    port: int,
    auth: dict[str, str],
    library: Path,
    course_dir: Path,
    course_key: str,
    pre_convert_docs: list[tuple[str, str, str]],
    check_name: str,
) -> None:
    """Verify format-7 backup, format-1000 user_version, live tables, section body, and library listing."""
    backup_path = course_dir / "backups" / "course-format-7.sqlite3"
    if not backup_path.is_file():
        raise CheckFailure(check_name, f"Format-7 backup missing after conversion: {backup_path}")
    backup_db = sqlite3.connect(str(backup_path))
    try:
        integrity = backup_db.execute("PRAGMA integrity_check").fetchone()[0]
    finally:
        backup_db.close()
    if integrity != "ok":
        raise CheckFailure(check_name, f"Format-7 backup failed PRAGMA integrity_check: {integrity!r}")
    backup_docs = read_old_documents(backup_path)
    if backup_docs != pre_convert_docs:
        raise CheckFailure(
            check_name,
            f"Format-7 backup documents ({len(backup_docs)}) differ from pre-conversion DB ({len(pre_convert_docs)})",
        )

    db = sqlite3.connect(str(course_dir / "course.sqlite3"))
    try:
        user_version = db.execute("PRAGMA user_version").fetchone()[0]
    finally:
        db.close()
    if user_version != 1000:
        raise CheckFailure(check_name, f"Converted course.sqlite3 PRAGMA user_version={user_version}, expected 1000")

    st_live, _, body_live = http_request(f"http://127.0.0.1:{port}/api/courses/{course_key}/live", headers=auth)
    if st_live != 200:
        dump_host_logs(library)
        raise CheckFailure(check_name, f"GET /api/courses/{course_key}/live returned {st_live}: {body_live!r}")
    tables = json.loads(body_live).get("tables", {})
    for tbl in ("sections", "lessons", "turns", "annotations", "memory_entries", "exercises", "side_questions", "sources"):
        rows = tables.get(tbl, {}).get("rows", [])
        if not rows:
            raise CheckFailure(check_name, f"Converted course live table {tbl!r} is empty")

    st_sec, _, body_sec = http_request(f"http://127.0.0.1:{port}/api/courses/{course_key}/sections/paths", headers=auth)
    if st_sec != 200 or "Path amplitudes" not in body_sec.decode("utf-8", errors="replace"):
        raise CheckFailure(check_name, f"GET /api/courses/{course_key}/sections/paths did not serve lesson records: {st_sec} {body_sec[:300]!r}")

    st_lib2, _, body_lib2 = http_request(f"http://127.0.0.1:{port}/api/library", headers=auth)
    lib_q2 = next((c for c in json.loads(body_lib2).get("courses", []) if c.get("name") == "quantum"), None)
    if not lib_q2 or lib_q2.get("convert") == "needed":
        raise CheckFailure(check_name, f"Course still marked convert='needed' after conversion: {lib_q2}")


def extract_readme_codex_steps(readme_path: Path) -> tuple[str, str]:
    """Extract the install command and new-executable expression from README.md's Codex update section."""
    text = readme_path.read_text(encoding="utf-8")
    sec_m = re.search(r"^### For Codex: updating Throughline\s*\n(.*?)(?=^#{2,3}\s|\Z)", text, re.MULTILINE | re.DOTALL)
    if not sec_m:
        raise CheckFailure("update-path", f"Could not find '### For Codex: updating Throughline' section in {readme_path}")
    section = sec_m.group(1)

    if os.name == "nt":
        fence_m = re.search(r"```powershell\s*\n(.*?)\n\s*```", section, re.DOTALL)
        expected_url = "https://raw.githubusercontent.com/keweijun/throughline/stable/install.ps1"
        exe_m = re.search(r"-\s*Windows:\s*`([^`]+)`", section)
    else:
        fence_m = re.search(r"```sh\s*\n(.*?)\n\s*```", section, re.DOTALL)
        expected_url = "https://raw.githubusercontent.com/keweijun/throughline/stable/install.sh"
        exe_m = re.search(r"-\s*macOS and Linux:\s*`([^`]+)`", section)

    if not fence_m:
        raise CheckFailure("update-path", f"Could not find platform install code block in README Codex section")
    cmd_lines = [line.strip() for line in fence_m.group(1).splitlines() if line.strip() and not line.strip().startswith("#")]
    install_cmd = "\n".join(cmd_lines)
    if expected_url not in install_cmd:
        raise CheckFailure("update-path", f"Extracted README Codex install command does not contain {expected_url!r}: {install_cmd!r}")
    if not exe_m:
        raise CheckFailure("update-path", f"Could not find installed executable path in README Codex section")
    return install_cmd, exe_m.group(1).strip()


def check_upgrade(server: LocalArtifactServer, base_env: dict[str, str], expected_new_version: str, scratch: Path) -> None:
    log(f"\n=== Check 5: upgrade from Python Throughline ({OLD_PYTHON_TAG}) ===")
    clean_before_upgrade(base_env)

    # 1. Install Python Throughline 0.76.1 from the v0.76.1 tag (independent of what `stable` holds).
    stable_env, old_found, old_shell_path, _ = install_python_throughline_v0761(base_env, scratch, "upgrade")

    pinned_lnk: Path | None = None
    unrelated_lnk: Path | None = None
    unrelated_bytes_before: bytes | None = None
    if os.name == "nt":
        start_lnk = Path(base_env["APPDATA"]) / "Microsoft" / "Windows" / "Start Menu" / "Programs" / "Throughline.lnk"
        if not start_lnk.is_file():
            raise CheckFailure("upgrade", f"0.76.1 Start Menu shortcut missing: {start_lnk}")
        old_lnk_info = read_windows_shortcut(start_lnk, base_env, "upgrade")
        log(f"0.76.1 Start Menu shortcut: target={old_lnk_info['target']!r} args={old_lnk_info['args']!r} icon={old_lnk_info['icon']!r}")
        if old_lnk_info["args"] != "-m throughline open":
            raise CheckFailure("upgrade", f"Unexpected 0.76.1 Start Menu shortcut args: {old_lnk_info!r}")
        taskbar_dir = Path(base_env["APPDATA"]) / "Microsoft" / "Internet Explorer" / "Quick Launch" / "User Pinned" / "TaskBar"
        taskbar_dir.mkdir(parents=True, exist_ok=True)
        pinned_lnk = taskbar_dir / "Throughline (pinned).lnk"
        shutil.copy2(start_lnk, pinned_lnk)
        unrelated_lnk = taskbar_dir / "Unrelated Python App.lnk"
        write_windows_shortcut(unrelated_lnk, old_lnk_info["target"], "-m http.server 8000", base_env, "upgrade")
        unrelated_bytes_before = unrelated_lnk.read_bytes()
        log(f"Copied 0.76.1 shortcut to {pinned_lnk} and created unrelated shortcut {unrelated_lnk} ({len(unrelated_bytes_before)} bytes)")

    # 2. Populate the learner's library with a Python-format (format 7) course and verify Python Throughline sees it.
    library = expected_library(base_env)
    course_dir = library / "quantum"
    load_python_fixture_course(course_dir)
    old_courses = run_cmd([old_found, "courses"], env=dict(stable_env, PATH=old_shell_path), timeout=30.0)
    if old_courses.returncode != 0 or "quantum" not in old_courses.stdout:
        raise CheckFailure("upgrade", f"Python Throughline did not list fixture course: rc={old_courses.returncode} out={old_courses.stdout!r} err={old_courses.stderr!r}")
    pre_convert_docs = read_old_documents(course_dir / "course.sqlite3")
    log(f"Seeded Python format-7 course at {course_dir} ({len(pre_convert_docs)} documents)")

    # 3. Run the new 1.0 installer and setup (against local HTTP server, clean PATH).
    log("Running new 1.0 installer over existing Python Throughline installation...")
    new_inst = run_installer(download_url=f"{server.base_url}/release", base_env=base_env)
    log(new_inst.stdout)
    if new_inst.stderr:
        log(f"[new installer stderr]\n{new_inst.stderr}")
    if new_inst.returncode != 0:
        raise CheckFailure("upgrade", f"New 1.0 installer failed over Python Throughline (rc={new_inst.returncode})")

    expected_new_exe = expected_default_exe(base_env)
    if not expected_new_exe.is_file():
        raise CheckFailure("upgrade", f"New 1.0 executable missing at {expected_new_exe}")

    # 3b. On Windows, verify a taskbar-pinned copy of the 0.76.1 shortcut was repaired and works,
    #     while an unrelated Python shortcut beside it was left untouched byte for byte.
    if os.name == "nt":
        assert pinned_lnk is not None and unrelated_lnk is not None and unrelated_bytes_before is not None
        try:
            pinned_after = read_windows_shortcut(pinned_lnk, base_env, "upgrade")
            target_exists = Path(pinned_after["target"]).is_file() if pinned_after["target"] else False
            log(
                f"After 1.x upgrade, taskbar pin {pinned_lnk.name}: "
                f"target={pinned_after['target']!r} (exists={target_exists}) "
                f"args={pinned_after['args']!r} icon={pinned_after['icon']!r}"
            )
            resolved_pinned = os.path.normcase(os.path.realpath(pinned_after["target"])) if pinned_after["target"] else ""
            resolved_exe = os.path.normcase(os.path.realpath(str(expected_new_exe)))
            if not target_exists or resolved_pinned != resolved_exe:
                raise CheckFailure(
                    "upgrade",
                    f"Pinned taskbar shortcut {pinned_lnk} still targets {pinned_after['target']!r} (exists={target_exists}), expected {str(expected_new_exe)!r}",
                )
            if pinned_after["args"].strip() != "open":
                raise CheckFailure("upgrade", f"Pinned taskbar shortcut arguments {pinned_after['args']!r} != 'open'")
            pinned_icon = Path(pinned_after["icon"].split(",", 1)[0])
            if not pinned_icon.is_file() or pinned_icon.stat().st_size == 0:
                raise CheckFailure("upgrade", f"Pinned taskbar shortcut icon missing or empty: {pinned_after['icon']!r}")

            unrelated_bytes_after = unrelated_lnk.read_bytes()
            if unrelated_bytes_after != unrelated_bytes_before:
                raise CheckFailure(
                    "upgrade",
                    f"Unrelated shortcut {unrelated_lnk} was modified ({len(unrelated_bytes_before)} -> {len(unrelated_bytes_after)} bytes)",
                )

            pinned_args = shlex.split(pinned_after["args"], posix=False)
            pinned_cmd = [pinned_after["target"], *pinned_args]
            log(f"Launching repaired pinned shortcut target: {pinned_cmd!r}")
            try:
                launched = run_cmd(pinned_cmd, env=base_env, timeout=45.0)
                if launched.returncode != 0:
                    dump_host_logs(library)
                    raise CheckFailure(
                        "upgrade",
                        f"Launching repaired pinned shortcut exited with {launched.returncode}: {launched.stdout}\n{launched.stderr}",
                    )
                host_json = library / ".throughline" / "host.json"
                if not host_json.is_file():
                    dump_host_logs(library)
                    raise CheckFailure("upgrade", f"Launching repaired pinned shortcut did not create {host_json}")
                rec = json.loads(host_json.read_text(encoding="utf-8"))
                health = wait_for_health(int(rec["port"]), timeout=15.0)
                if health.get("pid") != rec.get("pid"):
                    raise CheckFailure("upgrade", f"Pinned shortcut host /api/health pid {health} != host.json {rec}")
                log(f"Repaired pinned taskbar shortcut OK: started host PID {rec['pid']} on port {rec['port']}; unrelated shortcut untouched")
            finally:
                run_cmd([str(expected_new_exe), "stop"], env=base_env, timeout=30.0)
                host_json = library / ".throughline" / "host.json"
                if host_json.is_file():
                    try:
                        p = int(json.loads(host_json.read_text(encoding="utf-8"))["port"])
                        wait_for_host_stopped(p, library, timeout=15.0)
                    except Exception:
                        pass
        finally:
            pinned_lnk.unlink(missing_ok=True)
            unrelated_lnk.unlink(missing_ok=True)

    # 4. Check old Python install removal, PATH ordering, and fresh-shell resolution.
    failures: list[str] = []
    if os.name == "nt":
        old_uv_exe = Path(base_env["USERPROFILE"]) / ".local" / "bin" / "throughline.exe"
        if old_uv_exe.exists():
            failures.append(f"Old Python uv executable was not removed: {old_uv_exe}")
        user_path = get_windows_user_path()
        parts = [os.path.normcase(p.strip().rstrip("\\")) for p in user_path.split(";") if p.strip()]
        norm_bin = os.path.normcase(str(expected_new_exe.parent).rstrip("\\"))
        if not parts or parts[0] != norm_bin:
            failures.append(f"Install dir {expected_new_exe.parent} is not first in Windows User PATH: {user_path!r}")
    elif expected_new_exe.is_symlink():
        failures.append(f"Expected real binary at {expected_new_exe}, still found symlink -> {os.readlink(expected_new_exe)}")

    new_found, new_shell_path = fresh_shell_which_throughline(stable_env)
    log(f"After 1.0 install, fresh shell resolves `throughline` -> {new_found!r}")
    log(f"Fresh shell PATH: {new_shell_path}")
    if not new_found:
        failures.append(f"Fresh shell could not find `throughline` after 1.0 install (PATH={new_shell_path!r})")
    else:
        found_ver_res = run_cmd([new_found, "--version"], env=dict(stable_env, PATH=new_shell_path), timeout=30.0)
        found_ver = found_ver_res.stdout.strip()
        log(f"Fresh shell `throughline --version` -> {found_ver!r} (from {new_found})")
        resolved_found = os.path.normcase(os.path.realpath(new_found))
        resolved_expected = os.path.normcase(os.path.realpath(str(expected_new_exe)))
        if resolved_found != resolved_expected or found_ver != expected_new_version:
            failures.append(
                f"Old Python Throughline shadows the new binary in a fresh shell: "
                f"shell resolved {new_found!r} (version {found_ver!r}), expected {str(expected_new_exe)!r} (version {expected_new_version!r}). "
                f"Fresh PATH={new_shell_path!r}"
            )

    # 5. Check that the new 1.0 executable finds the library, lists `quantum` without converting it,
    #    and converts it on first open keeping the exact format-7 backup and serving its records.
    courses_res = run_cmd([str(expected_new_exe), "courses"], env=base_env, timeout=30.0)
    if courses_res.returncode != 0:
        raise CheckFailure("upgrade", f"`throughline courses` failed (rc={courses_res.returncode}): {courses_res.stdout} {courses_res.stderr}")
    courses_data = json.loads(courses_res.stdout)
    if not courses_data.get("ok"):
        raise CheckFailure("upgrade", f"`throughline courses` returned error: {courses_data}")
    listed = courses_data["result"]["courses"]
    q_entry = next((c for c in listed if c.get("name") == "quantum"), None)
    if q_entry is None:
        raise CheckFailure("upgrade", f"Course `quantum` not found in `throughline courses`: {listed}")
    if q_entry.get("title") != "Introductory Quantum Mechanics":
        raise CheckFailure("upgrade", f"Unexpected course title in listing: {q_entry}")
    if q_entry.get("convert") != "needed":
        raise CheckFailure("upgrade", f"Expected format-7 course to report convert='needed' before open, got: {q_entry}")

    backup_path = course_dir / "backups" / "course-format-7.sqlite3"
    if backup_path.exists():
        raise CheckFailure("upgrade", f"Listing converted the course prematurely (backup already exists: {backup_path})")

    port = free_port()
    try:
        open_res = run_cmd([str(expected_new_exe), "open", "--no-browser", "--port", str(port)], env=base_env, timeout=45.0)
        if open_res.returncode != 0:
            dump_host_logs(library)
            raise CheckFailure("upgrade", f"`throughline open` failed after upgrade: {open_res.stdout}\n{open_res.stderr}")
        wait_for_health(port)
        key = (library / ".throughline" / "host.key").read_text(encoding="ascii").strip()
        auth = {"X-Throughline-Key": key}

        # Verify GET /api/library sees `quantum` before conversion.
        st_lib, _, body_lib = http_request(f"http://127.0.0.1:{port}/api/library", headers=auth)
        if st_lib != 200:
            raise CheckFailure("upgrade", f"GET /api/library returned {st_lib}: {body_lib!r}")
        lib_q = next((c for c in json.loads(body_lib).get("courses", []) if c.get("name") == "quantum"), None)
        if not lib_q or lib_q.get("convert") != "needed":
            raise CheckFailure("upgrade", f"GET /api/library before open did not list quantum with convert='needed': {lib_q}")

        # Open `quantum` -> triggers conversion on first open.
        st_open, _, body_open = http_request(
            f"http://127.0.0.1:{port}/api/library/open",
            method="POST",
            headers={**auth, "Content-Type": "application/json"},
            body=json.dumps({"name": "quantum"}).encode("utf-8"),
            timeout=60.0,
        )
        if st_open != 200:
            dump_host_logs(library)
            raise CheckFailure("upgrade", f"POST /api/library/open returned {st_open}: {body_open!r}")
        course_key = json.loads(body_open).get("key")
        if not course_key:
            raise CheckFailure("upgrade", f"POST /api/library/open returned no course key: {body_open!r}")

        verify_converted_course(port, auth, library, course_dir, course_key, pre_convert_docs, "upgrade")
        log("Library discovery, format-7 conversion, backup preservation, and record serving verified OK")
    finally:
        run_cmd([str(expected_new_exe), "stop"], env=base_env, timeout=15.0)
        try:
            wait_for_host_stopped(port, library, timeout=15.0)
        except RuntimeError:
            pass

    if failures:
        raise CheckFailure("upgrade", "; ".join(failures))

    log("PASS [upgrade]: old Python install removed, shell resolves new 1.0 binary, format-7 course converted with backup")


def check_python_update_path(
    server: LocalArtifactServer,
    base_env: dict[str, str],
    release_route: str,
    announced_version: str,
    expected_new_version: str,
    scratch: Path,
) -> None:
    """Walk the existing-learner update path: running 0.x Python host detects 1.0 on stable, README Codex steps run, 1.0 answers on same port."""
    log("\n=== Check 6: existing-learner update path (Python 0.x -> 1.0 via README Codex steps) ===")
    clean_before_upgrade(base_env)

    # 1. Stage a local `stable` mirror announcing `announced_version` and serving this branch's root installers.
    mock_stable = scratch / "mock-stable"
    (mock_stable / "app").mkdir(parents=True, exist_ok=True)
    shutil.copy2(REPO / "install.sh", mock_stable / "install.sh")
    shutil.copy2(REPO / "install.ps1", mock_stable / "install.ps1")
    (mock_stable / "pyproject.toml").write_text(
        f'[project]\nname = "throughline"\nversion = "{announced_version}"\n',
        encoding="utf-8",
    )
    (mock_stable / "app" / "package.json").write_text(
        json.dumps({"name": "throughline", "version": announced_version}) + "\n",
        encoding="utf-8",
    )
    server.routes["stable"] = mock_stable

    # 2. Extract the exact Codex update steps from README.md (no retyping).
    readme_install_cmd, readme_exe_expr = extract_readme_codex_steps(REPO / "README.md")
    local_install_cmd = readme_install_cmd.replace(
        "https://raw.githubusercontent.com/keweijun/throughline/stable/",
        f"{server.base_url}/stable/",
    )
    log(f"README Codex install command: {readme_install_cmd}")
    log(f"README Codex executable expr: {readme_exe_expr}")

    # 3. Install Python Throughline 0.76.1 from the v0.76.1 tag and seed a format-7 course.
    stable_env, old_found, old_shell_path, old_ver = install_python_throughline_v0761(base_env, scratch, "update-path")
    library = expected_library(base_env)
    course_dir = library / "quantum"
    load_python_fixture_course(course_dir)

    port = free_port()
    expected_new_exe = expected_default_exe(base_env)
    old_host_env = dict(stable_env, PATH=old_shell_path)
    old_host_env["THROUGHLINE_UPDATE_URL"] = f"{server.base_url}/stable/pyproject.toml"

    try:
        # 4. Start the running Python 0.x host on `port` with `quantum` open, and verify it reports an update available.
        open_old = run_cmd([old_found, "open", "quantum", "--no-browser", "--port", str(port)], env=old_host_env, timeout=60.0)
        if open_old.returncode != 0:
            dump_host_logs(library)
            raise CheckFailure("update-path", f"Starting Python 0.x host failed (rc={open_old.returncode}): {open_old.stdout}\n{open_old.stderr}")

        health_old = wait_for_health(port, timeout=30.0)
        old_pid = health_old.get("pid")
        key = (library / ".throughline" / "host.key").read_text(encoding="ascii").strip()
        auth = {"X-Throughline-Key": key}

        st_about_old, _, body_about_old = http_request(f"http://127.0.0.1:{port}/api/about", headers=auth)
        if st_about_old != 200 or json.loads(body_about_old).get("version") != old_ver:
            raise CheckFailure("update-path", f"Running Python host /api/about returned {st_about_old} {body_about_old!r}, expected {old_ver!r}")

        st_upd_old, _, body_upd_old = http_request(f"http://127.0.0.1:{port}/api/update?fresh=1", headers=auth)
        if st_upd_old != 200:
            dump_host_logs(library)
            raise CheckFailure("update-path", f"Python host GET /api/update?fresh=1 failed ({st_upd_old}): {body_upd_old!r}")
        upd_old = json.loads(body_upd_old)
        if upd_old != {"version": old_ver, "latest": announced_version, "available": True}:
            raise CheckFailure("update-path", f"Python host did not report update available: {upd_old!r}")
        log(f"Running Python host {old_ver} (PID {old_pid}) on port {port} reports update available -> {announced_version}")

        # 5. Run the README's Codex steps as written (with the pre-update shell PATH Codex inherits).
        codex_env = dict(stable_env, PATH=old_shell_path)
        codex_env["THROUGHLINE_DOWNLOAD_URL"] = f"{server.base_url}/{release_route}"
        codex_env["THROUGHLINE_UPDATE_URL"] = f"{server.base_url}/stable/app/package.json"

        log("Running README Codex Step 1 (install script with --no-open / -NoOpen)...")
        if os.name == "nt":
            step1 = run_cmd(["powershell", "-NoProfile", "-Command", local_install_cmd], env=codex_env, timeout=180.0)
        else:
            step1 = run_cmd(["sh", "-c", local_install_cmd], env=codex_env, timeout=180.0)
        log(step1.stdout)
        if step1.stderr:
            log(f"[Codex step 1 stderr]\n{step1.stderr}")
        if step1.returncode != 0:
            dump_host_logs(library)
            raise CheckFailure("update-path", f"README Codex install step failed (rc={step1.returncode})")

        # Snapshot the format-7 DB after the Python host has stopped (it may have written background
        # preparation records while open) so we compare the backup against the exact pre-conversion DB.
        pre_convert_docs = read_old_documents(course_dir / "course.sqlite3")

        # Step 2 + Step 3: reopen the waiting course on the SAME port using the README's executable path.
        log(f"Running README Codex Step 2+3 (reopen `quantum` on port {port} via {readme_exe_expr})...")
        try:
            if os.name == "nt":
                reopen_cmd = f"& {readme_exe_expr} open quantum --no-browser --port {port}"
                step3 = run_cmd(["powershell", "-NoProfile", "-Command", reopen_cmd], env=codex_env, timeout=90.0)
                ver_cmd = f"& {readme_exe_expr} --version"
                step4 = run_cmd(["powershell", "-NoProfile", "-Command", ver_cmd], env=codex_env, timeout=30.0)
            else:
                reopen_cmd = f"{readme_exe_expr} open quantum --no-browser --port {port}"
                step3 = run_cmd(["sh", "-c", reopen_cmd], env=codex_env, timeout=90.0)
                ver_cmd = f"{readme_exe_expr} --version"
                step4 = run_cmd(["sh", "-c", ver_cmd], env=codex_env, timeout=30.0)
        except subprocess.TimeoutExpired as exc:
            dump_host_logs(library)
            raise CheckFailure(
                "update-path",
                f"README Codex reopen step timed out after {exc.timeout}s: out={exc.output!r} err={exc.stderr!r}",
            ) from exc
        log(step3.stdout)
        if step3.stderr:
            log(f"[Codex step 3 stderr]\n{step3.stderr}")
        if step3.returncode != 0:
            dump_host_logs(library)
            raise CheckFailure("update-path", f"README Codex reopen step failed (rc={step3.returncode})")
        if step4.returncode != 0 or step4.stdout.strip() != expected_new_version:
            raise CheckFailure(
                "update-path",
                f"README Codex version check returned rc={step4.returncode} out={step4.stdout!r}, expected {expected_new_version!r}",
            )

        # 6. Verify the new 1.0 host answers on the SAME port, reports the new version, and converted `quantum`.
        health_new = wait_for_health(port, timeout=30.0)
        new_pid = health_new.get("pid")
        if new_pid == old_pid:
            raise CheckFailure("update-path", f"Port {port} is still answered by old Python PID {old_pid}")

        st_about_new, _, body_about_new = http_request(f"http://127.0.0.1:{port}/api/about", headers=auth)
        if st_about_new != 200 or json.loads(body_about_new).get("version") != expected_new_version:
            dump_host_logs(library)
            raise CheckFailure("update-path", f"New host /api/about returned {st_about_new} {body_about_new!r}, expected {expected_new_version!r}")

        st_upd_new, _, body_upd_new = http_request(f"http://127.0.0.1:{port}/api/update?fresh=1", headers=auth)
        if st_upd_new != 200:
            raise CheckFailure("update-path", f"New host GET /api/update?fresh=1 failed ({st_upd_new}): {body_upd_new!r}")
        upd_new = json.loads(body_upd_new)
        if upd_new.get("latest") != announced_version or upd_new.get("available") is not False:
            raise CheckFailure("update-path", f"New host GET /api/update?fresh=1 unexpected: {upd_new!r}")

        st_lib, _, body_lib = http_request(f"http://127.0.0.1:{port}/api/library", headers=auth)
        if st_lib != 200:
            raise CheckFailure("update-path", f"New host GET /api/library failed ({st_lib}): {body_lib!r}")
        lib_q = next((c for c in json.loads(body_lib).get("courses", []) if c.get("name") == "quantum"), None)
        if not lib_q:
            raise CheckFailure("update-path", f"Course `quantum` missing from new host library: {body_lib!r}")
        course_key = lib_q.get("key") or "quantum"
        verify_converted_course(port, auth, library, course_dir, course_key, pre_convert_docs, "update-path")

        new_found, new_shell_path = fresh_shell_which_throughline(stable_env)
        if not new_found or os.path.normcase(os.path.realpath(new_found)) != os.path.normcase(os.path.realpath(str(expected_new_exe))):
            raise CheckFailure(
                "update-path",
                f"Fresh shell after update-path resolved {new_found!r}, expected {str(expected_new_exe)!r} (PATH={new_shell_path!r})",
            )

        log(
            f"PASS [update-path]: {old_ver} (PID {old_pid}) detected {announced_version}, "
            f"README Codex steps upgraded to {expected_new_version} (PID {new_pid}) on same port {port} with `quantum` converted"
        )
    finally:
        if expected_new_exe.is_file():
            run_cmd([str(expected_new_exe), "stop"], env=base_env, timeout=15.0)
        elif Path(old_found).is_file():
            run_cmd([old_found, "stop"], env=old_host_env, timeout=15.0)
        try:
            wait_for_host_stopped(port, library, timeout=15.0)
        except RuntimeError:
            pass


def extract_v0761_skill_update_steps() -> tuple[str, str, str, str]:
    """Read v0.76.1's throughline/skill/SKILL.md from git and extract its four update commands verbatim."""
    skill_text = read_git_file_at_tag(OLD_PYTHON_TAG, "throughline/skill/SKILL.md", "skill-update-path")

    update_line = next(
        (line.strip() for line in skill_text.splitlines() if line.strip().startswith("To update Throughline when the learner asks:")),
        None,
    )
    if not update_line:
        raise CheckFailure("skill-update-path", "Could not find update instruction line in v0.76.1 SKILL.md")

    cmds = re.findall(r"`([^`]+)`", update_line)
    stop_cmd = next((c for c in cmds if c == "throughline stop"), None)
    uninstall_old_cmd = next((c for c in cmds if c.startswith("uv tool uninstall ")), None)
    install_cmd = next((c for c in cmds if c.startswith("uv tool install ")), None)
    setup_cmd = next((c for c in cmds if c == "throughline setup"), None)
    if not all((stop_cmd, uninstall_old_cmd, install_cmd, setup_cmd)):
        raise CheckFailure("skill-update-path", f"Unexpected commands in v0.76.1 SKILL.md update line: {cmds!r}")
    assert stop_cmd and uninstall_old_cmd and install_cmd and setup_cmd
    if "https://github.com/keweijun/throughline@stable" not in install_cmd:
        raise CheckFailure("skill-update-path", f"Unexpected stable URL in v0.76.1 SKILL.md install command: {install_cmd!r}")
    return stop_cmd, uninstall_old_cmd, install_cmd, setup_cmd


def build_local_stable_git_repo(dest: Path, announced_version: str) -> Path:
    """Create a local git repository on branch `stable` with this branch's Python package at `announced_version`."""
    dest.mkdir(parents=True, exist_ok=True)
    pyproject_text = (REPO / "pyproject.toml").read_text(encoding="utf-8")
    patched, count = re.subn(
        r'^version\s*=\s*"[^"]+"',
        f'version = "{announced_version}"',
        pyproject_text,
        count=1,
        flags=re.MULTILINE,
    )
    if count != 1:
        raise CheckFailure("skill-update-path", "Could not patch version in pyproject.toml for local stable repo")
    (dest / "pyproject.toml").write_text(patched, encoding="utf-8")
    for fname in ("LICENSE", "THIRD_PARTY_LICENSES.md", "README.md"):
        shutil.copy2(REPO / fname, dest / fname)
    shutil.copytree(REPO / "licenses", dest / "licenses")
    shutil.copytree(REPO / "throughline", dest / "throughline", ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))

    git_env = dict(os.environ)
    for git_args in (
        ["git", "-c", "core.autocrlf=false", "init", "-b", "stable"],
        ["git", "config", "user.name", "Throughline Walkthrough"],
        ["git", "config", "user.email", "walkthrough@example.com"],
        ["git", "-c", "core.autocrlf=false", "add", "."],
        ["git", "-c", "core.autocrlf=false", "commit", "-m", f"Local stable {announced_version}"],
    ):
        res = run_cmd(git_args, env=git_env, cwd=dest, timeout=60.0)
        if res.returncode != 0:
            raise CheckFailure("skill-update-path", f"{' '.join(git_args)} failed: {res.stdout}\n{res.stderr}")
    return dest


def find_all_commands_on_path(names: tuple[str, ...], path_str: str) -> list[Path]:
    """Return every executable matching any of `names` across every directory in `path_str`."""
    found: list[Path] = []
    seen: set[str] = set()
    for raw_dir in path_str.split(os.pathsep):
        raw_dir = raw_dir.strip()
        if not raw_dir:
            continue
        folder = Path(raw_dir)
        if not folder.is_dir():
            continue
        for name in names:
            cand = folder / name
            if not cand.is_file():
                continue
            if os.name != "nt" and not os.access(cand, os.X_OK):
                continue
            key = os.path.normcase(str(cand))
            if key not in seen:
                seen.add(key)
                found.append(cand)
    return found


def check_skill_update_path(
    server: LocalArtifactServer,
    base_env: dict[str, str],
    release_route: str,
    announced_version: str,
    expected_new_version: str,
    scratch: Path,
) -> None:
    """Walk a 0.76.1 learner asking Codex in chat to update (running v0.76.1 SKILL.md steps as written)."""
    log("\n=== Check 7: 0.76.1 SKILL.md update path (Python 0.76.1 -> Python 1.0 redirect -> single-file 1.0) ===")
    clean_before_upgrade(base_env)

    # 1. Extract v0.76.1's own SKILL.md update commands verbatim.
    stop_cmd, uninstall_old_cmd, install_cmd, setup_cmd = extract_v0761_skill_update_steps()
    log(f"v0.76.1 SKILL.md steps: {stop_cmd!r} -> {uninstall_old_cmd!r} -> {install_cmd!r} -> {setup_cmd!r}")

    # 2. Stage a local `stable` HTTP mirror (root installers + version files) and local git repo (`stable` branch at 1.0.0).
    mock_stable = scratch / "mock-stable-skill"
    (mock_stable / "app").mkdir(parents=True, exist_ok=True)
    shutil.copy2(REPO / "install.sh", mock_stable / "install.sh")
    shutil.copy2(REPO / "install.ps1", mock_stable / "install.ps1")
    (mock_stable / "pyproject.toml").write_text(
        f'[project]\nname = "throughline"\nversion = "{announced_version}"\n',
        encoding="utf-8",
    )
    (mock_stable / "app" / "package.json").write_text(
        json.dumps({"name": "throughline", "version": announced_version}) + "\n",
        encoding="utf-8",
    )
    server.routes["stable-skill"] = mock_stable

    mock_repo = build_local_stable_git_repo(scratch / "mock-stable-repo", announced_version)
    local_install_cmd = install_cmd.replace(
        "https://github.com/keweijun/throughline@stable",
        f"{mock_repo.as_uri()}@stable",
    )

    # 3. Install Python Throughline 0.76.1 from the v0.76.1 tag, seed `quantum`, and start it running.
    stable_env, old_found, old_shell_path, old_ver = install_python_throughline_v0761(base_env, scratch, "skill-update-path")
    library = expected_library(base_env)
    course_dir = library / "quantum"
    load_python_fixture_course(course_dir)

    port = free_port()
    expected_new_exe = expected_default_exe(base_env)
    old_host_env = dict(stable_env, PATH=old_shell_path)
    old_host_env["THROUGHLINE_UPDATE_URL"] = f"{server.base_url}/stable-skill/pyproject.toml"

    def run_shell(cmd_str: str, env: dict[str, str], timeout: float = 180.0) -> subprocess.CompletedProcess[str]:
        if os.name == "nt":
            return run_cmd(["powershell", "-NoProfile", "-Command", cmd_str], env=env, timeout=timeout)
        return run_cmd(["sh", "-c", cmd_str], env=env, timeout=timeout)

    try:
        open_old = run_cmd([old_found, "open", "quantum", "--no-browser", "--port", str(port)], env=old_host_env, timeout=60.0)
        if open_old.returncode != 0:
            dump_host_logs(library)
            raise CheckFailure("skill-update-path", f"Starting Python 0.76.1 host failed (rc={open_old.returncode}): {open_old.stdout}\n{open_old.stderr}")
        health_old = wait_for_health(port, timeout=30.0)
        key = (library / ".throughline" / "host.key").read_text(encoding="ascii").strip()
        auth = {"X-Throughline-Key": key}
        st_about_old, _, body_about_old = http_request(f"http://127.0.0.1:{port}/api/about", headers=auth)
        if st_about_old != 200 or json.loads(body_about_old).get("version") != old_ver:
            raise CheckFailure("skill-update-path", f"Running Python host /api/about returned {st_about_old} {body_about_old!r}, expected {old_ver!r}")
        log(f"Running Python host {old_ver} (PID {health_old.get('pid')}) on port {port}")

        # 4. Run v0.76.1's four skill steps in order, in the pre-update shell environment.
        codex_env = dict(stable_env, PATH=old_shell_path)
        codex_env["THROUGHLINE_DOWNLOAD_URL"] = f"{server.base_url}/{release_route}"
        codex_env["THROUGHLINE_INSTALL_SCRIPT_URL"] = (
            f"{server.base_url}/stable-skill/install.{'ps1' if os.name == 'nt' else 'sh'}"
        )
        codex_env["THROUGHLINE_UPDATE_URL"] = f"{server.base_url}/stable-skill/app/package.json"

        log(f"Step 1: {stop_cmd}")
        s1 = run_shell(stop_cmd, codex_env, timeout=60.0)
        if s1.returncode != 0:
            dump_host_logs(library)
            raise CheckFailure("skill-update-path", f"Step 1 `{stop_cmd}` failed (rc={s1.returncode}): {s1.stdout}\n{s1.stderr}")
        wait_for_host_stopped(port, library, timeout=20.0)
        pre_convert_docs = read_old_documents(course_dir / "course.sqlite3")

        log(f"Step 2: {uninstall_old_cmd} (not installed is fine)")
        s2 = run_shell(uninstall_old_cmd, codex_env, timeout=60.0)
        log(f"Step 2 rc={s2.returncode}")

        log(f"Step 3: {local_install_cmd}")
        s3 = run_shell(local_install_cmd, codex_env, timeout=240.0)
        log(s3.stdout)
        if s3.stderr:
            log(f"[step 3 stderr]\n{s3.stderr}")
        if s3.returncode != 0:
            raise CheckFailure("skill-update-path", f"Step 3 `{local_install_cmd}` failed (rc={s3.returncode})")

        log(f"Step 4: {setup_cmd}")
        s4 = run_shell(setup_cmd, codex_env, timeout=240.0)
        log(s4.stdout)
        if s4.stderr:
            log(f"[step 4 stderr]\n{s4.stderr}")
        if s4.returncode != 0:
            dump_host_logs(library)
            raise CheckFailure("skill-update-path", f"Step 4 `{setup_cmd}` failed (rc={s4.returncode})")
        if "single program" not in (s4.stdout + "\n" + s4.stderr):
            raise CheckFailure("skill-update-path", f"Step 4 did not run the Python redirect shim:\n{s4.stdout}\n{s4.stderr}")

        # 5. Verify a fresh shell resolves `throughline` to the single-file 1.0 executable,
        #    no Python `throughline` command remains anywhere on PATH, and the 1.0 skill is installed.
        new_found, new_shell_path = fresh_shell_which_throughline(stable_env)
        log(f"After skill update, fresh shell resolves `throughline` -> {new_found!r}")
        if not new_found:
            raise CheckFailure("skill-update-path", f"Fresh shell could not find `throughline` (PATH={new_shell_path!r})")
        resolved_found = os.path.normcase(os.path.realpath(new_found))
        resolved_expected = os.path.normcase(os.path.realpath(str(expected_new_exe)))
        if resolved_found != resolved_expected:
            raise CheckFailure(
                "skill-update-path",
                f"Fresh shell resolved {new_found!r}, expected single-file executable {str(expected_new_exe)!r} (PATH={new_shell_path!r})",
            )

        ver_res = run_cmd([new_found, "--version"], env=dict(stable_env, PATH=new_shell_path), timeout=30.0)
        if ver_res.returncode != 0 or ver_res.stdout.strip() != expected_new_version:
            raise CheckFailure(
                "skill-update-path",
                f"`{new_found} --version` returned rc={ver_res.returncode} out={ver_res.stdout!r}, expected {expected_new_version!r}",
            )

        cmd_names = ("throughline.exe", "throughline.cmd", "throughline.bat") if os.name == "nt" else ("throughline", "guided-learning")
        all_paths = os.pathsep.join([new_shell_path, old_shell_path])
        all_throughlines = find_all_commands_on_path(cmd_names, all_paths)
        stray = [
            p for p in all_throughlines
            if os.path.normcase(os.path.realpath(str(p))) != resolved_expected
        ]
        if stray:
            raise CheckFailure("skill-update-path", f"Stray Python `throughline` command(s) still left on PATH: {[str(p) for p in stray]}")
        if os.name == "nt":
            for old_name in ("throughline.exe", "guided-learning.exe"):
                old_uv_cmd = Path(base_env["USERPROFILE"]) / ".local" / "bin" / old_name
                if old_uv_cmd.exists():
                    raise CheckFailure("skill-update-path", f"Old Python uv executable still exists: {old_uv_cmd}")
        elif expected_new_exe.is_symlink():
            raise CheckFailure("skill-update-path", f"Expected native binary at {expected_new_exe}, still found symlink -> {os.readlink(expected_new_exe)}")

        uv_bin = shutil.which("uv", path=all_paths)
        if uv_bin:
            uv_list = run_cmd([uv_bin, "tool", "list"], env=dict(stable_env, PATH=all_paths), timeout=30.0)
            if uv_list.returncode == 0 and re.search(r"(?m)^throughline\b", uv_list.stdout):
                raise CheckFailure("skill-update-path", f"`uv tool list` still lists Python throughline:\n{uv_list.stdout}")

        installed_skill = expected_skills_dir(base_env) / "throughline" / "SKILL.md"
        skill_text = installed_skill.read_text(encoding="utf-8") if installed_skill.is_file() else ""
        if "uv tool install" in skill_text or "install.sh" not in skill_text:
            raise CheckFailure("skill-update-path", f"Installed SKILL.md was not updated to 1.0 instructions: {installed_skill}")

        # 6. Stop any host started by `throughline setup`, then open `quantum` on `port` and verify conversion + backup.
        run_cmd([new_found, "stop"], env=dict(stable_env, PATH=new_shell_path), timeout=30.0)
        host_json = library / ".throughline" / "host.json"
        if host_json.is_file():
            try:
                started_port = int(json.loads(host_json.read_text(encoding="utf-8"))["port"])
                wait_for_host_stopped(started_port, library, timeout=15.0)
            except Exception:
                pass

        open_new = run_cmd(
            [new_found, "open", "quantum", "--no-browser", "--port", str(port)],
            env=dict(stable_env, PATH=new_shell_path),
            timeout=90.0,
        )
        if open_new.returncode != 0:
            dump_host_logs(library)
            raise CheckFailure("skill-update-path", f"`throughline open quantum` after skill update failed (rc={open_new.returncode}): {open_new.stdout}\n{open_new.stderr}")

        wait_for_health(port, timeout=30.0)
        key_new = (library / ".throughline" / "host.key").read_text(encoding="ascii").strip()
        auth_new = {"X-Throughline-Key": key_new}

        st_about_new, _, body_about_new = http_request(f"http://127.0.0.1:{port}/api/about", headers=auth_new)
        if st_about_new != 200 or json.loads(body_about_new).get("version") != expected_new_version:
            dump_host_logs(library)
            raise CheckFailure("skill-update-path", f"New host /api/about returned {st_about_new} {body_about_new!r}, expected {expected_new_version!r}")

        st_lib, _, body_lib = http_request(f"http://127.0.0.1:{port}/api/library", headers=auth_new)
        if st_lib != 200:
            raise CheckFailure("skill-update-path", f"New host GET /api/library failed ({st_lib}): {body_lib!r}")
        lib_q = next((c for c in json.loads(body_lib).get("courses", []) if c.get("name") == "quantum"), None)
        if not lib_q:
            raise CheckFailure("skill-update-path", f"Course `quantum` missing from new host library: {body_lib!r}")
        course_key = lib_q.get("key") or "quantum"
        verify_converted_course(port, auth_new, library, course_dir, course_key, pre_convert_docs, "skill-update-path")

        log(
            f"PASS [skill-update-path]: 0.76.1 SKILL.md steps redirected via Python shim to single-file "
            f"{expected_new_version} ({expected_new_exe}), no Python command left on PATH, `quantum` converted with backup"
        )
    finally:
        if expected_new_exe.is_file():
            run_cmd([str(expected_new_exe), "stop"], env=base_env, timeout=15.0)
        elif Path(old_found).is_file():
            run_cmd([old_found, "stop"], env=old_host_env, timeout=15.0)
        try:
            wait_for_host_stopped(port, library, timeout=15.0)
        except RuntimeError:
            pass


def main() -> int:
    parser = argparse.ArgumentParser(description="Walk through the Throughline 1.0 install, setup, command, self-update, and upgrade flow.")
    parser.add_argument("--binaries", type=Path, required=True, help="Directory holding throughline-<os>-<arch>[.exe] and SHA256SUMS")
    parser.add_argument("--update-from", type=Path, help="Directory holding release-versioned base binary for self-update and update-path")
    parser.add_argument("--update-to", type=Path, help="Directory holding higher-version binary + package.json for self-update")
    parser.add_argument(
        "--phase",
        choices=("core", "upgrade", "skill-update", "all"),
        default="core",
        help="Which checks to run: core (1-4), upgrade (5-6), skill-update (7), or all (1-7)",
    )
    parser.add_argument(
        "--allow-real-home",
        action="store_true",
        help="Install into the current user's real HOME / LOCALAPPDATA / APPDATA (for ephemeral CI runners only).",
    )
    args = parser.parse_args()

    target = host_target()
    asset = asset_name(target)
    binaries_dir = args.binaries.resolve()

    if not (binaries_dir / asset).is_file():
        log(f"FAIL [env]: Missing binary {binaries_dir / asset}")
        return 1
    if not (binaries_dir / "SHA256SUMS").is_file():
        log(f"FAIL [env]: Missing SHA256SUMS in {binaries_dir}")
        return 1

    routes: dict[str, Path] = {"release": binaries_dir}
    update_from_version = ""
    update_to_version = ""
    if args.update_from:
        update_from_dir = args.update_from.resolve()
        routes["update-from"] = update_from_dir
        update_from_version = json.loads((update_from_dir / "package.json").read_text(encoding="utf-8"))["version"]
    if args.update_to:
        update_to_dir = args.update_to.resolve()
        routes["update-to"] = update_to_dir
        update_to_version = json.loads((update_to_dir / "package.json").read_text(encoding="utf-8"))["version"]
    if args.phase in ("core", "all") and (not args.update_from or not args.update_to):
        log("FAIL [env]: --update-from and --update-to are required for phase 'core' or 'all'")
        return 1

    pkg_version = json.loads((REPO / "app" / "package.json").read_text(encoding="utf-8"))["version"]

    log(f"Throughline install walkthrough on {platform.system()} {platform.machine()} (target={target}, version={pkg_version}, phase={args.phase})")

    scratch = Path(tempfile.mkdtemp(prefix="throughline-walkthrough-"))
    server = LocalArtifactServer(
        routes=routes,
        tampered_asset=asset,
        tampered_sums=binaries_dir / "SHA256SUMS",
    )
    server.start()
    try:
        clean_path = make_clean_path(scratch)
        base_env = dict(os.environ)
        base_env["PATH"] = clean_path
        # Clear any ambient overrides so the defaults are tested cleanly.
        for var in ("THROUGHLINE_HOME", "GUIDED_LEARNING_HOME", "THROUGHLINE_INSTALL_DIR", "THROUGHLINE_SKILLS_DIR", "THROUGHLINE_UPDATE_URL", "THROUGHLINE_DOWNLOAD_URL", "THROUGHLINE_INSTALL_SCRIPT_URL", "XDG_BIN_HOME"):
            base_env.pop(var, None)

        if not args.allow_real_home:
            iso = scratch / "iso"
            iso.mkdir(parents=True, exist_ok=True)
            if os.name == "nt":
                base_env["USERPROFILE"] = str(iso / "home")
                base_env["LOCALAPPDATA"] = str(iso / "localappdata")
                base_env["APPDATA"] = str(iso / "appdata")
                for d in ("home", "localappdata", "appdata"):
                    (iso / d).mkdir(parents=True, exist_ok=True)
            else:
                base_env["HOME"] = str(iso / "home")
                base_env["XDG_CONFIG_HOME"] = str(iso / "config")
                base_env["XDG_DATA_HOME"] = str(iso / "data")
                base_env["THROUGHLINE_APPLICATIONS"] = str(iso / "Applications")
                for d in ("home", "config", "data", "Applications"):
                    (iso / d).mkdir(parents=True, exist_ok=True)

        if args.phase in ("core", "all"):
            exe = check_install(server, base_env, pkg_version)
            library = check_setup(exe, base_env)
            check_command(exe, library, base_env, pkg_version, scratch)
            check_self_update(server, base_env, exe, pkg_version, update_from_version, update_to_version, scratch)

        if args.phase in ("upgrade", "skill-update", "all"):
            if update_from_version:
                update_route = "update-from"
                announced_version = update_from_version
                target_new_version = update_from_version
            else:
                update_route = "release"
                announced_version = "1.0.0" if is_dev_version(pkg_version) else pkg_version
                target_new_version = pkg_version

        if args.phase in ("upgrade", "all"):
            check_upgrade(server, base_env, pkg_version, scratch)
            check_python_update_path(server, base_env, update_route, announced_version, target_new_version, scratch)

        if args.phase in ("skill-update", "all"):
            check_skill_update_path(server, base_env, update_route, announced_version, target_new_version, scratch)

        log(f"\nALL CHECKS PASSED (phase={args.phase})")
        return 0
    except CheckFailure as exc:
        log(f"\nFAIL {exc}")
        return 1
    finally:
        server.stop()
        shutil.rmtree(scratch, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
