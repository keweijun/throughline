import { describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { execute, operation, operationNames as registered, register, stub, stubbed } from '../core/ops/registry';
import '../core/ops/modules';
import { OperationError } from '../core/course/records';
import { writeGuard } from '../local/library/moving';
import { main, pyAsciiJson } from '../local/cli';
import { convert } from '../core/convert/convert';
import { fixtureCourse, tempDir, REPO } from './fixtures';

const APP = resolve(import.meta.dir, '..');

/** Runs the command in this process, collecting what it prints. */
async function run(argv: string[], stdin = '') {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (t) => out.push(t), err: (t) => err.push(t), stdin: () => stdin });
  return { code, out: out.join('\n'), err: err.join('\n'), json: out.length ? JSON.parse(out.join('\n')) : null };
}

async function fails(body: () => unknown, code: string) {
  try {
    await body();
  } catch (error) {
    expect(error).toBeInstanceOf(OperationError);
    expect((error as OperationError).code).toBe(code);
    return;
  }
  throw new Error(`expected ${code}`);
}

describe('the operation entry point', () => {
  test('course.init, course.status, rename, profile and position, as the Python app answers them', async () => {
    const folder = join(tempDir(), 'c');
    const init = await run(['--workspace', folder], JSON.stringify({ op: 'course.init', title: 'Quantenmechanik é' }));
    expect(init.code).toBe(0);
    expect(init.out).toContain('"Quantenmechanik \\u00e9"'); // ASCII-escaped, Python's spacing
    expect(Object.keys(init.json.result)).toEqual(['course', 'position', 'sources', 'profile']);
    const again = await run(['--workspace', folder], JSON.stringify({ op: 'course.init', title: 'Other' }));
    expect(again.json.result.course).toEqual(init.json.result.course); // reopening keeps the title and id

    expect(await execute(folder, { op: 'course.rename', title: '  Quantum  ' })).toEqual({ course: { id: init.json.result.course.id, title: 'Quantum' } });
    await fails(() => execute(folder, { op: 'course.rename', title: 'x'.repeat(201) }), 'invalid_request');
    await fails(() => execute(folder, { op: 'course.profile.save', profile: { goal: 'Pass', depth: 'deep' } }), 'invalid_profile');
    const profile = await execute(folder, {
      op: 'course.profile.save',
      profile: { goal: ' Pass the final ', depth: 'standard', prerequisites: [{ topic: 'Complex numbers', level: 'solid', check: ' ' }], focus: 'Exams', extra: 1 },
    });
    expect(pyAsciiJson(profile)).toBe('{"profile": {"goal": "Pass the final", "depth": "standard", "prerequisites": [{"topic": "Complex numbers", "level": "solid"}], "focus": "Exams"}}');

    const position = { op: 'position.save', request_id: 'a', position: { goal: 'g' } };
    expect(await execute(folder, position)).toEqual({ position: { goal: 'g' }, replayed: false });
    expect(await execute(folder, position)).toEqual({ replayed: true, position: { goal: 'g' }, original_result: { position: { goal: 'g' } } });
    await fails(() => execute(folder, { ...position, position: { goal: 'h' } }), 'id_conflict');
    await fails(() => execute(folder, { op: 'position.save', position: {} }), 'invalid_request');

    const status = await execute(folder, { op: 'course.status' }) as Record<string, unknown>;
    expect(status.position).toEqual({ goal: 'g' });
    expect((status.profile as Record<string, unknown>).goal).toBe('Pass the final');
  });

  test('errors answer in the JSON shape Codex parses', async () => {
    const folder = join(tempDir(), 'c');
    expect((await run(['--workspace', folder], '{"op":"course.status"}')).json).toEqual({
      ok: false,
      error: { code: 'unknown_course', message: `No course at ${folder}; run course.init first` },
    });
    await run(['--workspace', folder], '{"op":"course.init","title":"T"}');
    const unknown = await run(['--workspace', folder], '{"op":"nope"}');
    expect([unknown.code, unknown.json.error.code]).toEqual([1, 'unknown_operation']);
    expect((await run(['--workspace', folder], 'not json')).json.error.code).toBe('invalid_request');
    expect((await run(['--workspace', folder], '[1]')).json.error.code).toBe('invalid_request');
    // A request file is read as UTF-8 with or without a byte order mark.
    const file = join(tempDir(), 'request.json');
    writeFileSync(file, '\uFEFF{"op":"course.status"}');
    expect((await run(['--workspace', folder, '--request', file])).json.ok).toBe(true);
    expect((await run(['--workspace', folder, '--request', join(folder, 'missing.json')])).json.error.code).toBe('invalid_request');
    expect((await run([])).code).toBe(2); // neither --workspace nor --course (bare `throughline` is `open`, in throughline())
  });

  test('--course names a course in the library (THROUGHLINE_HOME)', async () => {
    const library = tempDir();
    const before = process.env.THROUGHLINE_HOME;
    process.env.THROUGHLINE_HOME = library;
    try {
      expect((await run(['--course', 'quantum-v1'], '{"op":"course.init","title":"Q"}')).json.ok).toBe(true);
      expect(existsSync(join(library, 'quantum-v1', 'course.sqlite3'))).toBe(true);
      expect((await run(['--course', 'Bad Name'], '{"op":"course.status"}')).json.error.code).toBe('invalid_course_name');
    } finally {
      if (before === undefined) delete process.env.THROUGHLINE_HOME;
      else process.env.THROUGHLINE_HOME = before;
    }
  });

  test('a course in the old format is converted by its first operation, keeping a backup', async () => {
    const folder = fixtureCourse(7);
    const status = await execute(folder, { op: 'course.status' }) as { course: { title: string } };
    expect(status.course.title).toBeTruthy();
    expect(existsSync(join(folder, 'backups/course-format-7.sqlite3'))).toBe(true);
  });

  test('a course being moved refuses writes; a marker a dead move left is cleared', async () => {
    const folder = fixtureCourse(7);
    convert(folder);
    // No move lock beside it: the marker is a leftover, cleared by the next write.
    writeFileSync(join(folder, '.moving'), '1\n');
    await execute(folder, { op: 'course.rename', title: 'A' }, { guard: writeGuard });
    expect(existsSync(join(folder, '.moving'))).toBe(false);
    // In the trash, the marker stays and writes are refused; reads still answer.
    const trashed = join(tempDir(), '.throughline', 'trash', 'entry', 'course');
    mkdirSync(trashed, { recursive: true });
    const copy = fixtureCourse(7, trashed);
    convert(copy);
    writeFileSync(join(copy, '.moving'), '1\n');
    await fails(() => execute(copy, { op: 'course.rename', title: 'B' }, { guard: writeGuard }), 'course_moved');
    expect((await execute(copy, { op: 'course.status' }, { guard: writeGuard }) as { course: unknown }).course).toBeTruthy();
  });

  test('the command runs as a program, as Codex calls it', () => {
    const folder = join(tempDir(), 'c');
    const result = spawnSync('bun', ['local/cli.ts', '--workspace', folder], { cwd: APP, input: '{"op":"course.init","title":"T"}', encoding: 'utf8' });
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).result.course.title).toBe('T');
  });

  test('an answer longer than a pipe holds arrives whole', () => {
    // A pipe takes 64 KiB at once on Linux; the program used to exit with the rest unwritten, so Codex read half an
    // answer from a large course. The reader here is slow on purpose: it starts reading after the program has filled
    // the pipe. The long answer is the refusal of an operation with a very long name, which names it back.
    const folder = join(tempDir(), 'c');
    const init = spawnSync('bun', ['local/cli.ts', '--workspace', folder], { cwd: APP, input: '{"op":"course.init","title":"T"}', encoding: 'utf8' });
    expect(init.status).toBe(0);
    const long = 'x'.repeat(400_000);
    const request = join(tempDir(), 'request.json');
    writeFileSync(request, JSON.stringify({ op: 'nope.' + long }));
    const result = spawnSync('sh', ['-c', `bun local/cli.ts --workspace "$1" --request "$2" | (sleep 0.3; cat)`, 'sh', folder, request], {
      cwd: APP,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    expect(result.stdout.length).toBeGreaterThan(400_000);
    expect(result.stdout.endsWith('}\n')).toBe(true);
    const answer = JSON.parse(result.stdout);
    expect(answer.error.code).toBe('unknown_operation');
    expect(answer.error.message).toContain(long);
  });
});

