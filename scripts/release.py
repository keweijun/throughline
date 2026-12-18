"""Release checks, notes, and single-file executable publishing for CI (ADR 0032, ADR 0021).

    python scripts/release.py version
        Print the version in app/package.json.
    python scripts/release.py check <base>
        Fail a PR that changes what learners install without a newer version in
        app/package.json (and pyproject.toml) and a CHANGELOG.md entry for it.
    python scripts/release.py notes <version>
        Print the CHANGELOG.md entry for <version>, for its GitHub release.
    python scripts/release.py publish [--dry-run] [--target <sha>] [--out <dir>] [--version <ver>] [--skip-build]
        Build the six single-file executables and SHA256SUMS, verify them and the
        changelog notes, and (without --dry-run, only on main) publish GitHub release
        v<version> with all seven files attached before fast-forwarding stable.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
TOML_VERSION = re.compile(r'^version\s*=\s*"([^"]+)"', re.MULTILINE)
DEV_VERSION = re.compile(r'(^|[-+.])dev($|[-+.])', re.IGNORECASE)
SHA256_LINE = re.compile(r'^\s*([0-9a-fA-F]{64})\s+\*?(.+?)\s*$')

# What learners install or fetch from stable: the new app's source, dependencies, build script,
# embedded Codex skill and icons, root installers, and license notices.
SHIPPED = (
    'app/core/',
    'app/local/',
    'app/web/',
    'app/package.json',
    'app/bun.lock',
    'app/scripts/build.ts',
    'throughline/skill/',
    'throughline/icons/',
    'install.sh',
    'install.ps1',
    'licenses/',
    'LICENSE',
    'THIRD_PARTY_LICENSES.md',
)

EXPECTED_BINARIES = (
    'throughline-linux-x64',
    'throughline-linux-arm64',
    'throughline-darwin-x64',
    'throughline-darwin-arm64',
    'throughline-windows-x64.exe',
    'throughline-windows-arm64.exe',
)
EXPECTED_RELEASE_ASSETS = (*EXPECTED_BINARIES, 'SHA256SUMS')


def package_version(text: str) -> str:
    try:
        data = json.loads(text)
    except ValueError as exc:
        sys.exit(f'Could not parse app/package.json: {exc}')
    value = data.get('version') if isinstance(data, dict) else None
    if not isinstance(value, str) or not value.strip():
        sys.exit('No version in app/package.json')
    return value.strip()


def pyproject_version(text: str) -> str:
    match = TOML_VERSION.search(text)
    if not match:
        sys.exit('No version in pyproject.toml')
    return match.group(1).strip()


def version(root: Path = ROOT) -> str:
    return package_version((root / 'app' / 'package.json').read_text(encoding='utf-8'))


def is_dev(text: str) -> bool:
    trimmed = text.strip()
    if not trimmed:
        return True
    if trimmed.lower() == 'development' or DEV_VERSION.search(trimmed):
        return True
    return not re.search(r'\d', trimmed)


def parts(text: str) -> tuple[int, ...]:
    return tuple(int(n) for n in re.findall(r'\d+', text))


def git(*args: str, root: Path = ROOT, check: bool = True) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ['git', *args],
        cwd=root,
        check=check,
        capture_output=True,
        text=True,
        encoding='utf-8',
    )


def notes(text: str, wanted: str) -> str | None:
    """The body under `## <version>` (a date or note may follow the version on that line), up to the next heading."""
    match = re.search(rf'^## v?{re.escape(wanted)}\b[^\n]*\n(.*?)(?=^## |\Z)', text, re.MULTILINE | re.DOTALL)
    return match.group(1).strip() if match else None


def check_version_sync(root: Path = ROOT) -> str:
    """Verify app/package.json and pyproject.toml carry the exact same version string."""
    app_ver = version(root)
    py_ver = pyproject_version((root / 'pyproject.toml').read_text(encoding='utf-8'))
    if py_ver != app_ver:
        sys.exit(
            f'Version mismatch: app/package.json has {app_ver!r} but pyproject.toml has {py_ver!r}. '
            'Keep both at the same version so installed 0.x Python apps detect updates.'
        )
    return app_ver


def base_version(base: str, root: Path = ROOT) -> str:
    """Read the version declared on <base> (app/package.json, falling back to pyproject.toml before cut-over)."""
    pkg = git('show', f'{base}:app/package.json', root=root, check=False)
    if pkg.returncode == 0:
        return package_version(pkg.stdout)
    py = git('show', f'{base}:pyproject.toml', root=root, check=False)
    if py.returncode == 0:
        return pyproject_version(py.stdout)
    sys.exit(f'Could not read app/package.json or pyproject.toml from {base}')


def check(base: str, root: Path = ROOT) -> None:
    current = check_version_sync(root)
    before = base_version(base, root=root)
    diff = git('diff', '--name-only', f'{base}...HEAD', root=root).stdout.splitlines()
    changed = [p for p in diff if p.startswith(SHIPPED)]

    if is_dev(before) and current == before:
        print(f'Version {current} (development branch {base}; {len(changed)} shipped files changed).')
        return

    problems: list[str] = []
    if is_dev(current):
        problems.append(
            f'Cannot release development version {current} onto {base} ({before}). '
            'Set a release version in app/package.json and pyproject.toml (AGENTS.md, Versions).'
        )
    elif changed and parts(current) <= parts(before):
        sample = ', '.join(changed[:5]) + (', ...' if len(changed) > 5 else '')
        problems.append(
            f'This changes what learners install ({sample}) but the version is {current}, '
            f'not above {before} on {base}. Bump it in app/package.json and pyproject.toml (AGENTS.md, Versions).'
        )
    if current != before and not is_dev(current) and not notes((root / 'CHANGELOG.md').read_text(encoding='utf-8'), current):
        problems.append(f'CHANGELOG.md has no "## {current}" entry.')
    if problems:
        sys.exit('\n'.join(problems))
    print(f'Version {current} ({before} on {base}); {len(changed)} shipped files changed.')


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open('rb') as handle:
        while True:
            chunk = handle.read(1024 * 1024)
            if not chunk:
                break
            digest.update(chunk)
    return digest.hexdigest()


def host_binary_name() -> str | None:
    sys_name = platform.system().lower()
    os_name = 'windows' if sys_name == 'windows' else sys_name if sys_name in ('linux', 'darwin') else None
    machine = platform.machine().lower()
    arch = 'x64' if machine in ('x86_64', 'amd64') else 'arm64' if machine in ('arm64', 'aarch64') else None
    if not os_name or not arch:
        return None
    suffix = '.exe' if os_name == 'windows' else ''
    name = f'throughline-{os_name}-{arch}{suffix}'
    return name if name in EXPECTED_BINARIES else None


def verify_artifacts(out_dir: Path, expected_version: str, *, check_host_binary: bool = True) -> dict[str, tuple[int, str]]:
    """Verify all six binaries and SHA256SUMS exist, match digests, and (for host binary) report expected_version."""
    problems: list[str] = []
    sums_path = out_dir / 'SHA256SUMS'
    if not sums_path.is_file():
        sys.exit(f'Missing SHA256SUMS in {out_dir}')

    declared: dict[str, str] = {}
    for line_no, raw_line in enumerate(sums_path.read_text(encoding='utf-8').splitlines(), start=1):
        if not raw_line.strip():
            continue
        match = SHA256_LINE.match(raw_line)
        if not match:
            problems.append(f'SHA256SUMS line {line_no} is malformed: {raw_line!r}')
            continue
        digest, name = match.group(1).lower(), match.group(2)
        if name in declared:
            problems.append(f'SHA256SUMS lists {name} more than once')
        declared[name] = digest

    missing_entries = [name for name in EXPECTED_BINARIES if name not in declared]
    extra_entries = [name for name in declared if name not in EXPECTED_BINARIES]
    if missing_entries:
        problems.append(f'SHA256SUMS is missing entries: {", ".join(missing_entries)}')
    if extra_entries:
        problems.append(f'SHA256SUMS has unexpected entries: {", ".join(extra_entries)}')

    verified: dict[str, tuple[int, str]] = {}
    for name in EXPECTED_BINARIES:
        path = out_dir / name
        if not path.is_file():
            problems.append(f'Missing executable: {path}')
            continue
        size = path.stat().st_size
        if size <= 0:
            problems.append(f'Executable is empty: {path}')
            continue
        actual = sha256_file(path)
        expected = declared.get(name)
        if expected and actual != expected:
            problems.append(f'SHA-256 mismatch for {name}: expected {expected}, got {actual}')
        verified[name] = (size, actual)

    if problems:
        sys.exit('\n'.join(problems))

    if check_host_binary:
        host_name = host_binary_name()
        if host_name and host_name in verified:
            host_exe = out_dir / host_name
            proc = subprocess.run([str(host_exe), '--version'], capture_output=True, text=True, encoding='utf-8')
            if proc.returncode != 0:
                sys.exit(f'{host_exe} --version failed (exit {proc.returncode}): {proc.stderr.strip()}')
            reported = proc.stdout.strip()
            if reported != expected_version:
                sys.exit(f'{host_exe} --version printed {reported!r}, expected {expected_version!r}')

    verified['SHA256SUMS'] = (sums_path.stat().st_size, sha256_file(sums_path))
    return verified


def require_main_branch(root: Path = ROOT) -> None:
    """Refuse to tag, publish, or move stable from any branch other than main."""
    github_ref = os.environ.get('GITHUB_REF')
    if github_ref is not None:
        if github_ref != 'refs/heads/main':
            sys.exit(f'Refusing to publish from GITHUB_REF={github_ref!r}; releases only run on refs/heads/main.')
        return
    branch = git('branch', '--show-current', root=root).stdout.strip()
    if branch != 'main':
        sys.exit(f'Refusing to publish from branch {branch!r}; releases only run on main.')


def run_gh(*args: str, root: Path = ROOT, check: bool = True) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ['gh', *args],
        cwd=root,
        check=check,
        capture_output=True,
        text=True,
        encoding='utf-8',
    )


def inspect_release(tag: str, root: Path = ROOT) -> dict[str, Any] | None:
    proc = run_gh('release', 'view', tag, '--json', 'isDraft,assets', root=root, check=False)
    if proc.returncode != 0:
        return None
    return json.loads(proc.stdout)


def missing_release_assets(release_info: dict[str, Any]) -> list[str]:
    present = {
        a['name']
        for a in release_info.get('assets', [])
        if isinstance(a, dict) and isinstance(a.get('name'), str) and (a.get('size') or 0) > 0
    }
    return [name for name in EXPECTED_RELEASE_ASSETS if name not in present]


def move_stable(tag: str, root: Path = ROOT) -> str:
    git('fetch', '--tags', '--force', 'origin', root=root)
    commit = git('rev-list', '-n', '1', tag, root=root).stdout.strip()
    if not commit:
        sys.exit(f'Tag {tag} did not resolve to a commit after fetch')
    # Fast-forward only: never force-push stable.
    git('push', 'origin', f'{commit}:refs/heads/stable', root=root)
    return commit


def build_executables(release_ver: str, out_dir: Path, root: Path = ROOT) -> None:
    cmd = ['bun', 'scripts/build.ts', '--version', release_ver, '--out', str(out_dir)]
    subprocess.run(cmd, cwd=root / 'app', check=True)


def publish(
    *,
    dry_run: bool = False,
    target: str | None = None,
    out_dir: Path | None = None,
    override_version: str | None = None,
    skip_build: bool = False,
    check_host_binary: bool = True,
    root: Path = ROOT,
) -> None:
    declared_ver = check_version_sync(root)
    if override_version and not dry_run:
        sys.exit('--version can only be used with --dry-run')

    release_ver = override_version.strip() if override_version else declared_ver
    if is_dev(release_ver):
        if not dry_run:
            sys.exit(
                f'Refusing to publish development version {release_ver!r}. '
                'Bump app/package.json and pyproject.toml to a release version first.'
            )
        candidate = re.sub(r'[-+.]dev$', '', release_ver, flags=re.IGNORECASE)
        if not candidate or is_dev(candidate):
            sys.exit(f'Could not derive a release version candidate from {release_ver!r}; pass --version <ver> for --dry-run.')
        print(f'Note: app/package.json is {release_ver}; dry-run checks candidate release {candidate} (real publish refuses -dev versions).')
        release_ver = candidate

    if not dry_run:
        require_main_branch(root)

    release_notes = notes((root / 'CHANGELOG.md').read_text(encoding='utf-8'), release_ver)
    if not release_notes:
        sys.exit(f'CHANGELOG.md has no "## {release_ver}" entry.')

    target_sha = target or os.environ.get('GITHUB_SHA') or git('rev-parse', 'HEAD', root=root).stdout.strip()
    tag = f'v{release_ver}'
    title = f'Throughline {release_ver}'
    resolved_out = (out_dir if out_dir is not None else root / 'app' / 'dist' / 'release').resolve()

    existing: dict[str, Any] | None = None
    if not dry_run:
        existing = inspect_release(tag, root=root)
        if existing is not None and not existing.get('isDraft'):
            missing = missing_release_assets(existing)
            if missing:
                sys.exit(
                    f'Release {tag} is already published but missing assets ({", ".join(missing)}). '
                    'Refusing to move stable until all 7 release files are attached.'
                )
            print(f'{tag} is already published with all {len(EXPECTED_RELEASE_ASSETS)} assets.')
            commit = move_stable(tag, root=root)
            print(f'stable points to {tag} ({commit}).')
            return

    if not skip_build:
        build_executables(release_ver, resolved_out, root=root)

    verified = verify_artifacts(resolved_out, release_ver, check_host_binary=check_host_binary)
    asset_paths = [str(resolved_out / name) for name in EXPECTED_RELEASE_ASSETS]

    if dry_run:
        print()
        print('=== Release dry run (nothing created, tagged, or pushed) ===')
        print(f'Tag:     {tag}')
        print(f'Title:   {title}')
        print(f'Target:  {target_sha}')
        print(f'Version: {release_ver} (declared in repo: {declared_ver})')
        print(f'Assets ({len(EXPECTED_RELEASE_ASSETS)} verified in {resolved_out}):')
        for name in EXPECTED_RELEASE_ASSETS:
            size, digest = verified[name]
            print(f'  {name:32s} {size / 1e6:7.1f} MB  sha256={digest}')
        print()
        print('Release notes (from CHANGELOG.md):')
        for line in release_notes.splitlines():
            print(f'  {line}')
        print()
        print('On main, publish would:')
        print(f'  1. Create draft release {tag} at {target_sha} with all {len(EXPECTED_RELEASE_ASSETS)} assets attached')
        print(f'  2. Verify all {len(EXPECTED_RELEASE_ASSETS)} assets are present and non-empty on GitHub')
        print(f'  3. Publish {tag} as the latest release (gh release edit {tag} --draft=false --latest)')
        print(f'  4. Fast-forward stable to {tag} (git push origin <tag-commit>:refs/heads/stable)')
        return

    with tempfile.NamedTemporaryFile('w', encoding='utf-8', suffix='.md', delete=False) as tmp:
        tmp.write(release_notes + '\n')
        notes_file = Path(tmp.name)

    try:
        if existing is not None and existing.get('isDraft'):
            print(f'Resuming existing draft release {tag}...')
            run_gh('release', 'edit', tag, '--target', target_sha, '--title', title, '--notes-file', str(notes_file), root=root)
            run_gh('release', 'upload', tag, *asset_paths, '--clobber', root=root)
        else:
            print(f'Creating draft release {tag} with {len(EXPECTED_RELEASE_ASSETS)} assets...')
            run_gh(
                'release', 'create', tag, *asset_paths,
                '--draft', '--target', target_sha, '--title', title, '--notes-file', str(notes_file),
                root=root,
            )

        attached = inspect_release(tag, root=root)
        if attached is None:
            sys.exit(f'Could not verify draft release {tag} after upload.')
        missing = missing_release_assets(attached)
        if missing:
            sys.exit(f'Draft release {tag} is missing uploaded assets ({", ".join(missing)}); aborting before publishing or moving stable.')

        print(f'All {len(EXPECTED_RELEASE_ASSETS)} assets verified on draft {tag}; publishing release...')
        run_gh('release', 'edit', tag, '--draft=false', '--latest', root=root)
    finally:
        notes_file.unlink(missing_ok=True)

    commit = move_stable(tag, root=root)
    print(f'Published {tag} and fast-forwarded stable to {commit}.')


def main(argv: list[str]) -> None:
    if argv[:1] == ['version'] and len(argv) == 1:
        print(version())
    elif len(argv) == 2 and argv[0] == 'check':
        check(argv[1])
    elif len(argv) == 2 and argv[0] == 'notes':
        found = notes((ROOT / 'CHANGELOG.md').read_text(encoding='utf-8'), argv[1])
        if found is None:
            sys.exit(f'CHANGELOG.md has no "## {argv[1]}" entry')
        print(found)
    elif argv[:1] == ['publish']:
        parser = argparse.ArgumentParser(prog='release.py publish')
        parser.add_argument('--dry-run', action='store_true', help='Build and verify without creating a tag, release, or pushing')
        parser.add_argument('--target', help='Target commit SHA for the release tag (defaults to GITHUB_SHA or HEAD)')
        parser.add_argument('--out', type=Path, help='Output directory for built executables (defaults to app/dist/release)')
        parser.add_argument('--version', dest='override_version', help='Candidate version for --dry-run only')
        parser.add_argument('--skip-build', action='store_true', help='Reuse already-built files in --out instead of running build.ts')
        args = parser.parse_args(argv[1:])
        publish(
            dry_run=args.dry_run,
            target=args.target,
            out_dir=args.out,
            override_version=args.override_version,
            skip_build=args.skip_build,
        )
    else:
        sys.exit(__doc__)


if __name__ == '__main__':
    main(sys.argv[1:])
