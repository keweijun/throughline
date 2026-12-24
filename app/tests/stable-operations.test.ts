// The operations docs/stability.md promises through 1.x: named in the skill for Codex to call, or frozen chat-teaching
// ones. Removing or renaming one is a 2.0 change; a new one the skill names is added to STABLE here.
import { expect, test } from 'bun:test';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import '../core/ops/modules';
import { operationNames, stubbed } from '../core/ops/registry';
import { REPO } from './fixtures';

const STABLE = `
  annotations.delete annotations.list annotations.save concept_graph.save concept_graph.view course.init
  course.profile.save course.rename course.status cover.list cover.save curriculum.chapter.save
  curriculum.chapter.view curriculum.check curriculum.context curriculum.coverage curriculum.outline
  curriculum.save curriculum.view drill.list drill.write key_points.revise key_points.view mainline.enter
  mistakes.list memory.confirm memory.save position.save practice.add practice.list practice.retire
  practice.revise preferences.save preferences.view review.context session.resume sheet.list sheet.save
  source.figure source.read source.readings.save source.register source.render source.search stream.summaries
  widgets.list widgets.save
`.trim().split(/\s+/);
const FROZEN = ['interaction.record', 'sidequestion.open', 'sidequestion.answer', 'sidequestion.continue', 'deferred.create'];
// Named in the skill only to say they belong to the app.
const APP_ONLY = ['practice.complete', 'practice.skip'];
// Dotted names in the skill that are fields, files or programs, not operations.
const NOT_OPERATIONS = ['converted_from.revision', 'course.position.concept_id', 'position.concept_id', 'powershell.exe', 'readings.unread', 'store.db'];

test('every promised operation is still there, and none is a stub', () => {
  const there = new Set(operationNames().filter((name) => !stubbed().includes(name)));
  expect([...STABLE, ...FROZEN].filter((name) => !there.has(name))).toEqual([]);
});

test('every operation the skill names is promised', () => {
  const skill = join(REPO, 'throughline/skill');
  const files = ['SKILL.md', ...readdirSync(join(skill, 'references')).map((name) => join('references', name))].filter((name) => name.endsWith('.md'));
  const text = files.map((name) => readFileSync(join(skill, name), 'utf8')).join('\n');
  const named = [...text.matchAll(/"op": ?"([a-z_.]+)"/g), ...text.matchAll(/`([a-z_]+(?:\.[a-z_]+)+)`/g)].map((m) => m[1]);
  const known = new Set([...STABLE, ...APP_ONLY, ...NOT_OPERATIONS]);
  expect([...new Set(named)].filter((name) => !known.has(name)).sort()).toEqual([]);
});
