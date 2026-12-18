"""Redirect installed Python `throughline` / `guided-learning` commands to the 1.0 single-file installer."""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
import uuid
from pathlib import Path

NOTICE = 'Throughline is now a single program; running the installer to switch to it.'
POSIX_INSTALL_URL = 'https://raw.githubusercontent.com/keweijun/throughline/stable/install.sh'
WINDOWS_INSTALL_URL = 'https://raw.githubusercontent.com/keweijun/throughline/stable/install.ps1'

_POSIX_RUNNER = (
    'set -e\n'
    'url="$1"; shift\n'
    'tmp="$(mktemp "${TMPDIR:-/tmp}/throughline-install.XXXXXX")" || exit 1\n'
    'trap \'rm -f "$tmp"\' EXIT HUP INT TERM\n'
    'if command -v curl >/dev/null 2>&1; then\n'
    '  curl -fsSL "$url" -o "$tmp"\n'
    'elif command -v wget >/dev/null 2>&1; then\n'
    '  wget -qO "$tmp" "$url"\n'
    'else\n'
    '  echo "Throughline needs curl or wget to download the installer." >&2\n'
    '  exit 1\n'
    'fi\n'
    'sh "$tmp" "$@"\n'
)

_WINDOWS_RUNNER = (
    "try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }; "
    "$tmp = Join-Path ([System.IO.Path]::GetTempPath()) ('throughline-install-' + [System.Guid]::NewGuid().ToString('N') + '.ps1'); "
    "try { "
    "  $ProgressPreference = 'SilentlyContinue'; "
    "  Invoke-WebRequest -UseBasicParsing -ErrorAction Stop -Uri $env:THROUGHLINE_REDIRECT_URL -OutFile $tmp; "
    "  $params = @{}; "
    "  if ($env:THROUGHLINE_REDIRECT_NO_OPEN -eq '1') { $params['NoOpen'] = $true }; "
    "  if ($env:THROUGHLINE_REDIRECT_LANGUAGE) { $params['Language'] = $env:THROUGHLINE_REDIRECT_LANGUAGE }; "
    "  & $tmp @params; "
    "  if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) { exit $LASTEXITCODE } "
    "} finally { "
    "  if (Test-Path $tmp) { Remove-Item -Path $tmp -Force -ErrorAction SilentlyContinue } "
    "}"
)


def parse_setup_options(argv: list[str]) -> tuple[bool, str | None]:
    """Extract `--no-open` and `--language` when the command was `setup`."""
    if not argv or argv[0] != 'setup':
        return False, None
    no_open = False
    language: str | None = None
    i = 1
    while i < len(argv):
        arg = argv[i]
        if arg == '--no-open':
            no_open = True
        elif arg == '--language' and i + 1 < len(argv):
            i += 1
            if argv[i]:
                language = argv[i]
        elif arg.startswith('--language='):
            val = arg.split('=', 1)[1]
            if val:
                language = val
        i += 1
    return no_open, language


def forwarded_posix_args(argv: list[str]) -> list[str]:
    no_open, language = parse_setup_options(argv)
    out: list[str] = []
    if no_open:
        out.append('--no-open')
    if language is not None:
        out.extend(['--language', language])
    return out


def _norm(path: Path) -> str:
    return os.path.normcase(os.path.realpath(str(path)))


def _is_within(path: Path, root: Path) -> bool:
    try:
        return Path(_norm(path)).is_relative_to(Path(_norm(root)))
    except ValueError:
        return False


def _managed_tool_venv() -> Path | None:
    prefix = Path(sys.prefix)
    base = Path(sys.base_prefix)
    if _norm(prefix) == _norm(base):
        return None
    if (
        (prefix / 'uv-receipt.toml').is_file()
        or (prefix / 'pipx_metadata.json').is_file()
        or prefix.name.lower() in ('throughline', 'codex-guided-learning')
    ):
        return prefix
    return None


def _windows_target_install_dir() -> Path | None:
    override = os.environ.get('THROUGHLINE_INSTALL_DIR')
    if override:
        return Path(override)
    local_app_data = os.environ.get('LOCALAPPDATA')
    if local_app_data:
        return Path(local_app_data) / 'Programs' / 'Throughline'
    return None


