// Python's str methods where JavaScript's differ, for operations whose results must match the Python app's: what counts
// as whitespace (str.split, str.strip, str.isspace), the line boundaries of str.splitlines, and str.lower's length.

/** Code points Python's str.isspace() accepts (Unicode White_Space plus the separators \x1c-\x1f). */
const SPACE = '\t\n\v\f\r\x1c\x1d\x1e\x1f \x85\xa0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000';
const SPACES = `[${SPACE}]`;
const RUN = new RegExp(`${SPACES}+`, 'u');
const LEFT = new RegExp(`^${SPACES}+`, 'u');
const RIGHT = new RegExp(`${SPACES}+$`, 'u');

export const isSpace = (ch: string) => ch.length > 0 && SPACE.includes(ch);

/** str.split() with no argument: runs of whitespace separate, and no empty strings. */
export function pySplit(text: string): string[] {
  return text.split(RUN).filter((part) => part !== '');
}

/** str.strip() with no argument. */
export function pyStrip(text: string): string {
  return text.replace(LEFT, '').replace(RIGHT, '');
}

/** str.splitlines(): \n, \r, \r\n, \v, \f, \x1c-\x1e, \x85, \u2028, \u2029 end a line; no trailing empty line. */
export function pySplitlines(text: string): string[] {
  const lines = text.split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/u);
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** Python's str.lower() for the comparisons search makes. JavaScript's toLowerCase follows the same Unicode mapping,
 * including İ becoming two code points; lengths are compared in code points, as Python's len does. */
export function pyLower(text: string): string {
  return text.toLowerCase();
}

/** len() of a string: code points, not UTF-16 units. */
export function pyLen(text: string): number {
  let n = 0;
  for (const _ of text) n++;
  return n;
}
