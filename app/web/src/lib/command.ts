/** Splits a command line as a POSIX shell does, which is how Codex quotes the commands it reports, on Windows too.
 * Null when a quote is left open. */
function shellWords(line: string): string[] | null {
  const words: string[] = [];
  let word: string | null = null;
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote === "'") {
      if (c === "'") quote = '';
      else word += c;
    } else if (quote === '"') {
      if (c === '"') quote = '';
      else if (c === '\\' && /["\\$`]/.test(line[i + 1] ?? '')) word += line[++i];
      else word += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      word ??= '';
    } else if (/\s/.test(c)) {
      if (word !== null) words.push(word);
      word = null;
    } else {
      word = (word ?? '') + (c === '\\' && i + 1 < line.length ? line[++i] : c);
    }
  }
  if (quote) return null;
  if (word !== null) words.push(word);
  return words;
}

/** The command a shell wrapper runs (`zsh -lc '…'`, `"C:\\…\\pwsh.exe" -Command '…'`), which is what Codex shows. */
export function innerCommand(command: string): string {
  const words = shellWords(command);
  if (!words || !/(?:^|[\\/])(?:bash|zsh|sh|pwsh|powershell)(?:\.exe)?$/i.test(words[0] ?? '')) return command;
  const flag = words.findIndex((w, i) => i > 0 && /^-(?:\w*c|command)$/i.test(w));
  return (flag > 0 && words.slice(flag + 1).join(' ').trim()) || command;
}
