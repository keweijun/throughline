"""Tests for scripts/release.py: single version in app/package.json, pyproject.toml sync, shipped checks, and dry-run publish."""

from __future__ import annotations

import hashlib
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / 'scripts'))
import release  # noqa: E402


def _git(repo: Path, *args: str) -> str:
    return subprocess.run(
        ['git', *args],
        cwd=repo,
        check=True,
        capture_output=True,
        text=True,
        encoding='utf-8',
    ).stdout


def _init_repo(tmp: Path, *, app_version: str | None = '1.0.0', py_version: str = '1.0.0', changelog: str = '') -> Path:
    repo = tmp / 'repo'
    repo.mkdir()
    _git(repo, 'init', '-b', 'main')
    _git(repo, 'config', 'user.name', 'Test')
    _git(repo, 'config', 'user.email', 'test@example.com')
    (repo / 'pyproject.toml').write_text(f'[project]\nname = "throughline"\nversion = "{py_version}"\n', encoding='utf-8')
    (repo / 'CHANGELOG.md').write_text(changelog or '# Changelog\n\n## 1.0.0\n\n- Initial 1.0 release.\n', encoding='utf-8')
    (repo / 'docs').mkdir()
    (repo / 'docs' / 'note.md').write_text('hello\n', encoding='utf-8')
    if app_version is not None:
        (repo / 'app' / 'local').mkdir(parents=True)
        (repo / 'app' / 'package.json').write_text(json.dumps({'name': 'throughline', 'version': app_version}) + '\n', encoding='utf-8')
        (repo / 'app' / 'local' / 'updates.ts').write_text('export const x = 1;\n', encoding='utf-8')
    _git(repo, 'add', '.')
    _git(repo, 'commit', '-m', 'base')
    return repo


def _write_fake_artifacts(out_dir: Path) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    lines = []
    for name in release.EXPECTED_BINARIES:
        data = f'fake-binary-{name}\n'.encode('utf-8')
        (out_dir / name).write_bytes(data)
        lines.append(f'{hashlib.sha256(data).hexdigest()}  {name}')
    (out_dir / 'SHA256SUMS').write_text('\n'.join(lines) + '\n', encoding='utf-8')


