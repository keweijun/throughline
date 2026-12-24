import { describe, expect, test } from 'bun:test';
import { innerCommand } from '../web/src/lib/command';

describe('the command Studio shows', () => {
  test('leaves out the shell that runs it', () => {
    expect(innerCommand("/bin/zsh -lc 'python build.py 1'")).toBe('python build.py 1');
    expect(innerCommand('bash -lc ls')).toBe('ls');
    expect(innerCommand(`/bin/bash -lc 'echo '"'"'hi'"'"`)).toBe("echo 'hi'");
  });

  test('leaves out PowerShell, whose path has spaces and whose script mixes quotes', () => {
    const pwsh = String.raw`"C:\\Program Files\\PowerShell\\7\\pwsh.exe"`;
    expect(innerCommand(pwsh + String.raw` -Command '$p="$env:TEMP'"\\ecf91.py\"; Get-Content "'$p'`)).toBe(
      String.raw`$p="$env:TEMP\ecf91.py"; Get-Content $p`,
    );
    expect(innerCommand(`${pwsh} -NoProfile -Command 'Get-ChildItem'`)).toBe('Get-ChildItem');
  });

  test('keeps any other command as it is', () => {
    for (const command of ['cat notes.md', "python -c 'print(1)'", 'bash build.sh', "zsh -lc 'left open"]) expect(innerCommand(command)).toBe(command);
  });
});
