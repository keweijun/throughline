// Course memory operations (throughline/memory.py, ADR 0010): view, prompt, save, delete, confirm, note, consolidate,
// consolidations, request, requests and answer. The shared logic lives in core/course/memory.ts so the lesson flow and
// other modules use the same implementation.

import {
  memoryAnswer,
  memoryConfirm,
  memoryConsolidate,
  memoryConsolidations,
  memoryDelete,
  memoryForPrompt,
  memoryNote,
  memoryRequest,
  memoryRequests,
  memorySave,
  memoryView,
} from '../course/memory';
import { requireText } from '../course/operations';
import type { Operations } from './registry';

export const OPERATIONS: Operations = {
  'memory.consolidate': { run: ({ records, plan }, request) => memoryConsolidate(records, plan, request) },
  'memory.consolidations': { read: true, run: ({ records }) => memoryConsolidations(records) },
  'memory.view': { read: true, run: ({ records }) => memoryView(records) },
  'memory.save': { run: ({ records, plan }, request) => memorySave(records, plan, request) },
  'memory.delete': { run: ({ records }, request) => memoryDelete(records, request) },
  'memory.confirm': { run: ({ records }, request) => memoryConfirm(records, request) },
  'memory.note': {
    run: ({ records, plan }, request) =>
      memoryNote(
        records,
        plan,
        requireText(request, 'turn_id'),
        requireText(request, 'concept_id'),
        'interaction_ids' in request ? request.interaction_ids : [],
        request.note,
      ),
  },
  'memory.prompt': { read: true, run: ({ records }) => ({ memory: memoryForPrompt(records) }) },
  'memory.request': { run: ({ records, plan }, request) => memoryRequest(records, plan, request) },
  'memory.requests': { read: true, run: ({ records }) => memoryRequests(records) },
  'memory.answer': { run: ({ records }, request) => memoryAnswer(records, request) },
};
