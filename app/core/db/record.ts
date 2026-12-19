// How a JSON document of the old format becomes a row, and back.
//
// A document's fields go to typed columns where the schema has one; every other field stays in the row's `data` column,
// so a field Codex added or an older version stored is kept without a schema change. Some fields are stored elsewhere
// ("external": child rows, a body table) or not at all ("derived": a document's own id repeating its key). Rebuilding a
// document from its row gives back the same JSON, key order included: prompts dump records whole, so order matters, and
// the converter verifies every record this way before it switches a course.
//
// `data` is a JSON object of the fields no column holds, in document order, plus:
//   "~keys"    the document's key order, only when it differs from the order rebuilding gives without it (fields with a
//              value from a column, external or derivation, in spec order, then the data fields);
//   "~absent"  external fields the document did not have, which rebuilding must leave out although the caller passes a
//              value for them.
// `data` is NULL when it would be `{}`.

import type { Value } from '../platform/db';

export type ColumnKind = 'text' | 'real' | 'int' | 'bool' | 'json';
export type ColumnSpec = { field: string; column?: string; kind: ColumnKind; fallback?: Value };
export type FieldSpec =
  /** A field kept in a column (`column` defaults to the field's name). `fallback` fills a NOT NULL column when the
   * document lacks the field or holds a value of another type; the field then stays in `data` or out of the document. */
  | ColumnSpec
  /** A field whose value the caller stores and supplies itself. */
  | { field: string; external: true }
  /** A field the caller can derive (a document's id equal to its key): kept in `data` only when it differs. */
  | { field: string; derived: true };

export type Doc = Record<string, unknown>;
export const ORDER = '~keys';
export const ABSENT = '~absent';

export const text = (field: string, column?: string, fallback?: string): FieldSpec => ({ field, column, kind: 'text', fallback });
export const real = (field: string, column?: string, fallback?: number): FieldSpec => ({ field, column, kind: 'real', fallback });
export const int = (field: string, column?: string, fallback?: number): FieldSpec => ({ field, column, kind: 'int', fallback });
export const bool = (field: string, column?: string): FieldSpec => ({ field, column, kind: 'bool' });
export const json = (field: string, column?: string): FieldSpec => ({ field, column, kind: 'json' });
export const external = (field: string): FieldSpec => ({ field, external: true });
export const derived = (field: string): FieldSpec => ({ field, derived: true });

function fits(kind: ColumnKind, value: unknown): boolean {
  switch (kind) {
    case 'text':
      return typeof value === 'string';
    case 'real':
      return typeof value === 'number' && Number.isFinite(value);
    case 'int':
      return typeof value === 'number' && Number.isSafeInteger(value);
    case 'bool':
      return typeof value === 'boolean';
    case 'json':
      return value !== null && value !== undefined;
  }
}

function encode(kind: ColumnKind, value: unknown): Value {
  if (kind === 'bool') return value ? 1 : 0;
  if (kind === 'json') return JSON.stringify(value);
  return value as Value;
}

function decode(kind: ColumnKind, value: Value): unknown {
  if (kind === 'bool') return value === 1 || value === 1n || value === true;
  if (kind === 'json') return JSON.parse(value as string);
  if (typeof value === 'bigint') return Number(value);
  return value;
}

export function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

const columnOf = (spec: ColumnSpec) => spec.column ?? spec.field;
const isColumn = (spec: FieldSpec): spec is ColumnSpec => 'kind' in spec;
const isExternal = (spec: FieldSpec) => 'external' in spec;

export interface SplitOptions {
  /** Expected values of derived fields. */
  derived?: Record<string, unknown>;
  /** External fields this document keeps in `data` instead (say a value of an unexpected type). */
  inline?: Iterable<string>;
}

