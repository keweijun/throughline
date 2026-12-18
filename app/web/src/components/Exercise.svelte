<script lang="ts">
  import { AnotherIcon, LaterIcon, SkipIcon } from '../lib/menu-icons';
  import Icon from './Icon.svelte';
  import { Ellipsis, Pencil } from 'lucide';
  import { locale, t, diagnostic, type MessageKey } from '../lib/i18n.svelte';
  import { course } from '../lib/course.svelte';
  import { learning, type PracticeJobRow, type SkipReason, type Task } from '../lib/learning.svelte';
  import { reader } from '../lib/reader.svelte';
  import { drafts } from '../lib/drafts.svelte';
  import { seen } from '../lib/seen.svelte';
  import { host } from '../lib/host.svelte';
  import { markdown, labelFor } from '../lib/markdown';
  import { passage } from '../lib/passage.svelte';
  import { evidenceLabel, helpLabels, partLabels, partStatuses, solved as isSolved } from '../lib/format';
  import AttachedImages from './AttachedImages.svelte';
  import SuggestedMemory from './SuggestedMemory.svelte';
  import Composer from './Composer.svelte';
  import { contextMenu, menu, type MenuSpec } from '../lib/menu.svelte';
  import TurnControls from './TurnControls.svelte';

  const PYTHON_ANSWER = 'python-answer';
  type PythonAnswer = { exercise: string; text: string };
  type HomeworkExercise = { question?: string; part_of?: string; other_parts?: { question: string; concept_id?: string }[] };

  let { task, number, showSection = false }: { task: Task; number?: number; showSection?: boolean } = $props();

  const mine = $derived(learning.annotations.filter((a) => a.task_id === task.id));
  const noted = $derived(mine.filter((a) => a.note));

  // The answer is kept as a draft, so it survives moving to another section and back.
  const draftKey = $derived(`exercise:${task.id}`);
  const answer = $derived(drafts.get(draftKey));
  const setAnswer = (value: string) => drafts.set(draftKey, value);
  // Attached images are uploaded at once and kept, by name, beside the draft (Composer).
  const images = $derived(drafts.images(draftKey));
  const setImages = (value: string[]) => drafts.setImages(draftKey, value);

  // A question about the exercise has its own draft: asking is never assessed (ADR 0011).
  const askKey = $derived(`exercise-ask:${task.id}`);
  const question = $derived(drafts.get(askKey));
  const questionImages = $derived(drafts.images(askKey));
  // The exercise has one writing box: it answers, or, after "Ask about this", asks about the exercise.
  let asking = $state(false);
  let busy = $state(false);
  let confirmSolution = $state(false);
  // A solved exercise folds its answer box away until the learner chooses to answer again; a draft keeps it open.
  let reopened = $state(false);
  // The newest feedback opens by itself; a reply the learner folded or unfolded stays that way while they answer again.
  let unfolded = $state<Record<number, boolean>>({});
  let confirmSkip = $state(false);
  // Setting the exercise aside (another like it, later, skip) is rarer than help, so it waits in the exercise's menu,
  // from the … in its header or a right-click on it (ADR 0031).
  const menuKey = $derived(`exercise:${task.id}`);
  const inputId = $derived(`exercise-input-${task.id}`);

  function toggleAsking() {
    asking = !asking;
    requestAnimationFrame(() => document.getElementById(inputId)?.focus());
  }

  const isRunning = (id: string) => course.turn(id)?.status === 'running';
  const jobs = $derived(learning.jobs.filter((j) => j.exercise_id === task.id));
  const running = $derived(jobs.find((j) => isRunning(j.id)));
  const runningTurn = $derived(course.turn(running?.id));
  const working = $derived(!!runningTurn);
  // Preferences suggested in feedback on this exercise; one suggested from repeated skips is asked in Practice.
  const suggestions = $derived(learning.suggestedBy(jobs.map((j) => j.id)));
  const latestJob = $derived([...jobs].sort((a, b) => (course.turn(a.id)?.started_at ?? 0) - (course.turn(b.id)?.started_at ?? 0)).at(-1));
  const latestTurn = $derived(latestJob ? course.turn(latestJob.id) : undefined);
  // A request the learner stopped is withdrawn, not failed: what was sent is back in the box.
  const failedJob = $derived(latestJob && !latestJob.withdrawn_at && (latestJob.error || (latestTurn && ['failed', 'interrupted', 'paused'].includes(latestTurn.status))) ? latestJob : undefined);
  const submittedJob = $derived(latestJob?.action === 'assess' && (!latestJob.processed || latestJob.error) ? latestJob : undefined);
  const submittedAnswer = $derived(submittedJob ? learning.jobAnswer(submittedJob.id) : '');
  const submittedImages = $derived(submittedJob ? learning.jobImages(submittedJob.id) : []);
  const submittedQuestion = $derived(latestJob?.action === 'ask' && (!latestJob.processed || latestJob.error) ? latestJob : undefined);
  const submittedQuestionText = $derived(submittedQuestion ? learning.jobQuestion(submittedQuestion.id) : '');
  const submittedQuestionImages = $derived(submittedQuestion ? learning.jobImages(submittedQuestion.id) : []);
  const lastAssessment = $derived(task.history.filter((h) => h.action === 'assess').at(-1));
  const solved = $derived(isSolved(task));
  // Parts are assessed one by one and accumulate across answers (ADR 0011).
  const parts = $derived(partStatuses(task));
  const partName = (i: number) => {
    const part = task.parts?.[i];
    return (typeof part === 'object' && part.label) || t('Part {number}', { number: i + 1 });
  };
  const partsCorrect = (statuses: string[]) => ({ correct: statuses.filter((s) => s === 'correct').length, total: statuses.length });
  const composing = $derived(!solved || reopened || answer.trim() !== '' || images.length > 0);
  const latestAssessment = $derived(task.history.map((h) => h.action).lastIndexOf('assess'));
  const helped = $derived(task.history.some((h) => h.action !== 'assess' && h.action !== 'ask'));
  // Only a section's own exercises are skipped (ADR 0011); review and quiz questions are not.
  const skippable = $derived((task.origin === 'source' || task.origin === 'self_created') && task.status !== 'skipped' && !solved);
  // Another like this writes one more exercise of the same kind next to a section exercise (ADR 0011).
  const variantable = $derived((task.origin === 'source' || task.origin === 'self_created') && task.status !== 'skipped');
  // A review or quiz question missed on some part offers Revisit: a side question going over that idea (ADR 0014).
  const missed = $derived(
    (task.origin === 'review' || task.origin === 'chapter_quiz') && !solved &&
      !!lastAssessment && (lastAssessment.parts ? lastAssessment.parts.some((p) => p === 'partly_correct' || p === 'not_yet') : lastAssessment.outcome === 'needs_work'),
  );
  const writingExercises = $derived(
    learning.jobs.some((j) => j.section_id === task.concept_id && j.action === 'generate' && !j.purpose && isRunning(j.id)),
  );
  const deferrable = $derived(task.status !== 'deferred' && task.origin !== 'review' && task.origin !== 'chapter_quiz');
  const skipReasons: Record<SkipReason, MessageKey> = {
    too_easy: 'Too easy' as MessageKey,
    too_tedious: 'Too tedious' as MessageKey,
    not_relevant: 'Not relevant' as MessageKey,
  };
  // A part split from a homework question shows the question and where its other parts are taught (ADR 0012).
  const homework = $derived(
    task.exercise
      ? (course.section(task.concept_id) as { exercises?: HomeworkExercise[] } | undefined)?.exercises?.find((e) => e.question === task.exercise && e.part_of)
      : undefined,
  );
  const titles = (ids: string[] = []) => ids.map((id) => course.section(id)?.title ?? id).join(', ');

  const setAside = $derived(host.offer.learn && composing && !working && (variantable || deferrable || skippable));
  const exerciseMenu = (): MenuSpec | null =>
    setAside
      ? {
          label: t("More actions"),
          items: [
            variantable && { label: t("Another like this"), icon: AnotherIcon, run: () => void act('variant'), disabled: busy || writingExercises },
            deferrable && { label: t("Do later"), icon: LaterIcon, run: () => void act('defer'), disabled: busy },
            skippable && { label: t("Skip"), icon: SkipIcon, run: () => ((confirmSkip = true), (confirmSolution = false)), disabled: busy, danger: true },
          ],
        }
      : null;

  const status = $derived.by(() => {
    if (task.status === 'deferred') return { label: t('Saved for later'), tone: 'caution' };
    if (task.status === 'skipped') return { label: task.skip_reason ? t('Skipped · {reason}', { reason: t(skipReasons[task.skip_reason]) }) : t('Skipped'), tone: 'plain' };
    if (lastAssessment && parts.length > 1 && !solved) return { label: t('{correct}/{total} parts correct', partsCorrect(parts)), tone: 'caution' };
    if (lastAssessment?.kind) {
      const tone = lastAssessment.kind === 'needs_work' ? 'caution' : lastAssessment.kind === 'independent' || lastAssessment.kind === 'retest_passed' ? 'good' : 'accent';
      return { label: evidenceLabel(lastAssessment.kind), tone };
    }
    return null;
  });

  async function act(action: string, body: { reason?: string } = {}) {
    if (busy) return;
    busy = true;
    confirmSolution = false;
    confirmSkip = false;
    const submitted = answer;
    const attached = images;
    const key = draftKey;
    const sent = action !== 'assess' ? body : attached.length ? { answer: submitted, images: attached } : { answer: submitted };
    const result = await learning.practice(task.id, action, sent);
    busy = false;
    // Keep anything typed or attached while the answer was being sent.
    if (result && action === 'assess' && drafts.get(key) === submitted) drafts.set(key, '');
    if (result && action === 'assess' && JSON.stringify(drafts.images(key)) === JSON.stringify(attached)) drafts.setImages(key, []);
  }

  // Stop takes back what was sent while the teacher is still replying, such as an answer sent too soon: nothing is
  // recorded, and the answer or question goes back into the box to finish, unless something was written there meanwhile.
  async function stop(job: PracticeJobRow) {
    if (busy) return;
    busy = true;
    const result = await learning.stopPractice(job.id);
    busy = false;
    if (!result || (job.action !== 'assess' && job.action !== 'ask')) return;
    const key = job.action === 'ask' ? askKey : draftKey;
    const withdrawn = result.job;
    if (!drafts.get(key).trim() && !drafts.images(key).length) {
      drafts.set(key, (job.action === 'ask' ? (withdrawn?.question ?? learning.jobQuestion(job.id)) : (withdrawn?.answer ?? learning.jobAnswer(job.id))) ?? '');
      drafts.setImages(key, withdrawn?.images ?? learning.jobImages(job.id));
    }
    asking = job.action === 'ask';
    requestAnimationFrame(() => document.getElementById(inputId)?.focus());
  }

  function restoreSubmitted() {
    setAnswer(submittedAnswer);
    setImages(submittedImages);
  }

  // A Python cell in this exercise's question adds the learner's code and its output to the answer (ADR 0013).
  let article = $state<HTMLElement>();
  $effect(() => {
    const node = article;
    if (!node) return;
    const add = (event: Event) => {
      const { exercise, text } = (event as CustomEvent<PythonAnswer>).detail;
      if (exercise !== task.id) return;
      const current = drafts.get(draftKey);
      setAnswer(current.trim() ? `${current.trimEnd()}\n\n${text}` : text);
    };
    node.addEventListener(PYTHON_ANSWER, add);
    return () => node.removeEventListener(PYTHON_ANSWER, add);
  });

  async function ask() {
    if (busy || !question.trim()) return;
    busy = true;
    const submitted = question;
    const attached = questionImages;
    const key = askKey;
    const body = attached.length ? { question: submitted, images: attached } : { question: submitted };
    const result = await learning.practice(task.id, 'ask', body);
    busy = false;
    if (!result) return;
    asking = false;
    if (drafts.get(key) === submitted) drafts.set(key, '');
    if (JSON.stringify(drafts.images(key)) === JSON.stringify(attached)) drafts.setImages(key, []);
  }
