<script lang="ts">
  import { CloseIcon, GoIcon, ReturnIcon } from '../lib/menu-icons';
  import { tick } from 'svelte';
  import { markdown } from '../lib/markdown';
  import { locale, t } from '../lib/i18n.svelte';
  import { api, newId } from '../lib/api';
  import { app } from '../lib/store.svelte';
  import { panelCoversLesson } from '../lib/media';
  import { stageScroll } from '../lib/stage';
  import { questionTurnIds } from '../lib/format';
  import { groupBySection, narrows, scopeCounts, type PanelScope as Scope } from '../lib/panel';

  import Composer from './Composer.svelte';
  import PanelGroups from './PanelGroups.svelte';
  import PanelScope from './PanelScope.svelte';
  import QuestionThread from './QuestionThread.svelte';
  import type { Question } from '../lib/types';
  import { contextMenu, type MenuSpec } from '../lib/menu.svelte';

  let pause = $state(false);
  let busy = $state(false);

  // Oldest first, like a conversation: a new question appears just above the box it was typed in.
  const questions = $derived([...(app.state?.questions ?? [])].sort((a, b) => (a.created_at ?? app.turn(a.turn_id)?.started_at ?? 0) - (b.created_at ?? app.turn(b.turn_id)?.started_at ?? 0)));
  const currentLesson = $derived(app.lessons(app.currentId).at(-1));

  // Questions and Notes narrow and search their lists the same way.
  let scope = $state<Scope>('section');
  let scopeChosen = false;
  let search = $state('');
  // One thread is open at a time, so the list stays a list and the open question stays pinned above its answers. The
  // store holds it, so a reload reopens it (lib/screen.ts).
  const sectionOf = (q: Question) => q.anchor?.concept_id ?? q.restore_point?.concept_id;
  const counts = $derived(scopeCounts(questions, sectionOf));
  // Until the learner picks a scope, show the narrowest one that has something in it.
  $effect(() => {
    if (!scopeChosen) scope = counts.section ? 'section' : counts.chapter ? 'chapter' : 'all';
  });
  const turnsOf = (q: Question) => questionTurnIds(q).map((id) => app.turn(id));
  // A question needs the learner while it is answered, waits on a choice, or has an unfinished foundation supplement, which blocks moving on.
  const active = (q: Question) => {
    const supplement = app.turn(q.supplement_turn_id);
    return q.status === 'suggested' || questionTurnIds(q).some((id) => app.isRunning(id)) || (!!supplement && supplement.status !== 'completed');
  };
  // A question just asked or needing the learner opens by itself once.
  const autoOpened = new Set<string>();
  $effect(() => {
    for (const q of questions) {
      if (autoOpened.has(q.id) || !active(q)) continue;
      autoOpened.add(q.id);
      app.openQuestion = q.id;
    }
  });
  const words = $derived(search.toLowerCase().split(/\s+/).filter(Boolean));
  const matches = (q: Question) => {
    const text = [q.question, q.selection, ...(q.replies ?? []).map((r) => r.question), ...turnsOf(q).map((x) => x?.text ?? '')].join(' ').toLowerCase();
    return words.every((w) => text.includes(w));
  };
  const groups = $derived(groupBySection(questions.filter(matches), scope, sectionOf));
  const shown = $derived(groups.flatMap((g) => g.items));

  // Opening a thread from elsewhere (a margin marker, a saved explanation) must find it whatever the filters say.
  $effect(() => {
    const id = app.focusThread;
    if (!id) return;
    const target = questions.find((q) => q.id === id);
    if (!target) return;
    if (!shown.includes(target)) {
      search = '';
      if (sectionOf(target) !== app.viewingId) {
        scope = 'all';
        scopeChosen = true;
      }
    }
  });

  // The box at the bottom follows up on the open thread, or asks a new question when none is open. A thread that came
  // with a shared course takes no follow-ups (ADR 0020), so with one open the box asks a new question.
  const thread = $derived(questions.find((q) => q.id === app.openQuestion && !q.from_sender));
  // A passage chosen in a lesson starts a new question; one chosen in an answer follows up on that answer's thread.
  $effect(() => {
    const quote = app.quote;
    if (quote) app.openQuestion = quote.questionId ?? null;
  });
  const quote = $derived(app.quote && (app.quote.questionId ?? null) === (thread?.id ?? null) ? app.quote : null);
  // A passage from an exercise belongs to the exercise's section, wherever the exercise was shown.
  const section = $derived(quote?.conceptId ?? app.viewingId);

  function setOpen(q: Question, value: boolean) {
    if (value) app.openQuestion = q.id;
    else if (app.openQuestion === q.id) app.openQuestion = null;
    // A quote waits for the box it was taken for; switching threads leaves it behind.
    if (app.quote && (app.quote.questionId ?? null) !== app.openQuestion) app.quote = null;
  }

  // Leaving a thread goes back to the list, at the question just left: a long answer may have scrolled the rest away.
  async function closeThread() {
    const target = thread;
    if (!target) return;
    setOpen(target, false);
    await tick();
    document.getElementById(`thread-${target.id}`)?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }

  const draftKey = $derived(thread ? `followup:${thread.id}` : 'question');
  const draft = $derived(app.drafts.get(draftKey));
  const images = $derived(app.drafts.images(draftKey));
  // A follow-up waits until every earlier answer in its thread has finished.
  const canReply = $derived(!thread || (
    app.turn(thread.turn_id)?.status === 'completed'
    && [thread.supplement_turn_id, ...(thread.replies ?? []).map((r) => r.turn_id)].every((id) => !id || app.turn(id)?.status === 'completed')
  ));

  async function send() {
    if (busy) return;
    busy = true;
    const text = draft;
    const attached = images;
    const key = draftKey;
    const target = thread;
    const id = newId();
    const withImages = attached.length ? { images: attached } : {};
    const result = await app.act(() => target
      ? api.post(`/api/questions/${encodeURIComponent(target.id)}/replies`, { id, question: text, selection: quote?.text ?? '', ...withImages })
      : api.post('/api/questions', {
          id,
          question: text,
          ...withImages,
          selection: quote ? (quote.source ? `${quote.text}\n(${quote.source})` : quote.text) : '',
          selected_turn_id: quote?.turnId ?? null,
          selected_task_id: quote?.taskId ?? null,
          main_turn_id: currentLesson?.id ?? null,
          anchor: { scroll_y: quote?.scrollY ?? stageScroll(), concept_id: section },
          pause,
        }),
    );
    busy = false;
    if (!result) return;
    if (app.drafts.get(key) === text) app.drafts.set(key, '');
    if (JSON.stringify(app.drafts.images(key)) === JSON.stringify(attached)) app.drafts.setImages(key, []);
    if (quote) app.quote = null;
    if (!target) {
      pause = false;
      app.openQuestion = id;
      app.focusThread = id;
    }
  }

  // Returning restores reading inside the section the question was asked from; once the route moves on there is nothing to return to.
  const canReturn = $derived(!!thread && thread.restore_point?.concept_id === app.currentId);

  async function backToLesson(target: Question | undefined = thread) {
    if (busy || !target) return;
    busy = true;
    const result = await app.act(() => api.post(`/api/questions/${encodeURIComponent(target.id)}/return`));
    busy = false;
    if (!result) return;
    if (panelCoversLesson()) app.panelOpen = false;
    await app.returnTo(target);
  }

  // A question's menu (ADR 0031), on its heading: open or close it, and go back to where it was asked while that is
  // still the current section. Its answers are reading, so they keep the browser's menu.
  function questionMenu(q: Question, event: MouseEvent): MenuSpec | null {
    if ((event.target as Element | null)?.closest(`#thread-body-${CSS.escape(q.id)}`)) return null;
    const opened = app.openQuestion === q.id;
    return {
      label: q.question,
      items: [
        { label: opened ? t("Close") : t("Open"), icon: opened ? CloseIcon : GoIcon, run: () => setOpen(q, !opened) },
        !q.from_sender && q.restore_point?.concept_id === app.currentId && { label: t("Back to the passage"), icon: ReturnIcon, run: () => void backToLesson(q), disabled: busy },
      ],
    };
  }