def _windows_ancestor_exes(max_depth: int = 8) -> list[Path]:
    import ctypes
    from ctypes import wintypes

    th32cs_snapprocess = 0x00000002
    process_query_limited_information = 0x1000
    invalid_handle_value = ctypes.c_void_p(-1).value

    class PROCESSENTRY32W(ctypes.Structure):
        _fields_ = [
            ('dwSize', wintypes.DWORD),
            ('cntUsage', wintypes.DWORD),
            ('th32ProcessID', wintypes.DWORD),
            ('th32DefaultHeapID', ctypes.c_size_t),
            ('th32ModuleID', wintypes.DWORD),
            ('cntThreads', wintypes.DWORD),
            ('th32ParentProcessID', wintypes.DWORD),
            ('pcPriClassBase', wintypes.LONG),
            ('dwFlags', wintypes.DWORD),
            ('szExeFile', wintypes.WCHAR * 260),
        ]

    k32 = ctypes.WinDLL('kernel32', use_last_error=True)
    k32.CreateToolhelp32Snapshot.argtypes = [wintypes.DWORD, wintypes.DWORD]
    k32.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
    k32.Process32FirstW.argtypes = [wintypes.HANDLE, ctypes.POINTER(PROCESSENTRY32W)]
    k32.Process32FirstW.restype = wintypes.BOOL
    k32.Process32NextW.argtypes = [wintypes.HANDLE, ctypes.POINTER(PROCESSENTRY32W)]
    k32.Process32NextW.restype = wintypes.BOOL
    k32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    k32.OpenProcess.restype = wintypes.HANDLE
    k32.QueryFullProcessImageNameW.argtypes = [
        wintypes.HANDLE,
        wintypes.DWORD,
        wintypes.LPWSTR,
        ctypes.POINTER(wintypes.DWORD),
    ]
    k32.QueryFullProcessImageNameW.restype = wintypes.BOOL
    k32.CloseHandle.argtypes = [wintypes.HANDLE]
    k32.CloseHandle.restype = wintypes.BOOL

    parents: dict[int, int] = {}
    snap = k32.CreateToolhelp32Snapshot(th32cs_snapprocess, 0)
    if snap and snap != invalid_handle_value:
        try:
            entry = PROCESSENTRY32W()
            entry.dwSize = ctypes.sizeof(entry)
            if k32.Process32FirstW(snap, ctypes.byref(entry)):
                while True:
                    parents[entry.th32ProcessID] = entry.th32ParentProcessID
                    if not k32.Process32NextW(snap, ctypes.byref(entry)):
                        break
        finally:
            k32.CloseHandle(snap)

    exes: list[Path] = []
    seen: set[int] = set()
    pid = os.getpid()
    for _ in range(max_depth):
        if not pid or pid in seen:
            break
        seen.add(pid)
        handle = k32.OpenProcess(process_query_limited_information, False, pid)
        if handle:
            try:
                size = wintypes.DWORD(32768)
                buf = ctypes.create_unicode_buffer(size.value)
                if k32.QueryFullProcessImageNameW(handle, 0, buf, ctypes.byref(size)):
                    exes.append(Path(buf.value))
            finally:
                k32.CloseHandle(handle)
        pid = parents.get(pid, 0)
    return exes


def select_windows_exes_to_stage(
    candidates: list[Path],
    *,
    venv_root: Path | None,
    target_install_dir: Path | None,
) -> list[Path]:
    """Pick running `.exe` files belonging to this Python Throughline install that must be renamed out of the way."""
    selected: list[Path] = []
    seen: set[str] = set()
    for raw in candidates:
        if not raw.is_file():
            continue
        norm = _norm(raw)
        if norm in seen:
            continue
        seen.add(norm)
        path = Path(norm)
        if target_install_dir is not None and _is_within(path, target_install_dir):
            continue
        name = path.name.lower()
        if name in ('throughline.exe', 'guided-learning.exe'):
            selected.append(raw)
        elif venv_root is not None and _is_within(path, venv_root) and path.suffix.lower() == '.exe':
            selected.append(raw)
    return selected


def _same_drive_staging_dir(src: Path, venv_root: Path | None, token: str) -> Path:
    src_drive = os.path.splitdrive(str(src.resolve()))[0].lower()
    tmp_base = Path(tempfile.gettempdir())
    if os.path.splitdrive(str(tmp_base.resolve()))[0].lower() == src_drive:
        base = tmp_base
    elif venv_root is not None and _is_within(src, venv_root):
        base = venv_root.parent
    else:
        base = src.parent.parent
    stage = base / f'throughline-old-{os.getpid()}-{token}'
    stage.mkdir(parents=True, exist_ok=True)
    return stage


def _stage_windows_exes() -> tuple[list[tuple[Path, Path]], list[Path]]:
    """Rename running Python shim/venv `.exe`s out of `.local/bin` and the tool venv so `uv`/`pipx` uninstall succeeds."""
    venv_root = _managed_tool_venv()
    target_dir = _windows_target_install_dir()
    candidates: list[Path] = []
    try:
        candidates.extend(_windows_ancestor_exes())
    except Exception:
        pass
    if sys.executable:
        candidates.append(Path(sys.executable))
    if sys.argv and sys.argv[0]:
        argv0 = Path(sys.argv[0])
        candidates.append(argv0)
        if argv0.suffix.lower() != '.exe':
            candidates.append(argv0.with_suffix(argv0.suffix + '.exe'))

    to_stage = select_windows_exes_to_stage(candidates, venv_root=venv_root, target_install_dir=target_dir)
    moved: list[tuple[Path, Path]] = []
    dirs: list[Path] = []
    seen_dirs: set[str] = set()
    token = uuid.uuid4().hex[:8]
    for index, src in enumerate(to_stage):
        try:
            stage_dir = _same_drive_staging_dir(src, venv_root, token)
            dst = stage_dir / f'{index}-{src.name}'
            os.replace(src, dst)
            moved.append((src, dst))
            dir_key = _norm(stage_dir)
            if dir_key not in seen_dirs:
                seen_dirs.add(dir_key)
                dirs.append(stage_dir)
        except OSError:
            pass
    return moved, dirs