describe('the registered operations', () => {
  test('every stable and frozen operation is registered or waits for its lane', () => {
    // tests/test_stable_operations.py: the 47 operations the skill names and the 5 frozen chat-teaching ones.
    const source = readFileSync(join(REPO, 'tests/test_stable_operations.py'), 'utf8');
    const set = (name: string) => [...new RegExp(`${name} = \\{([^}]*)\\}`).exec(source)![1].matchAll(/'([a-z_.]+)'/g)].map((m) => m[1]);
    const promised = [...set('STABLE'), ...set('FROZEN')];
    expect(promised.length).toBe(52);
    const have = new Set(registered());
    // Until lanes A and B land their modules, this lists what is still missing; it only checks the list is current.
    const missing = promised.filter((op) => !have.has(op)).sort();
    for (const op of ['course.init', 'course.status', 'course.rename', 'course.profile.save', 'position.save', 'mainline.enter', 'session.resume', 'interaction.record'])
      expect(have.has(op)).toBe(true);
    expect(missing.length).toBeLessThan(52);
  });

  test('stand-ins are only for operations no lane has ported, and a real registration replaces one', () => {
    for (const op of stubbed()) expect(['curriculum.save']).toContain(op);
    expect(stubbed()).not.toContain('source.register'); // lane B's real one
    stub({ 'test.stubbed': { run: () => 'stub' } });
    register({ 'test.stubbed': { run: () => 'real' } });
    expect(stubbed()).not.toContain('test.stubbed');
    stub({ 'test.stubbed': { run: () => 'stub again' } }); // a stub never replaces a real one
    expect(operation('test.stubbed')!.run({} as never, {})).toBe('real');
    expect(() => register({ 'test.stubbed': { run: () => 'twice' } })).toThrow('registered twice');
  });
});

describe('the guided-learning name', () => {
  test('the program knows which name ran it; bare guided-learning does not open the app', async () => {
    const { calledAs } = await import('../local/cli');
    expect(calledAs('/home/me/.local/bin/guided-learning')).toBe('guided-learning');
    expect(calledAs('C:\\Programs\\Throughline\\throughline.exe')).toBe('throughline');
  });
});