class ReleaseTests(unittest.TestCase):
    def test_repo_versions_match(self):
        app_ver = release.version(REPO)
        py_ver = release.pyproject_version((REPO / 'pyproject.toml').read_text(encoding='utf-8'))
        self.assertEqual(py_ver, app_ver)
        self.assertEqual(release.check_version_sync(REPO), app_ver)

    def test_check_enforces_bump_and_changelog_for_shipped_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = _init_repo(Path(tmp), app_version='1.0.0', py_version='1.0.0')
            _git(repo, 'checkout', '-b', 'feature')

            # Non-shipped file change requires no version bump.
            (repo / 'docs' / 'note.md').write_text('updated docs\n', encoding='utf-8')
            _git(repo, 'add', '.')
            _git(repo, 'commit', '-m', 'docs only')
            with redirect_stdout(io.StringIO()):
                release.check('main', root=repo)

            # Shipped file change without bump fails.
            (repo / 'app' / 'local' / 'updates.ts').write_text('export const x = 2;\n', encoding='utf-8')
            _git(repo, 'add', '.')
            _git(repo, 'commit', '-m', 'shipped change')
            with self.assertRaises(SystemExit) as ctx:
                release.check('main', root=repo)
            self.assertIn('not above 1.0.0', str(ctx.exception))

            # Bumping only app/package.json fails sync check.
            (repo / 'app' / 'package.json').write_text(json.dumps({'name': 'throughline', 'version': '1.0.1'}) + '\n', encoding='utf-8')
            _git(repo, 'add', '.')
            _git(repo, 'commit', '-m', 'bump app only')
            with self.assertRaises(SystemExit) as ctx:
                release.check('main', root=repo)
            self.assertIn('Version mismatch', str(ctx.exception))

            # Bumping both without CHANGELOG.md entry fails.
            (repo / 'pyproject.toml').write_text('[project]\nname = "throughline"\nversion = "1.0.1"\n', encoding='utf-8')
            _git(repo, 'add', '.')
            _git(repo, 'commit', '-m', 'bump pyproject')
            with self.assertRaises(SystemExit) as ctx:
                release.check('main', root=repo)
            self.assertIn('## 1.0.1', str(ctx.exception))

            # Adding CHANGELOG.md entry passes.
            (repo / 'CHANGELOG.md').write_text('# Changelog\n\n## 1.0.1\n\n- Bug fix.\n\n## 1.0.0\n\n- Initial.\n', encoding='utf-8')
            _git(repo, 'add', '.')
            _git(repo, 'commit', '-m', 'add changelog')
            with redirect_stdout(io.StringIO()):
                release.check('main', root=repo)

    def test_check_cutover_from_python_only_main(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = _init_repo(Path(tmp), app_version=None, py_version='0.76.1', changelog='# Changelog\n\n## 0.76.1\n\n- Old.\n')
            _git(repo, 'checkout', '-b', 'rewrite')
            (repo / 'app' / 'local').mkdir(parents=True)
            (repo / 'app' / 'package.json').write_text(json.dumps({'name': 'throughline', 'version': '1.0.0-dev'}) + '\n', encoding='utf-8')
            (repo / 'pyproject.toml').write_text('[project]\nname = "throughline"\nversion = "1.0.0-dev"\n', encoding='utf-8')
            (repo / 'app' / 'local' / 'updates.ts').write_text('export const x = 1;\n', encoding='utf-8')
            _git(repo, 'add', '.')
            _git(repo, 'commit', '-m', 'rewrite dev')

            # Dev version cannot be merged into release main.
            with self.assertRaises(SystemExit) as ctx:
                release.check('main', root=repo)
            self.assertIn('development version 1.0.0-dev', str(ctx.exception))

            # Bumping to 1.0.0 with changelog passes against Python-only main (0.76.1).
            (repo / 'app' / 'package.json').write_text(json.dumps({'name': 'throughline', 'version': '1.0.0'}) + '\n', encoding='utf-8')
            (repo / 'pyproject.toml').write_text('[project]\nname = "throughline"\nversion = "1.0.0"\n', encoding='utf-8')
            (repo / 'CHANGELOG.md').write_text('# Changelog\n\n## 1.0.0\n\n- Rewrite.\n\n## 0.76.1\n\n- Old.\n', encoding='utf-8')
            _git(repo, 'add', '.')
            _git(repo, 'commit', '-m', 'bump 1.0.0')
            with redirect_stdout(io.StringIO()):
                release.check('main', root=repo)

    def test_check_allows_dev_branch_without_bump(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = _init_repo(Path(tmp), app_version='1.0.0-dev', py_version='1.0.0-dev')
            _git(repo, 'checkout', '-b', 'pr-branch')
            (repo / 'app' / 'local' / 'updates.ts').write_text('export const x = 9;\n', encoding='utf-8')
            _git(repo, 'add', '.')
            _git(repo, 'commit', '-m', 'rewrite work')
            with redirect_stdout(io.StringIO()):
                release.check('main', root=repo)

    def test_verify_artifacts_catches_missing_and_mismatched_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / 'bin'
            _write_fake_artifacts(out)
            verified = release.verify_artifacts(out, '1.0.0', check_host_binary=False)
            self.assertEqual(set(verified.keys()), set(release.EXPECTED_RELEASE_ASSETS))

            # Corrupt one binary -> mismatch failure.
            (out / 'throughline-linux-x64').write_bytes(b'corrupted')
            with self.assertRaises(SystemExit) as ctx:
                release.verify_artifacts(out, '1.0.0', check_host_binary=False)
            self.assertIn('SHA-256 mismatch', str(ctx.exception))

            # Delete one binary -> missing failure.
            (out / 'throughline-linux-x64').unlink()
            with self.assertRaises(SystemExit) as ctx:
                release.verify_artifacts(out, '1.0.0', check_host_binary=False)
            self.assertIn('Missing executable', str(ctx.exception))

    def test_publish_guards_and_dry_run(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = _init_repo(Path(tmp), app_version='1.0.0-dev', py_version='1.0.0-dev')
            out = Path(tmp) / 'dist'
            _write_fake_artifacts(out)

            # Real publish refuses -dev version.
            with self.assertRaises(SystemExit) as ctx:
                release.publish(dry_run=False, out_dir=out, skip_build=True, check_host_binary=False, root=repo)
            self.assertIn('development version', str(ctx.exception))

            # Dry run on 1.0.0-dev checks candidate 1.0.0 without touching gh or git push.
            buf = io.StringIO()
            with mock.patch.object(release, 'run_gh', side_effect=AssertionError('dry-run must not call gh')), \
                    mock.patch.object(release, 'move_stable', side_effect=AssertionError('dry-run must not push stable')), \
                    redirect_stdout(buf):
                release.publish(dry_run=True, out_dir=out, skip_build=True, check_host_binary=False, root=repo)
            output = buf.getvalue()
            self.assertIn('Release dry run', output)
            self.assertIn('Tag:     v1.0.0', output)
            self.assertIn('Title:   Throughline 1.0.0', output)
            self.assertIn('Initial 1.0 release.', output)
            for asset in release.EXPECTED_RELEASE_ASSETS:
                self.assertIn(asset, output)

            # Real publish refuses non-main branch even with a release version.
            _git(repo, 'checkout', '-b', 'rewrite')
            (repo / 'app' / 'package.json').write_text(json.dumps({'name': 'throughline', 'version': '1.0.0'}) + '\n', encoding='utf-8')
            (repo / 'pyproject.toml').write_text('[project]\nname = "throughline"\nversion = "1.0.0"\n', encoding='utf-8')
            with mock.patch.dict(os.environ, {'GITHUB_REF': 'refs/heads/rewrite'}), self.assertRaises(SystemExit) as ctx:
                release.publish(dry_run=False, out_dir=out, skip_build=True, check_host_binary=False, root=repo)
            self.assertIn('refs/heads/main', str(ctx.exception))


if __name__ == '__main__':
    unittest.main()
