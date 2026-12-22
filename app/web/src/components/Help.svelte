<script lang="ts">
  import { BookOpen, ChevronsUpDown, Files, Menu, MessagesSquare, RotateCcw, Search, Settings, Sparkles, SquarePen, X, type IconNode } from 'lucide';
  import Icon from './Icon.svelte';
  import { t, type MessageKey } from '../lib/i18n.svelte';
  import { course as app } from '../lib/course.svelte';
  import { live } from '../lib/live.svelte';
  import { showStudio } from '../lib/places.svelte';
  import { spotlight, shown } from '../lib/spotlight';
  import { lightDismiss } from '../lib/dialog';

  type Item = { icon: IconNode; title: MessageKey; text: MessageKey; key?: string } & (
    | { target: string; open?: never }
    | { open: () => void; target?: never }
  );
  type Level = { title: MessageKey; items: Item[] };

  let dialog: HTMLDialogElement | undefined = $state();
  const searchKey = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl+K';
  const studying = $derived(live.loaded && !app.libraryOpen);

  // Start with the section being read (ADR 0017). The tools beside it follow the order of the right rail.
  const courseLevels: Level[] = [
    {
      title: 'This section',
      items: [
        { icon: BookOpen, title: 'Learn', text: 'Click Continue to move on. Try the checks and exercises.', target: '#main' },
        { icon: Files, title: 'Source', text: 'Click a citation to read the page beside the lesson.', target: '#toggle-source' },
        { icon: MessagesSquare, title: 'Questions', text: 'Select a passage and choose Ask about this passage.', target: '#toggle-questions' },
        { icon: SquarePen, title: 'Notes', text: 'Select text and choose Highlight or Note.', target: '#toggle-notes' },
      ],
    },
    {
      title: 'This course',
      items: [
        { icon: Menu, title: 'Course route', text: 'Browse chapters and sections without losing your place.', target: '#route' },
        { icon: Sparkles, title: 'Studio', text: 'Ask Codex to add files, change the route or write exercises.', open: () => showStudio({ focus: true }) },
        { icon: RotateCcw, title: 'Review', text: 'Revisit key points, go over mistakes or test yourself.', target: '#open-review' },
        { icon: Search, title: 'Search', text: 'Find lessons, questions, exercises, notes and source pages.', target: '#open-search', key: searchKey },
      ],
    },
  ];

  const appLevel = $derived<Level>({
    title: 'Throughline',
    items: [
      studying
        ? { icon: ChevronsUpDown, title: 'All courses', text: 'Click the course name to switch courses or start a new one.', target: '#switch-course' }
        : { icon: BookOpen, title: 'All courses', text: 'Open a course or make a new one.', target: '#open-courses' },
      { icon: Settings, title: 'Settings', text: 'Change the language, appearance or teacher model.', target: '#open-settings' },
    ],
  });
  const levels = $derived(studying ? [...courseLevels, appLevel] : [appLevel]);

  // Offer "Show me" only for controls on screen when Help opens.
  let visible = $state<string[]>([]);
  $effect(() => {
    if (!dialog) return;
    if (app.helpOpen && !dialog.open) {
      visible = levels.flatMap((level) => level.items.flatMap(({ target }) => target && shown(target) ? [target] : []));
      dialog.showModal();
    } else if (!app.helpOpen && dialog.open) dialog.close();
  });

  // Wait for the dialog to close, so what follows is not drawn under its backdrop.
  function leave(then: () => void) {
    app.helpOpen = false;
    requestAnimationFrame(then);
  }

  const show = (item: Item) => leave(() => (item.open ? item.open() : spotlight(item.target)));
</script>

<dialog bind:this={dialog} use:lightDismiss onclose={() => (app.helpOpen = false)} aria-labelledby="help-title">
  <button class="btn btn-quiet btn-round dialog-close" onclick={() => (app.helpOpen = false)} aria-label={t('Close')}>
    <Icon icon={X} size={16} />
  </button>
  <h2 class="title-dialog" id="help-title">{t('Help')}</h2>

  {#each levels as level, i (level.title)}
    <section aria-labelledby="help-level-{i}">
      <h3 class="title-group" id="help-level-{i}">{t(level.title)}</h3>
      <ul>
        {#each level.items as item, j (item.title)}
          <li>
            <div class="name" id="help-item-{i}-{j}">
              <Icon icon={item.icon} />
              {t(item.title)}
              {#if item.key}<kbd>{item.key}</kbd>{/if}
            </div>
            <p>{t(item.text)}</p>
            {#if item.open || visible.includes(item.target)}
              <button class="btn btn-quiet btn-small" aria-describedby="help-item-{i}-{j}" onclick={() => show(item)}>
                {item.open ? t('Open') : t('Show me')}
              </button>
            {/if}
          </li>
        {/each}
      </ul>
    </section>
  {/each}

  <footer>
    {#if studying}<p>{t('Right-click a chapter, section, exercise, note, Studio chat or selected text for more options.')}</p>{/if}
    <button class="link link-strong" onclick={() => leave(() => (app.welcomeAgain = true))}>{t('Replay the introduction')}</button>
  </footer>
</dialog>

<style>
  dialog {
    --name-width: 14rem;
    width: min(calc(var(--name-width) + 36rem), calc(100vw - 2rem));
    max-height: calc(100vh - 2rem);
    padding: 1.25rem 1.75rem;
  }

  dialog:lang(zh) {
    --name-width: 10rem;
  }


  section {
    margin-top: 1rem;
  }

  h3 {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    margin-bottom: 0.25rem;
  }

  h3::after {
    content: '';
    flex: 1;
    border-top: var(--frame-border);
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    display: grid;
    grid-template-columns: var(--name-width) 1fr 5rem;
    align-items: center;
    gap: 0.75rem;
    min-height: var(--tool-size);
  }

  .name {
    display: flex;
    align-items: center;
    gap: 0.65rem;
    font-weight: 600;
  }

  li p, footer {
    font-size: var(--step--1);
    line-height: 1.5;
    color: var(--ink-soft);
  }

  li button {
    justify-self: end;
    margin-right: -0.6rem;
  }

  kbd {
    padding: 0.05rem 0.4rem;
    border: var(--field-border);
    border-bottom-width: 2px;
    border-radius: var(--radius-s);
    background: var(--raised);
    font-family: var(--mono);
    font-size: var(--step--2);
    font-weight: 400;
  }

  footer {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.5rem 1.5rem;
    margin-top: 0.75rem;
    padding-top: 1rem;
    border-top: var(--frame-border);
    color: var(--pencil);
  }

  footer p {
    flex: 1 1 24rem;
    margin: 0;
  }

  @media (max-width: 44rem) {
    li {
      grid-template-columns: 1fr auto;
      gap: 0.2rem 0.75rem;
      padding-block: 0.35rem;
    }

    li p {
      grid-row: 2;
      grid-column: 1 / -1;
      padding-left: calc(20px + 0.65rem);
    }
  }
</style>