/** Splits `doc` into column values and the `data` column. */
export function split(doc: Doc, specs: FieldSpec[], options: SplitOptions = {}): { columns: Record<string, Value>; data: string | null } {
  const expected = options.derived ?? {};
  const inline = new Set(options.inline ?? []);
  const columns: Record<string, Value> = {};
  const rest: Doc = {};
  const supplied = new Set<string>(); // what `join` will have a value for before reading `data`
  const absent: string[] = [];
  for (const spec of specs) {
    const present = spec.field in doc;
    if (isColumn(spec)) {
      const ok = present && fits(spec.kind, doc[spec.field]);
      columns[columnOf(spec)] = ok ? encode(spec.kind, doc[spec.field]) : (spec.fallback ?? null);
      if (columns[columnOf(spec)] !== null) supplied.add(spec.field);
      if (present && !ok) rest[spec.field] = doc[spec.field];
    } else if (isExternal(spec)) {
      if (!present) absent.push(spec.field);
      else if (inline.has(spec.field)) rest[spec.field] = doc[spec.field];
      else supplied.add(spec.field);
    } else {
      supplied.add(spec.field);
      if (present && !same(doc[spec.field], expected[spec.field])) rest[spec.field] = doc[spec.field];
    }
  }
  for (const [key, value] of Object.entries(doc)) if (!specs.some((s) => s.field === key)) rest[key] = value;
  const order = [...specs.filter((s) => supplied.has(s.field) && !(s.field in rest)).map((s) => s.field), ...Object.keys(rest)];
  const keys = Object.keys(doc);
  if (!same(order, keys)) rest[ORDER] = keys;
  if (absent.length) rest[ABSENT] = absent;
  return { columns, data: Object.keys(rest).length ? JSON.stringify(rest) : null };
}

/** Rebuilds the document from its row (`columns`, including `data`), the external values the caller stored (undefined
 * when it has none) and the derived values. */
export function join(columns: Record<string, Value>, specs: FieldSpec[], externals: Record<string, unknown> = {}, derivedValues: Record<string, unknown> = {}): Doc {
  const raw = columns.data;
  const rest: Doc = raw ? JSON.parse(raw as string) : {};
  const explicit = rest[ORDER] as string[] | undefined;
  const absent = new Set((rest[ABSENT] as string[] | undefined) ?? []);
  delete rest[ORDER];
  delete rest[ABSENT];
  const values = new Map<string, unknown>();
  for (const spec of specs) {
    if (isColumn(spec)) {
      const value = columns[columnOf(spec)];
      if (value !== null && value !== undefined) values.set(spec.field, decode(spec.kind, value));
    } else if (isExternal(spec)) {
      if (externals[spec.field] !== undefined && !absent.has(spec.field)) values.set(spec.field, externals[spec.field]);
    } else {
      values.set(spec.field, derivedValues[spec.field]);
    }
  }
  for (const [key, value] of Object.entries(rest)) values.set(key, value);
  const order = explicit ?? [...specs.filter((s) => values.has(s.field) && !(s.field in rest)).map((s) => s.field), ...Object.keys(rest)];
  const doc: Doc = {};
  for (const key of order) if (values.has(key)) doc[key] = values.get(key);
  return doc;
}

/** Python's `json.dumps(value, ensure_ascii=False)` of a value parsed from JSON: ", " and ": " separators and Python's
 * exponent style. Prompts are compared byte for byte with the Python app's. One difference is unavoidable: a float with
 * no fractional part (1.0) parses to the same JavaScript number as 1 and is written as 1. */
export function pyDumps(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'string') return pyString(value);
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return 'NaN';
    if (!Number.isFinite(value)) return value > 0 ? 'Infinity' : '-Infinity';
    return pyNumber(value);
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (Array.isArray(value)) return '[' + value.map(pyDumps).join(', ') + ']';
  const entries = Object.entries(value as Doc).filter(([, v]) => v !== undefined);
  return '{' + entries.map(([k, v]) => pyString(k) + ': ' + pyDumps(v)).join(', ') + '}';
}

function pyNumber(value: number): string {
  if (Number.isInteger(value) && Math.abs(value) < 1e16) return String(value);
  // Python's repr: shortest round-trip digits, exponent form outside 1e-4 <= |x| < 1e16, at least two exponent digits.
  const text = String(value);
  const exp = /e([+-])(\d+)$/.exec(text);
  if (exp) return text.replace(/e([+-])(\d+)$/, `e${exp[1]}${exp[2].padStart(2, '0')}`);
  if (value !== 0 && Math.abs(value) < 1e-4 && !exp) {
    // JavaScript writes 1e-6 <= |x| < 1e-4 as a decimal; Python's repr switches to the exponent form below 1e-4.
    const [mantissa, power] = value.toExponential().split('e');
    return `${mantissa}e-${power.replace('-', '').padStart(2, '0')}`;
  }
  if (Math.abs(value) >= 1e16) {
    const [mantissa, power] = value.toExponential().split('e');
    return `${mantissa}e+${power.replace('+', '').padStart(2, '0')}`;
  }
  return text;
}

/** JSON string escaping as Python writes it with ensure_ascii=False: like JSON.stringify, but lone surrogates stay
 * escaped the same way and U+2028/U+2029 are written raw (both do that). */
function pyString(value: string): string {
  return JSON.stringify(value);
}