</script>

<article class="exercise card" id="exercise-{task.id}" bind:this={article} class:solved use:contextMenu={exerciseMenu} aria-label={task.session_id ? t('Question {number}', { number: number ?? 0 }) : task.origin === 'review' ? (number ? t('Review question {number}', { number }) : t("Review question")) : task.origin === 'chapter_quiz' ? (number ? t('Quiz question {number}', { number }) : t("Quiz question")) : number ? t('Exercise {number}', { number }) : t("Exercise")}>
  <header>
    <span class="label">
      {#if task.origin === 'review'}
        <!-- A drill's questions are numbered through its session, recall and written alike (ADR 0025). -->
        {task.session_id ? t('Question {number}', { number: number ?? 0 }) : number ? t('Review question {number}', { number }) : t("Review question")}
        {#if task.marks}<span class="origin">· {task.marks === 1 ? t("1 mark") : t("{count} marks", { count: task.marks })}</span>{/if}
        {#if task.tests_concept_ids?.length}<span class="origin">· {t("tests {sections}", { sections: titles(task.tests_concept_ids) })}</span>{/if}
      {:else if task.origin === 'chapter_quiz'}
        {number ? t('Quiz question {number}', { number }) : t("Quiz question")}
        {#if task.from_task_id}
          <span class="origin">· {t("earlier exercise from {section}", { section: titles(task.tests_concept_ids) })}</span>
        {:else}
          <span class="origin">· {t("tests {sections}", { sections: titles(task.tests_concept_ids) })}</span>
        {/if}
      {:else}
        {number ? t('Exercise {number}', { number }) : t("Exercise")}
        <span class="origin">· {task.origin === 'source' ? t("from the course materials") : t("written by the teacher")}</span>
      {/if}
      {#if showSection}<span class="origin">· {course.section(task.concept_id)?.title ?? task.concept_id}</span>{/if}
    </span>
    {#if noted.length}
      <button class="btn btn-quiet btn-small your-notes" onclick={() => learning.showAnnotation(noted[0].id)}>
        <span aria-hidden="true"><Icon icon={Pencil} size={12} /></span> {noted.length === 1 ? t("1 note") : t("{count} notes", { count: noted.length })}
      </button>
    {/if}
    {#if status}<span class="chip chip-{status.tone}">{status.label}</span>{/if}
    {#if setAside}
      <span class="more">
        <button
          class="btn btn-quiet btn-small btn-round more-button"
          data-menu-key={menuKey}
          aria-haspopup="menu"
          aria-expanded={menu.isOpen(menuKey)}
          aria-label={t("More actions")}
          title={t("More actions")}
          onclick={(event) => menu.toggle(exerciseMenu, event.currentTarget, menuKey, event)}
        >
          <Icon icon={Ellipsis} size={16} />
        </button>
      </span>
    {/if}
  </header>

  <div class="prose question" data-exercise={task.id} use:passage={{ section: task.concept_id, anchor: { task_id: task.id } }} use:markdown={{ passage: true, language: locale.language, text: task.question, breaks: true, refs: task.source_refs, onSource: (r) => reader.openSource(r) }}></div>
  {#if homework}
    <div class="homework">
      <p>{t('{part}, a part of {question}', { part: homework.question!, question: homework.part_of! })}</p>
      {#if homework.other_parts?.length}
        <ul aria-label={t("Other parts")}>
          {#each homework.other_parts as part}
            {@const section = part.concept_id ? course.section(part.concept_id) : undefined}
            <li>
              {part.question} ·
              {#if section}
                {t("taught in")} <button class="link" onclick={() => course.view(section.id)}>{section.title}</button>
              {:else}
                <span class="waiting">{t("waiting for a later chapter")}</span>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  {/if}
  {#if task.source_refs.length}
    <p class="refs">
      {#each task.source_refs as ref}
        <button class="citation" onclick={() => reader.openSource(ref)}>{t('View source {location}', { location: labelFor(ref) })}</button>
      {/each}
    </p>
  {/if}

  {#if lastAssessment && parts.length > 1}
    <ol class="parts" aria-label={t("Parts")}>
      {#each parts as status, i}
        <li>
          <span class="part-name">{partName(i)}</span>
          <span class="chip chip-{partLabels[status].tone}">{t(partLabels[status].label)}</span>
        </li>
      {/each}
    </ol>
  {/if}

  {#if task.history.length}
    <div class="history">
      {#each task.history as entry, i}
        {@const open = unfolded[i] ?? i === task.history.length - 1}
        <details {open}>
          <summary onclick={(event) => (event.preventDefault(), (unfolded[i] = !open))}>
            {t(helpLabels[entry.action])}{#if i !== latestAssessment || !status}{#if entry.parts && entry.parts.length > 1 && entry.outcome !== 'passed'}<span class="kind"> · {t('{correct}/{total} parts correct', partsCorrect(entry.parts))}</span>{:else if entry.kind}<span class="kind"> · {evidenceLabel(entry.kind)}</span>{/if}{/if}
          </summary>
          {#if entry.question}
            <section class="your-answer" aria-label={t("Your question")}>
              <p class="answer-label">{t("Your question")}</p>
              <div class="prose" use:markdown={{ passage: false, language: locale.language, text: entry.question, breaks: true }}></div>
              <AttachedImages images={entry.images ?? []} />
            </section>
          {/if}
          {#if entry.action !== 'ask' && (entry.answer || entry.images?.length)}
            <section class="your-answer" aria-label={t("Your answer")}>
              <p class="answer-label">{t("Your answer")}</p>
              {#if entry.answer}<div class="prose" use:markdown={{ passage: false, language: locale.language, text: entry.answer, breaks: true }}></div>{/if}
              <AttachedImages images={entry.images ?? []} />
            </section>
          {/if}
          <section class="teacher-feedback" aria-label={entry.action === 'ask' ? t("Teacher's answer") : t("Teacher feedback")}>
            <!-- The summary already names feedback and help; only an answer needs telling apart from the question above it. -->
            {#if entry.action === 'ask'}<p class="answer-label">{t("Teacher's answer")}</p>{/if}
            <div class="prose feedback" data-exercise={task.id} use:passage={{ section: task.concept_id, anchor: { task_id: task.id } }} use:markdown={{ passage: true, language: locale.language, text: entry.feedback, refs: task.source_refs, onSource: (r) => reader.openSource(r) }}></div>
          </section>
        </details>
      {/each}
    </div>
  {/if}

  <SuggestedMemory entries={suggestions} />

  {#if submittedJob}
    <section class="your-answer submitted-answer" aria-label={t("Submitted answer")}>
      <p class="answer-label">{t("Submitted answer")}</p>
      {#if submittedAnswer}<div class="prose" use:markdown={{ passage: false, language: locale.language, text: submittedAnswer, breaks: true }}></div>{/if}
      <AttachedImages images={submittedImages} />
      {#if failedJob && host.offer.learn}
        <button class="btn btn-small" onclick={restoreSubmitted}>{t("Restore submitted answer")}</button>
      {/if}
    </section>
  {/if}

  {#if submittedQuestion}
    <section class="your-answer submitted-answer" aria-label={t("Your question")}>
      <p class="answer-label">{t("Your question")}</p>
      <div class="prose" use:markdown={{ passage: false, language: locale.language, text: submittedQuestionText, breaks: true }}></div>
      <AttachedImages images={submittedQuestionImages} />
      {#if failedJob && host.offer.learn}
        <button class="btn btn-small" onclick={() => { drafts.set(askKey, submittedQuestionText); drafts.setImages(askKey, submittedQuestionImages); asking = true; }}>{t("Restore question")}</button>
      {/if}
    </section>
  {/if}

  {#if working}
    <p class="working">
      <TurnControls turn={runningTurn!} label={t("The teacher is responding")} onstop={() => stop(running!)} />
    </p>
  {:else}
    {#if failedJob}
      <p class="problem error-message">{t("The last request did not finish:")} {diagnostic(failedJob.error ?? latestTurn?.error ?? t("The response was interrupted. Please try again."))}</p>
    {/if}
    {#if host.offer.learn}
      {#if !composing && !asking}
        <div class="solved-row">
          <button class="btn btn-small" onclick={() => (reopened = true)}>{t("Answer again")}</button>
          <button class="btn btn-quiet btn-small" disabled={busy} onclick={toggleAsking}>{t("Ask about this")}</button>
          {#if variantable}
            <button class="btn btn-quiet btn-small" disabled={busy || writingExercises} onclick={() => act('variant')}>{t("Another like this")}</button>
          {/if}
        </div>
      {:else}
      {#snippet askingAbout()}{t("Question about this exercise · never graded")}{/snippet}
      <Composer
        id={inputId}
        value={asking ? question : answer}
        onvalue={(value) => drafts.set(asking ? askKey : draftKey, value)}
        label={asking ? t("Question about this exercise") : t("Exercise answer")}
        placeholder={asking ? t("What does this exercise or one of its parts mean?") : t("Your answer, or a photo of your work. $…$ for math")}
        submitLabel={asking ? t("Ask") : t("Check answer")}
        disabled={busy}
        onsubmit={() => (asking ? ask() : act('assess'))}
        header={asking ? askingAbout : undefined}
        onclose={asking ? () => (asking = false) : undefined}
        closeLabel={t("Back to answering")}
        imagesKey={asking ? askKey : draftKey}
        imagesAlone={!asking}
        rows={3}
      />
      {#if composing}
      <!-- Help toward an answer sits under the box; setting the exercise aside is a different choice, in the header's menu. -->
      <div class="help-row">
        <span class="help" role="group" aria-label={t("Help with this exercise")}>
          <span class="stuck">{t("Stuck?")}</span>
          <button class="btn btn-quiet btn-small" disabled={busy} onclick={() => (seen.mark('hint-recorded-help'), act('hint'))}>{t("Hint")}</button>
          <button class="btn btn-quiet btn-small" disabled={busy} onclick={() => (seen.mark('hint-recorded-help'), act('steps'))}>{t("Key steps")}</button>
          <button class="btn btn-quiet btn-small" disabled={busy} onclick={() => ((confirmSolution = true), (confirmSkip = false))}>{t("Full solution")}</button>
          <button class="btn btn-quiet btn-small" disabled={busy} aria-pressed={asking} onclick={toggleAsking}>{t("Ask about this")}</button>
          {#if missed}
            <button class="btn btn-quiet btn-small" onclick={() => learning.revisit(task)}>{t("Revisit")}</button>
          {/if}
        </span>
      </div>
      {/if}
      {/if}
      {#if confirmSolution}
        <div class="confirm confirmation" role="group" aria-label={t("Confirm full solution")}>
          <p>{t("After you see the solution, a correct answer to this exercise counts as solved with help, not on your own.")}</p>
          <div>
            <button class="btn btn-small" onclick={() => act('solution')}>{t("Show the solution")}</button>
            <button class="btn btn-quiet btn-small" onclick={() => (confirmSolution = false)}>{t("Keep trying")}</button>
          </div>
        </div>
      {:else if confirmSkip}
        <div class="confirm confirmation" role="group" aria-label={t("Skip this exercise")}>
          <p>{t("A skipped exercise is closed: it is not counted as open and does not come back later. Why skip it?")}</p>
          <div>
            {#each Object.entries(skipReasons) as [reason, label]}
              <button class="btn btn-small" onclick={() => act('skip', { reason })}>{t(label)}</button>
            {/each}
            <button class="btn btn-small" onclick={() => act('skip')}>{t("Skip without a reason")}</button>
            <button class="btn btn-quiet btn-small" onclick={() => (confirmSkip = false)}>{t("Cancel")}</button>
          </div>
        </div>
      {:else if helped && !solved}
        <p class="note">{t("You've had help on this one, so a correct answer will count as solved with help.")}</p>
      {/if}
    {:else if helped && !solved}
      <p class="note">{t("You've had help on this one, so a correct answer will count as solved with help.")}</p>
    {/if}
  {/if}
</article>

<style>
  .your-notes { margin-left: auto; color: var(--mine); font-weight: 600; }
  .exercise {
    animation: enter-rise var(--settle) var(--ease-out) backwards;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    --hint-margin: 0;
    gap: .75rem;
    padding: 1.25rem 1.35rem;
    background: var(--sheet);
  }

  .exercise.solved {
    background: transparent;
  }

  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }

  .label {
    font-size: var(--step--1);
    font-weight: 600;
    color: var(--ink-soft);
  }

  .origin {
    font-weight: 400;
    color: var(--pencil);
  }

  .question {
    font-size: var(--step-1);
  }

  .refs {
    margin-top: -0.4rem;
  }

  .homework {
    font-size: var(--step--1);
    color: var(--pencil);
  }

  .homework p,
  .homework ul {
    margin: 0;
  }

  .homework ul {
    padding-left: 1.2rem;
  }

  .homework .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    font: inherit;
    cursor: pointer;
  }

  .homework .link:hover {
    text-decoration: underline;
  }

  .refs .citation {
    margin-left: 0;
    font-size: var(--step--1);
  }

  .parts {
    animation: enter-fade var(--settle) var(--ease-out);
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem 1rem;
    margin: -0.2rem 0 0;
    padding: 0;
    list-style: none;
    font-size: var(--step--1);
  }

  .parts li {
    display: flex;
    align-items: center;
    gap: 0.35rem;
  }

  .part-name {
    color: var(--pencil);
  }

  .history {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.5rem;
    padding-left: 0.9rem;
    border-left: 2px solid var(--accent-wash);
  }

  summary {
    cursor: pointer;
    font-size: var(--step-0);
    font-weight: 500;
    color: var(--accent);
  }

  .kind {
    color: var(--pencil);
    font-weight: 400;
  }

  .your-answer {
    margin-top: 0.4rem;
    font-size: var(--step-0);
    color: var(--ink-soft);
    padding: 0.8rem 1rem;
    background: var(--accent-wash);
    border-left: 3px solid var(--accent);
    border-radius: var(--radius);
  }

  /* A long inline formula cannot wrap, so learner text scrolls within its block. */
  .your-answer .prose {
    overflow-x: auto;
  }

  .answer-label {
    font-weight: 600;
    color: var(--pencil);
    margin-bottom: 0.5rem;
    font-size: var(--step--1);
  }

  .teacher-feedback {
    margin-top: 1rem;
    padding: 0.5rem 0;
  }

  .feedback {
    margin-top: 0.4rem;
    font-size: var(--step-0);
  }

  .help-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.25rem 1rem;
    font-size: var(--step--1);
  }

  .help,
  .solved-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: .25rem;
  }

  .stuck {
    margin-right: 0.25rem;
    font-size: var(--step--1);
    color: var(--pencil);
  }

  .more {
    display: inline-flex;
  }

  /* The status chip and the menu sit together at the right of the header. */
  header:has(.more) .chip {
    margin-left: auto;
  }

  .solved-row {
    gap: 0.5rem;
  }

  .confirm div {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }

  .note {
    animation: enter-fade var(--settle) var(--ease-out);
    font-size: var(--step--1);
    color: var(--pencil);
  }

  .working {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }

  .working,
  .submitted-answer {
    animation: enter-rise var(--settle) var(--ease-out);
  }
</style>