def _restore_windows_exes(moved: list[tuple[Path, Path]], dirs: list[Path]) -> None:
    for src, dst in reversed(moved):
        if dst.exists() and not src.exists():
            try:
                src.parent.mkdir(parents=True, exist_ok=True)
                os.replace(dst, src)
            except OSError:
                pass
    for folder in dirs:
        try:
            folder.rmdir()
        except OSError:
            pass


def _schedule_windows_cleanup(dirs: list[Path]) -> None:
    existing = [d for d in dirs if d.exists()]
    if not existing:
        return
    comspec = os.environ.get('COMSPEC') or str(
        Path(os.environ.get('SystemRoot', r'C:\Windows')) / 'System32' / 'cmd.exe'
    )
    flags = (
        getattr(subprocess, 'DETACHED_PROCESS', 0x00000008)
        | getattr(subprocess, 'CREATE_NEW_PROCESS_GROUP', 0x00000200)
        | getattr(subprocess, 'CREATE_NO_WINDOW', 0x08000000)
    )
    for folder in existing:
        env = dict(os.environ, TL_CLEANUP_DIR=str(folder))
        cmd_line = (
            f'"{comspec}" /d /c '
            '"for /L %i in (1,1,15) do '
            '(ping -n 2 127.0.0.1 >nul & rmdir /s /q "%TL_CLEANUP_DIR%" 2>nul & if not exist "%TL_CLEANUP_DIR%" exit 0)"'
        )
        try:
            subprocess.Popen(
                cmd_line,
                env=env,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                close_fds=True,
                creationflags=flags,
            )
        except OSError:
            pass


def _find_windows_powershell() -> tuple[str, bool]:
    win_ps = Path(os.environ.get('SystemRoot', r'C:\Windows')) / 'System32' / 'WindowsPowerShell' / 'v1.0' / 'powershell.exe'
    if win_ps.is_file():
        return str(win_ps), True
    found = shutil.which('powershell')
    if found:
        return found, True
    pwsh = shutil.which('pwsh')
    if pwsh:
        return pwsh, False
    return 'powershell', True


def _run_windows(argv: list[str]) -> int:
    url = os.environ.get('THROUGHLINE_INSTALL_SCRIPT_URL') or WINDOWS_INSTALL_URL
    no_open, language = parse_setup_options(argv)
    ps_exe, is_win_ps = _find_windows_powershell()
    env = dict(os.environ)
    env['THROUGHLINE_INSTALLING'] = '1'
    env['THROUGHLINE_REDIRECT_URL'] = url
    if no_open:
        env['THROUGHLINE_REDIRECT_NO_OPEN'] = '1'
    else:
        env.pop('THROUGHLINE_REDIRECT_NO_OPEN', None)
    if language is not None:
        env['THROUGHLINE_REDIRECT_LANGUAGE'] = language
    else:
        env.pop('THROUGHLINE_REDIRECT_LANGUAGE', None)
    if is_win_ps:
        for key in list(env):
            if key.lower() == 'psmodulepath':
                del env[key]

    moved, staging_dirs = _stage_windows_exes()
    try:
        proc = subprocess.run(
            [ps_exe, '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', _WINDOWS_RUNNER],
            env=env,
        )
        rc = proc.returncode
    except OSError as exc:
        print(f'Could not launch PowerShell to run the Throughline installer: {exc}', file=sys.stderr)
        _restore_windows_exes(moved, staging_dirs)
        return 1

    if rc != 0:
        _restore_windows_exes(moved, staging_dirs)
        return rc

    _schedule_windows_cleanup(staging_dirs)
    return 0


def _run_posix(argv: list[str]) -> int:
    url = os.environ.get('THROUGHLINE_INSTALL_SCRIPT_URL') or POSIX_INSTALL_URL
    forwarded = forwarded_posix_args(argv)
    sh = shutil.which('sh') or '/bin/sh'
    env = dict(os.environ, THROUGHLINE_INSTALLING='1')
    # Replace this Python process with /bin/sh before install.sh runs so the uv/pipx Python environment
    # has no open process when install.sh removes it, and the caller receives install.sh's exact exit code.
    os.execve(sh, ['sh', '-c', _POSIX_RUNNER, 'throughline-install', url, *forwarded], env)
    return 1  # unreachable


def main(argv: list[str] | None = None) -> int:
    if os.environ.get('THROUGHLINE_INSTALLING') == '1':
        return 0
    args = sys.argv[1:] if argv is None else list(argv)
    print(NOTICE, flush=True)
    if os.name == 'nt':
        return _run_windows(args)
    return _run_posix(args)


if __name__ == '__main__':
    sys.exit(main())
