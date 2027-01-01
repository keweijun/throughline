// Reading the structured parts of a model's reply: one parser for every tagged block and whole-reply JSON (the spec's
// "three copies of reply parsing become one").
//
// It behaves as the Python app's `tagged_json` and `parse_json` (throughline/server/features.py) with one change the
// spec approved: JSON that fails to parse only because of stray backslashes (LaTeX such as `\alpha` or `\sum` written
// unescaped inside a JSON string) is read again with each backslash that does not start a valid JSON escape doubled.
// Python drops such a block (the plan, check, memory note or exercises are silently lost); here it is kept. JSON that
// Python reads is read exactly as Python reads it, so recorded data and later prompts are unchanged in every case Python
// handled. (A backslash that happens to form a valid escape, `\t` in `\theta`, reads as Python reads it: a tab.)

import type { Doc } from '../db/record';

/** JSON.parse, retried once with stray backslashes doubled. Throws when neither reads. */
export function lenientParse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch (error) {
    const repaired = raw.replace(/\\(\\|["/bfnrt]|u[0-9a-fA-F]{4})|\\/g, (whole, valid: string | undefined) => (valid !== undefined ? whole : '\\\\'));
    if (repaired === raw) throw error;
    return JSON.parse(repaired);
  }
}

/** The JSON object a reply carries in a tagged block (`pattern` captures it), or null when it is missing or invalid
 * (features.tagged_json). Like Python's, a value that is valid JSON but not an object is returned as it is: callers
 * check its shape. */
export function taggedJson(pattern: RegExp, text: unknown): unknown {
  const match = pattern.exec(typeof text === 'string' ? text : '');
  if (!match) return null;
  try {
    return lenientParse(match[1]);
  } catch {
    return null;
  }
}

/** taggedJson when the caller needs an object: null for anything else. */
export function taggedObject(pattern: RegExp, text: unknown): Doc | null {
  const value = taggedJson(pattern, text);
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Doc) : null;
}

/** Python's str.strip(): whitespace at both ends, as Python 3 counts it. */
export function pyStrip(text: string): string {
  return text.replace(/^[\s\u001c-\u001f\u0085]+|[\s\u001c-\u001f\u0085]+$/gu, '');
}

/** A model's whole-reply JSON, with or without a code fence (features.parse_json); throws when it is not JSON. */
export function parseJson(text: unknown): unknown {
  let raw = pyStrip(typeof text === 'string' ? text : '');
  if (raw.startsWith('```')) {
    const newline = raw.indexOf('\n');
    raw = newline >= 0 ? raw.slice(newline + 1) : raw;
    const fence = raw.lastIndexOf('```');
    if (fence >= 0) raw = raw.slice(0, fence);
  }
  return lenientParse(raw);
}

// The blocks a teaching reply carries, as the Python app's patterns match them (`re.S`, non-greedy).
export const STEP_REPLY = /<lesson-step>\s*(\{[\s\S]*?\})\s*<\/lesson-step>/;
const STEP_BLOCK = /\s*<lesson-step>[\s\S]*$/;
/** The same block written as a JSON code block without its tag, which some models do: the last thing in the reply but for
 * other tagged blocks, told from a lesson's own JSON by its list of remaining steps. The page's copy is in
 * web/src/lib/markdown.ts. */
const STEP_FENCE = /\s*^```(?:json|lesson-step)?[ \t]*\n\s*(\{\s*"(?:title|remaining|check|key_points|concepts)"\s*:(?:(?!\n[ \t]*```)[\s\S])*)\n[ \t]*```[ \t]*(?=\s*(?:<[a-z]+-[a-z]+>|$(?![\s\S])))/m;
const stepFence = (text: string) => {
  const match = STEP_FENCE.exec(text);
  return match && /"remaining"\s*:\s*\[/.test(match[1]) ? match : null;
};

/** A lesson step's plan, check and key points, or null when the reply has none that reads. */
export function stepReply(text: unknown): Doc | null {
  const raw = typeof text === 'string' ? text : '';
  if (raw.includes('<lesson-step>')) return taggedObject(STEP_REPLY, raw);
  return stepFence(raw) && taggedObject(STEP_FENCE, raw);
}

/** A lesson step's text without the block stepReply reads (an unfinished tagged one too). */
export function withoutStep(text: string): string {
  const shown = text.replace(STEP_BLOCK, '');
  return stepFence(shown) ? shown.replace(STEP_FENCE, '') : shown;
}

export const MEMORY_NOTE = /<course-memory>\s*(\{[\s\S]*?\})\s*<\/course-memory>/;
export const COURSE_CHANGE = /<course-change>\s*(\{[\s\S]*?\})\s*<\/course-change>/;
export const POINTS_BLOCK = /<key-points>\s*(\{[\s\S]*?\})\s*<\/key-points>/;
export const SHEET_BLOCK = /<chapter-sheet>\s*(\{[\s\S]*?\})\s*<\/chapter-sheet>/;
export const DRILL_QUESTIONS = /<drill-questions>\s*(\{[\s\S]*?\})\s*<\/drill-questions>/;
export const STUDIO_OFFER = /<studio-request>\s*(\{[\s\S]*?\})\s*<\/studio-request>/;
/** A side question's decision: the last thing in the reply once notes are stripped (features.DECISION). */
export const DECISION = /<teaching-decision>\s*(\{[\s\S]*?\})\s*<\/teaching-decision>\s*$/;

/** memory.strip: text as the learner sees it, without the memory note, suggested change or key points (unfinished ones too). */
export function stripNotes(text: unknown): string {
  return (typeof text === 'string' ? text : '').replace(/\s*<(course-memory|course-change|key-points)>[\s\S]*?(<\/\1>|$)/g, '');
}

/** key_points.NOTES: what a lesson turn's text carries besides teaching, left out of the lessons a backfill reads. */
export const NOTES = /\s*<(course-memory|course-change|key-points|teaching-decision)>[\s\S]*?(<\/\1>|$)/g;

/** drills.BLOCK: a drill reply's question block and Studio offer, unfinished ones too. */
export const DRILL_BLOCK = /\s*<(drill-questions|studio-request)>[\s\S]*?(<\/\1>|$)/g;
