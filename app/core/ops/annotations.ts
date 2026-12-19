// Learner annotations: highlights, notes and bookmarks (throughline/annotations.py).
// The learner's own records, never teaching data or evidence.

import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Doc } from '../db/record';
import { OperationError, type Records } from '../course/records';
import { now, requireText, validateConcept } from '../course/operations';
import { pyLen, pyStrip } from '../course/pystr';
import type { OpContext, Operations } from './registry';

const KINDS = ['highlight', 'note', 'bookmark'];
const MAX_NOTE = 4000;
const MAX_PASSAGE = 4000;

const IMAGE_FOLDER = 'answer_images';
const IMAGE_NAME = /^[0-9a-f]{64}\.(png|jpg|gif|webp)$/;
const MAX_IMAGES = 6;

const isDoc = (v: unknown): v is Doc => typeof v === 'object' && v !== null && !Array.isArray(v);
const pyTruthy = (v: unknown): boolean => {
  if (!v) return false;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'object') return Object.keys(v).length > 0;
  return true;
};

function annotationText(request: Doc, key: string, limit: number): string {
  const value = key in request ? request[key] : '';
  if (typeof value !== 'string') throw new OperationError('invalid_request', key + ' must be a string');
  const trimmed = pyStrip(value);
  if (pyLen(trimmed) > limit) throw new OperationError('invalid_request', `${key} is longer than ${limit} characters`);
  return trimmed;
}

function annotationSource(request: Doc): Doc | null {
  const source = request.source;
  if (source === undefined || source === null) return null;
  if (!isDoc(source)) throw new OperationError('invalid_request', 'source must be an object');
  const ref: Doc = {
    source_id: requireText(source, 'source_id'),
    revision: requireText(source, 'revision'),
    unit_id: requireText(source, 'unit_id'),
  };
  if (typeof source.label === 'string') ref.label = source.label;
  if (typeof source.page === 'number' && Number.isInteger(source.page) && source.page > 0) ref.page = source.page;
  return ref;
}

/** images.path + images.validate (throughline/images.py): 1 to MAX_IMAGES distinct stored images. */
function validateImages(folder: string, request: Doc, key = 'images'): string[] {
  if (!(key in request)) return [];
  const images = request[key];
  if (!Array.isArray(images) || images.length < 1 || images.length > MAX_IMAGES || new Set(images).size !== images.length)
    throw new OperationError('invalid_request', `${key} must list 1 to ${MAX_IMAGES} distinct images`);
  for (const name of images) {
    const file = typeof name === 'string' && IMAGE_NAME.test(name) ? join(folder, IMAGE_FOLDER, name) : null;
    if (!file || !existsSync(file) || !statSync(file).isFile()) throw new OperationError('unknown_image', 'Unknown image');
  }
  return [...(images as string[])];
}

/** Images attached to the note: those in the request, an empty list removing them all, or else the ones it had. */
function annotationImages(folder: string, request: Doc, previous?: Doc): unknown[] {
  if (Array.isArray(request.images) && request.images.length === 0) return [];
  if ('images' in request) return validateImages(folder, request);
  return previous && 'images' in previous ? (previous.images as unknown[]) : [];
}

/** Only an annotation with images carries the field, so older records and image-free ones look the same. */
function withImages(annotation: Doc, images: unknown[]): Doc {
  const clean: Doc = {};
  for (const [k, v] of Object.entries(annotation)) if (k !== 'images') clean[k] = v;
  return pyTruthy(images) ? { ...clean, images } : clean;
}

function annotationOf(r: Records, id: string): Doc | undefined {
  return r.all('annotations').get(id) as Doc | undefined;
}

function listAnnotations({ records: r }: OpContext, request: Doc): Doc {
  let items = r.list<Doc>('annotations').sort((a, b) => (a.created_at as number) - (b.created_at as number));
  if (pyTruthy(request.concept_id)) items = items.filter((a) => a.concept_id === request.concept_id);
  return { annotations: items };
}