</script>

<section id="branch-panel" class="panel-view" aria-labelledby="questions-title">
  <header class="panel-head">
    <div class="panel-bar"><h2 id="questions-title">{t("Questions")}</h2></div>
    <!-- How to ask is said until there is a question; the filter shows once it would change the list. -->
    {#if !questions.length}
      <p class="panel-intro">{t("Select a sentence or formula in a lesson, an exercise or the source reader to ask about it. The lesson keeps going unless you pause it.")}</p>
    {/if}
    {#if narrows(counts)}
      <PanelScope bind:scope {counts} label={t("Show questions from")} onchoose={() => (scopeChosen = true)} />
    {/if}
    {#if questions.length > 4}
      <div class="panel-tools">
        <input type="search" bind:value={search} aria-label={t("Search questions")} placeholder={t("Search questions and answers…")} />
      </div>
    {/if}
  </header>

  <div class="panel-list">
    {#snippet thread_(q: Question)}
      <div use:contextMenu={(event) => questionMenu(q, event)}>
        <QuestionThread question={q} bind:open={() => app.openQuestion === q.id, (value) => setOpen(q, value)} />
      </div>
    {/snippet}
    <PanelGroups
      {groups}
      {scope}
      key={(q) => q.id}
      item={thread_}
      empty={words.length ? t("No questions match your search.") : !questions.length ? t("No questions yet.") : scope === 'chapter' ? t("No questions in this chapter yet.") : t("No questions in this section yet.")}
    />
  </div>

  {#snippet target()}
    {#if thread}
      <span aria-hidden="true">↳</span> {t("Follow-up")} · <span class="target-title" use:markdown={{ passage: false, language: locale.language, text: thread.question }}></span>
    {:else}
      {t("New question")}{#if section} · {app.concept(section)?.title}{/if}
    {/if}
  {/snippet}
  {#snippet tools()}
    {#if !thread && app.runningLesson}
      <button type="button" class="toggle" aria-pressed={pause} onclick={() => (pause = !pause)} title={t("Pause the lesson while I ask")}>
        <span class="mark" aria-hidden="true">{pause ? '❚❚' : '▶'}</span>{pause ? t("Lesson pauses") : t("Lesson keeps going")}
      </button>
    {/if}
  {/snippet}
  <div class="panel-foot">
    <!-- Ways out of an open thread stay in view however long its answers are, and whether or not the box is resting. -->
    {#if thread}
      <div class="foot-nav">
        {#if canReturn}
          <button type="button" class="btn btn-quiet btn-small btn-flush back" disabled={busy} onclick={() => backToLesson()}>
            ← {thread.selection && (thread.selected_turn_id || thread.selected_task_id) ? t("Back to the passage") : t("Return to the lesson")}
          </button>
        {/if}
        <button type="button" class="btn btn-quiet btn-small all" onclick={closeThread}>
          <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 6h12M4 10h12M4 14h12" /></svg>
          {t("All questions")}
        </button>
      </div>
    {/if}
    <Composer
      id="question-input"
      value={draft}
      onvalue={(value) => app.drafts.set(draftKey, value)}
      label={thread ? t("Follow-up question") : t("Side question")}
      placeholder={thread ? t("Ask a follow-up about this…") : quote ? t("What would you like explained about this passage?") : t("What would you like explained?")}
      submitLabel={thread ? t("Send follow-up") : t("Ask")}
      disabled={busy || !canReply}
      onsubmit={send}
      header={target}
      onclose={thread ? closeThread : undefined}
      closeLabel={t("Ask a new question instead")}
      quote={quote ? { text: quote.text, source: thread ? undefined : quote.source, id: thread ? undefined : 'branch-selection' } : null}
      onremovequote={() => (app.quote = null)}
      compact
      imagesKey={draftKey}
      {tools}
    />
  </div>
</section>

<style>
  /* Whether the lesson keeps being written while the teacher answers: a switch on how the question is sent. */
  .toggle {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    min-height: 1.9rem;
    padding: 0.15rem 0.6rem;
    border: 1px solid var(--rule);
    border-radius: 999px;
    background: none;
    color: var(--pencil);
    font-size: var(--step--1);
    cursor: pointer;
  }

  .toggle:hover {
    border-color: var(--pencil);
  }

  .toggle[aria-pressed='true'] {
    border-color: var(--caution);
    background: var(--caution-wash);
    color: var(--caution);
    font-weight: 600;
  }

  .mark {
    font-size: 0.6rem;
    letter-spacing: -0.05em;
  }

  .foot-nav {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.2rem 0.75rem;
  }

  .back {
    color: var(--accent);
  }

  .all {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    /* Lines its text up with the box's right edge, as the flush button beside it does on the left. */
    margin: 0 -0.6rem 0 auto;
  }

  .target-title {
    font-weight: 600;
    color: var(--ink-soft);
  }

  .target-title :global(p) {
    display: inline;
  }
</style>
