"""Tests for throughline.redirect: forwarding setup flags, recursion guard, POSIX execve, and Windows exe staging."""

from __future__ import annotations

import io
import os
import subprocess
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

from throughline import redirect


class RedirectOptions(unittest.TestCase):
    def test_setup_flags_are_forwarded_only_for_setup(self):
        self.assertEqual(redirect.parse_setup_options([]), (False, None))
        self.assertEqual(redirect.parse_setup_options(['open', '--no-open', '--language', 'zh-CN']), (False, None))
        self.assertEqual(redirect.parse_setup_options(['--version']), (False, None))
        self.assertEqual(redirect.parse_setup_options(['setup']), (False, None))
        self.assertEqual(redirect.parse_setup_options(['setup', '--no-open']), (True, None))
        self.assertEqual(redirect.parse_setup_options(['setup', '--language', 'zh-CN']), (False, 'zh-CN'))
        self.assertEqual(redirect.parse_setup_options(['setup', '--language=zh-CN', '--no-open']), (True, 'zh-CN'))
        self.assertEqual(redirect.parse_setup_options(['setup', '--no-launcher', '--no-open']), (True, None))

        self.assertEqual(redirect.forwarded_posix_args(['setup', '--no-open', '--language=zh-CN']), ['--no-open', '--language', 'zh-CN'])
        self.assertEqual(redirect.forwarded_posix_args(['open']), [])


class RedirectExecution(unittest.TestCase):
    def test_recursion_guard_exits_zero_immediately(self):
        buf = io.StringIO()
        with mock.patch.dict(os.environ, {'THROUGHLINE_INSTALLING': '1'}), redirect_stdout(buf):
            rc = redirect.main(['stop'])
        self.assertEqual(rc, 0)
        self.assertEqual(buf.getvalue(), '')

    def test_posix_replaces_process_with_sh_and_forwards_setup_flags(self):
        buf = io.StringIO()
        captured = {}

        def fake_execve(path, argv, env):
            captured['path'] = path
            captured['argv'] = argv
            captured['env'] = env
            raise SystemExit(0)

        env_patch = {'THROUGHLINE_INSTALL_SCRIPT_URL': 'http://127.0.0.1:9/install.sh'}
        with mock.patch.dict(os.environ, env_patch, clear=False), \
                mock.patch.object(redirect.os, 'name', 'posix'), \
                mock.patch.object(redirect.os, 'execve', side_effect=fake_execve), \
                redirect_stdout(buf):
            os.environ.pop('THROUGHLINE_INSTALLING', None)
            with self.assertRaises(SystemExit) as ctx:
                redirect.main(['setup', '--no-open', '--language', 'zh-CN'])

        self.assertEqual(ctx.exception.code, 0)
        self.assertIn('single program', buf.getvalue())
        self.assertEqual(captured['argv'][:2], ['sh', '-c'])
        self.assertTrue(captured['argv'][2].startswith('set -e\n'))
        self.assertEqual(captured['argv'][3:], ['throughline-install', 'http://127.0.0.1:9/install.sh', '--no-open', '--language', 'zh-CN'])
        self.assertEqual(captured['env']['THROUGHLINE_INSTALLING'], '1')

    def test_windows_runner_does_not_leak_error_action_stop_into_installer(self):
        self.assertNotIn("$ErrorActionPreference = 'Stop'", redirect._WINDOWS_RUNNER)
        self.assertIn('-ErrorAction Stop', redirect._WINDOWS_RUNNER)

    def test_windows_selects_only_legacy_shim_and_managed_venv_exes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            local_bin = root / 'local-bin'
            venv = root / 'uv-tools' / 'throughline'
            target_dir = root / 'Programs' / 'Throughline'
            base_py = root / 'cpython'
            for d in (local_bin, venv / 'Scripts', target_dir, base_py):
                d.mkdir(parents=True)

            old_shim = local_bin / 'throughline.exe'
            venv_py = venv / 'Scripts' / 'python.exe'
            new_exe = target_dir / 'throughline.exe'
            base_python = base_py / 'python.exe'
            for f in (old_shim, venv_py, new_exe, base_python):
                f.write_bytes(b'exe')

            selected = redirect.select_windows_exes_to_stage(
                [base_python, venv_py, old_shim, new_exe, old_shim],
                venv_root=venv,
                target_install_dir=target_dir,
            )
            self.assertEqual(selected, [venv_py, old_shim])

    def test_windows_restores_staged_exes_when_installer_fails_and_cleans_on_success(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src = root / 'throughline.exe'
            stage_dir = root / 'stage'
            stage_dir.mkdir()
            dst = stage_dir / '0-throughline.exe'
            dst.write_bytes(b'shim')

            # Failure path restores the staged exe and returns the installer's status.
            with mock.patch.object(redirect, '_stage_windows_exes', return_value=([(src, dst)], [stage_dir])), \
                    mock.patch.object(redirect, '_find_windows_powershell', return_value=('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', True)), \
                    mock.patch.object(redirect, '_schedule_windows_cleanup') as cleanup, \
                    mock.patch.object(redirect.subprocess, 'run', return_value=subprocess.CompletedProcess(['ps'], 7)) as run_mock, \
                    mock.patch.dict(os.environ, {'PSModulePath': 'C:\\pwsh'}, clear=False):
                os.environ.pop('THROUGHLINE_INSTALLING', None)
                rc = redirect._run_windows(['setup', '--no-open', '--language=zh-CN'])

            self.assertEqual(rc, 7)
            self.assertTrue(src.is_file())
            self.assertFalse(dst.exists())
            cleanup.assert_not_called()
            call_env = run_mock.call_args.kwargs['env']
            self.assertEqual(call_env['THROUGHLINE_INSTALLING'], '1')
            self.assertEqual(call_env['THROUGHLINE_REDIRECT_NO_OPEN'], '1')
            self.assertEqual(call_env['THROUGHLINE_REDIRECT_LANGUAGE'], 'zh-CN')
            # Windows keeps environment names in upper case, so compare them without case.
            self.assertNotIn('psmodulepath', [name.lower() for name in call_env])

            # Success path schedules cleanup and exits 0.
            stage_dir.mkdir(exist_ok=True)
            src.replace(dst)
            with mock.patch.object(redirect, '_stage_windows_exes', return_value=([(src, dst)], [stage_dir])), \
                    mock.patch.object(redirect, '_find_windows_powershell', return_value=('pwsh', False)), \
                    mock.patch.object(redirect, '_schedule_windows_cleanup') as cleanup, \
                    mock.patch.object(redirect.subprocess, 'run', return_value=subprocess.CompletedProcess(['pwsh'], 0)) as pwsh_run, \
                    mock.patch.dict(os.environ, {'PSModulePath': 'C:\\pwsh'}, clear=False):
                rc = redirect._run_windows(['setup'])

            self.assertEqual(rc, 0)
            self.assertFalse(src.exists())
            cleanup.assert_called_once_with([stage_dir])
            self.assertIn('psmodulepath', [name.lower() for name in pwsh_run.call_args.kwargs['env']])


if __name__ == '__main__':
    unittest.main()