function save({ records: r, plan, folder }: OpContext, request: Doc): Doc {
  const id = requireText(request, 'id');
  const previous = annotationOf(r, id);
  if (previous && pyTruthy(previous.from_sender))
    throw new OperationError('read_only', "A note that came with a shared course is the sender's; it can be deleted but not changed");
  const note = annotationText(request, 'note', MAX_NOTE);
  const images = annotationImages(folder, request, previous);
  if (previous) {
    // Only the note and its images change after creation; where an annotation points is fixed.
    const updated = withImages({ ...previous, note, updated_at: now() }, images);
    if (updated.kind === 'note' && !note && !pyTruthy(images)) throw new OperationError('invalid_request', 'A note needs text or an image');
    return { annotation: r.put('annotations', id, updated) };
  }
  const kind = request.kind;
  if (typeof kind !== 'string' || !KINDS.includes(kind)) throw new OperationError('invalid_request', 'kind must be highlight, note or bookmark');
  const passage = annotationText(request, 'passage', MAX_PASSAGE);
  const turnId = 'turn_id' in request ? request.turn_id : null;
  const taskId = 'task_id' in request ? request.task_id : null;
  const source = annotationSource(request);
  // A section's key points have no lesson of their own; a passage in them is found in the section's current points.
  const rawKeyPoints = 'key_points' in request ? request.key_points : null;
  if (rawKeyPoints !== null && typeof rawKeyPoints !== 'boolean') throw new OperationError('invalid_request', 'key_points must be true or false');
  const keyPoints = rawKeyPoints ? true : null;
  const sheetId = 'sheet_id' in request ? request.sheet_id : null;
  if (sheetId !== null && (typeof sheetId !== 'string' || !r.db.get('SELECT 1 FROM sheets WHERE id = ?', sheetId)))
    throw new OperationError('invalid_request', 'sheet_id must be a sheet');
  let conceptId: unknown = request.concept_id;
  // A lesson, side-question answer or exercise already belongs to a section, so that section wins. A drill reply and a
  // sheet can cover several; the interface names the one to file them under.
  if (turnId !== null) {
    const turn = typeof turnId === 'string' ? r.turn(turnId) : null;
    if (!turn || !['mainline', 'sidequestion', 'drill'].includes(turn.channel as string))
      throw new OperationError('invalid_request', 'turn_id must be a lesson, a side-question answer or a drill reply');
    conceptId = pyTruthy(turn.concept_id) ? turn.concept_id : conceptId;
  }
  if (taskId !== null) {
    const task = typeof taskId === 'string' ? (r.all('practice_tasks').get(taskId) as Doc | undefined) : undefined;
    if (!task) throw new OperationError('invalid_request', 'task_id must be an exercise');
    conceptId = task.concept_id;
  }
  const resolvedConcept = requireText({ concept_id: conceptId }, 'concept_id');
  validateConcept(plan, resolvedConcept);
  if (keyPoints && !r.db.get('SELECT 1 FROM key_points WHERE section_id = ?', resolvedConcept))
    throw new OperationError('invalid_request', 'key_points needs a section that has key points');
  const anchors = [turnId, taskId, source, keyPoints, sheetId].filter((anchor) => anchor !== null).length;
  if (kind === 'highlight' && (!passage || anchors !== 1))
    throw new OperationError('invalid_request', 'A highlight needs a passage in one lesson, answer, drill reply, exercise, source, key points or sheet');
  if (anchors > 1) throw new OperationError('invalid_request', 'An annotation points to at most one place');
  if (kind === 'note' && !note && !pyTruthy(images)) throw new OperationError('invalid_request', 'A note needs text or an image');
  if (kind === 'bookmark' && pyTruthy(images)) throw new OperationError('invalid_request', 'A bookmark has no images; add a note instead');
  if (kind === 'bookmark' && passage) throw new OperationError('invalid_request', 'A bookmark has no passage; highlight it instead');
  // A passage can repeat in its text; this says which repeat was marked. Records without it mean the first.
  const occurrence = 'occurrence' in request ? request.occurrence : 0;
  if (typeof occurrence !== 'number' || !Number.isInteger(occurrence) || occurrence < 0 || (occurrence && !passage))
    throw new OperationError('invalid_request', 'occurrence must be a non-negative integer, for a passage');
  const t = now();
  const annotation = withImages(
    {
      id,
      kind,
      concept_id: resolvedConcept,
      turn_id: turnId,
      task_id: taskId,
      source,
      passage,
      occurrence,
      note,
      created_at: t,
      updated_at: t,
    },
    images,
  );
  if (keyPoints) annotation.key_points = true;
  if (sheetId) annotation.sheet_id = sheetId;
  return { annotation: r.put('annotations', id, annotation) };
}

function remove({ records: r }: OpContext, request: Doc): Doc {
  const id = requireText(request, 'id');
  if (!r.db.get('SELECT 1 FROM annotations WHERE id = ?', id)) throw new OperationError('unknown_annotation', id);
  r.db.run('DELETE FROM annotations WHERE id = ?', id);
  return { deleted: id };
}

export const OPERATIONS: Operations = {
  'annotations.list': { read: true, run: listAnnotations },
  'annotations.save': { run: save },
  'annotations.delete': { run: remove },
};
