// Python's value semantics where operations depend on them: truthiness, == between JSON values (dicts ignore key order,
// True == 1), str() and repr() for messages and keys, and dict.get with a default.

import type { Doc } from '../db/record';
import { pyDumps } from '../db/record';
import { pyStrip } from '../course/pystr';
import { OperationError } from '../course/records';

export const isDoc = (v: unknown): v is Doc => typeof v === 'object' && v !== null && !Array.isArray(v);

/** dict.get(key, default): a key present with null gives null (None), as in Python. */
export function get(doc: Doc, key: string, fallback?: unknown): unknown {
  return Object.hasOwn(doc, key) ? doc[key] : fallback;
}

export function truthy(value: unknown): boolean {
  if (value === null || value === undefined || value === false || value === 0 || value === '') return false;
  if (Array.isArray(value)) return value.length > 0;
  if (isDoc(value)) return Object.keys(value).length > 0;
  return true;
}

/** == between JSON values. */
export function pyEq(a: unknown, b: unknown): boolean {
  if (typeof a === 'boolean') a = Number(a);
  if (typeof b === 'boolean') b = Number(b);
  if (a === undefined) a = null;
  if (b === undefined) b = null;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => pyEq(x, b[i]));
  if (isDoc(a)) {
    if (!isDoc(b)) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && pyEq(a[k], b[k]));
  }
  return a === b;
}

/** `x in list`, with ==. */
export const pyIn = (list: unknown[], x: unknown) => list.some((y) => pyEq(x, y));

/** repr() of a JSON value. */
export function pyRepr(value: unknown): string {
  if (value === null || value === undefined) return 'None';
  if (value === true) return 'True';
  if (value === false) return 'False';
  if (typeof value === 'number') return pyDumps(value);
  if (typeof value === 'string') {
    const quote = value.includes("'") && !value.includes('"') ? '"' : "'";
    const body = value
      .replaceAll('\\', '\\\\')
      .replaceAll(quote, '\\' + quote)
      .replaceAll('\n', '\\n')
      .replaceAll('\r', '\\r')
      .replaceAll('\t', '\\t');
    return quote + body + quote;
  }
  if (Array.isArray(value)) return '[' + value.map(pyRepr).join(', ') + ']';
  return '{' + Object.entries(value as Doc).map(([k, v]) => `${pyRepr(k)}: ${pyRepr(v)}`).join(', ') + '}';
}

/** str() of a JSON value. */
export const pyStr = (value: unknown): string => (typeof value === 'string' ? value : pyRepr(value));

/** teaching.require_text. */
export function requireText(request: Doc, key: string): string {
  const value = request[key];
  if (typeof value !== 'string' || !pyStrip(value)) throw new OperationError('invalid_request', `${key} must be a nonempty string`);
  return value;
}

export const now = () => Date.now() / 1000;
