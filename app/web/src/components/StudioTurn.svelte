<script lang="ts">
  import { host } from '../lib/host.svelte';
  import Icon from './Icon.svelte';
  import { Check, Image } from 'lucide';
  import { markdown, questionText, type FileLink } from '../lib/markdown';
  import StudioQuestions from './StudioQuestions.svelte';
  import { locale, t } from '../lib/i18n.svelte';
  import { course as app } from '../lib/course.svelte';
  import { reader } from '../lib/reader.svelte';
  import { innerCommand } from '../lib/command';
  import { CONTEXT, outputTail, parseReply, studio, type CommandAction, type StudioItem, type StudioTurn, type StudioUserInput } from '../lib/studio.svelte';

  /** One Studio turn as Codex draws it: the learner's message, then what Codex said and did, in order. */
  let { turn, last = false }: { turn: StudioTurn; last?: boolean } = $props();

  /** A file Codex linked: a course source opens in the reader; anything else opens on this computer, which the link
   * notes for a moment, since its window may open behind the browser. */
  async function openFile(file: FileLink, button: HTMLElement) {
    try {
      const result = await studio.openFile(file);
      if ('source' in result) return void reader.openSource(result.source);
      button.parentElement?.querySelector(`.file-note[data-for="${CSS.escape(file.path)}"]`)?.remove();
      const note = document.createElement('span');
      note.className = 'file-note';
      note.dataset.for = file.path;
      note.setAttribute('role', 'status');
      note.textContent = result.shown ? t('Shown in its folder.') : t('Opened.');
      button.after(note);
      setTimeout(() => note.remove(), 2500);
    } catch (e) {
      app.error = e instanceof Error ? e.message : String(e);
    }
  }

  type Text = Extract<StudioUserInput, { type: 'text' }>;
  type Command = Extract<StudioItem, { type: 'commandExecution' }>;
  type Changes = Extract<StudioItem, { type: 'fileChange' }>;

  /** The text of a message cut at its chips, whose spans Codex counts in UTF-8 bytes. */
  function segments(input: Text) {
    const bytes = new TextEncoder().encode(input.text);
    const decode = (from: number, to: number) => new TextDecoder().decode(bytes.slice(from, to));
    const parts: { text: string; chip: boolean }[] = [];
    let at = 0;
    for (const { byteRange } of [...(input.text_elements ?? [])].sort((a, b) => a.byteRange.start - b.byteRange.start)) {
      if (byteRange.start < at || byteRange.end > bytes.length) continue;
      parts.push({ text: decode(at, byteRange.start), chip: false }, { text: decode(byteRange.start, byteRange.end), chip: true });
      at = byteRange.end;
    }
    parts.push({ text: decode(at, bytes.length), chip: false });
    return parts.filter((p) => p.text);
  }

  const base = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

  /** What a command did in Codex's own words, from the actions it parsed: Read, Listed, Searched, or Ran. */
  function describe(item: Command) {
    const actions: CommandAction[] = item.commandActions ?? [];
    if (actions.length && actions.every((a) => a.type === 'read')) {
      return t('Read {files}', { files: actions.map((a) => (a.type === 'read' ? a.name || base(a.path) : '')).join(', ') });
    }
    if (actions.length === 1 && actions[0].type === 'listFiles') return t('Listed files in {path}', { path: actions[0].path || '.' });
    if (actions.length === 1 && actions[0].type === 'search') {
      const action = actions[0];
      return action.query ? t('Searched for {query}', { query: action.query }) : t('Searched {path}', { path: action.path || '.' });
    }
    return t('Ran {command}', { command: innerCommand(item.command) });
  }

  const failed = (item: Command) => item.status === 'failed' || item.status === 'declined' || (item.exitCode !== null && item.exitCode !== 0);

  function changeSummary(item: Changes) {
    const paths = item.changes.map((c) => base(c.path));
    return paths.length === 1 ? t('Edited {file}', { file: paths[0] }) : t('Edited {count} files', { count: paths.length });
  }

  const diffClass = (line: string) => (line.startsWith('+') && !line.startsWith('+++') ? 'add' : line.startsWith('-') && !line.startsWith('---') ? 'del' : line.startsWith('@@') ? 'hunk' : '');

  const isTool = (item: StudioItem) => ['commandExecution', 'fileChange', 'mcpToolCall', 'webSearch', 'imageView'].includes(item.type);
  const isMessage = (item: StudioItem): item is Extract<StudioItem, { type: 'agentMessage' }> => item.type === 'agentMessage';
  const running = (item: StudioItem) => (item as { status?: string }).status === 'inProgress';
  /** A command that only looked at files, which Codex counts as exploring. */
  const explores = (item: StudioItem) =>
    item.type === 'commandExecution' && !!(item as Command).commandActions?.length && (item as Command).commandActions.every((a) => a.type !== 'unknown');
  function itemFailed(item: StudioItem) {
    if (item.type === 'commandExecution') return failed(item as Command);
    const status = (item as { status?: string }).status;
    return status === 'failed' || status === 'declined' || (item.type === 'mcpToolCall' && !!(item as { error: unknown }).error);
  }

  /** What one tool call did, in Codex's words. */
  function toolLabel(item: StudioItem) {
    if (item.type === 'commandExecution') return describe(item as Command);
    if (item.type === 'fileChange') return changeSummary(item as Changes);
    if (item.type === 'mcpToolCall') {
      const call = item as Extract<StudioItem, { type: 'mcpToolCall' }>;
      return t('Used {tool} from {server}', { tool: call.tool, server: call.server });
    }
    if (item.type === 'webSearch') {
      const query = (item as { query?: string }).query;
      return query ? t('Searched the web for {query}', { query }) : t('Searched the web');
    }
    return t('Looked at {file}', { file: base((item as { path: string }).path) });
  }

  /** A folded run of tool calls named as Codex names it: what was done, in the order it was first done. */
  function groupLabel(group: StudioItem[]) {
    const counts = new Map<string, number>();
    for (const item of group) {
      const kind = explores(item) ? 'explore' : item.type;
      counts.set(kind, (counts.get(kind) ?? 0) + 1);
    }
    const parts = [...counts].map(([kind, n]) =>
      kind === 'explore' ? t('Explored files')
      : kind === 'commandExecution' ? (n === 1 ? t('Ran a command') : t('Ran commands'))
      : kind === 'fileChange' ? (n === 1 ? t('Edited a file') : t('Edited files'))
      : kind === 'mcpToolCall' ? (n === 1 ? t('Used a tool') : t('Used tools'))
      : kind === 'webSearch' ? t('Searched the web')
      : t('Looked at images'));
    if (locale.language !== 'en') return parts.join('，');
    return parts.map((part, i) => (i ? part[0].toLowerCase() + part.slice(1) : part)).join(', ');
  }

  type Row = { kind: 'item'; item: StudioItem } | { kind: 'tools'; id: string; items: StudioItem[] };

  const working = $derived(turn.status === 'inProgress');
  const asks = (item: StudioItem) => isMessage(item) && !!item.questions?.length;
  // The answer is the last message Codex marked final; in a finished turn saved without phases, its last plain message.
  // Codex marks a message that asks questions final too, yet works on after it, so that one is the answer only when the
  // turn ended with it.
  const answer = $derived.by(() => {
    const end = working ? undefined : turn.items.filter((i) => i.type !== 'reasoning').at(-1);
    const messages = turn.items.filter(isMessage).filter((m) => (asks(m) ? m === end : m.text)).reverse();
    return messages.find((m) => m.phase === 'final_answer') ?? (working ? undefined : messages.find((m) => m.phase !== 'commentary'));
  });
  // The learner's message opens the turn; the work follows in order, its consecutive tool calls folded into one row.
  // Reasoning only names what Codex is doing while it works, as in Codex.
  const leading = $derived.by(() => {
    const first = turn.items.findIndex((i) => i.type !== 'userMessage');
    return first < 0 ? turn.items : turn.items.slice(0, first);
  });
  const rows = $derived.by(() => {
    const out: Row[] = [];
    for (const item of turn.items.slice(leading.length)) {
      if (item === answer || item.type === 'reasoning' || (isMessage(item) && !item.text && !item.questions?.length)) continue;
      const previous = out.at(-1);
      if (isTool(item) && previous?.kind === 'tools') previous.items.push(item);
      else if (isTool(item)) out.push({ kind: 'tools', id: item.id, items: [item] });
      else out.push({ kind: 'item', item });
    }
    return out;
  });

  // Once the answer starts, the work before it folds behind how long it took, as Codex folds a turn; the learner can
  // open it again, and their choice holds for this turn.
  const foldable = $derived(!!answer && turn.status !== 'interrupted' && rows.some((r) => r.kind === 'tools' || r.item.type !== 'userMessage'));
  let opened = $state(false);
  const folded = $derived(foldable && !opened);

  let now = $state(Date.now());
  $effect(() => {
    if (!working) return;
    const clock = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(clock);
  });
  function duration(ms: number) {
    const seconds = Math.max(1, Math.round(ms / 1000));
    const minutes = Math.floor(seconds / 60);
    return minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
  }
  const took = $derived(
    turn.durationMs ? turn.durationMs
    : turn.startedAt && turn.completedAt ? (turn.completedAt - turn.startedAt) * 1000
    : turn.startedAt && working ? now - turn.startedAt * 1000
    : null,
  );
  const steps = $derived(rows.reduce((n, r) => n + (r.kind === 'tools' ? r.items.length : 1), 0));
  const foldLabel = $derived(
    took === null ? t('Worked through {count} steps', { count: steps })
    : working ? t('Working for {time}', { time: duration(took) })
    : t('Worked for {time}', { time: duration(took) }),
  );

  // While Codex works, the heading of its newest reasoning says what it is thinking about, as Codex shows it.
  const thinking = $derived.by(() => {
    const summary = ([...turn.items].reverse().find((i) => i.type === 'reasoning') as Extract<StudioItem, { type: 'reasoning' }> | undefined)?.summary ?? [];
    const text = summary.filter(Boolean).at(-1) ?? '';
    const heading = [...text.matchAll(/\*\*([^*\n]+)\*\*|^#+\s+(.+)$/gm)].at(-1);
    return heading ? (heading[1] ?? heading[2]).trim() : '';
  });

  // Output is drawn only while its fold is open, so a long run costs nothing until the learner looks at it.
  let shown = $state<Record<string, boolean>>({});
  const toggle = (id: string) => (event: Event) => (shown[id] = (event.currentTarget as HTMLDetailsElement).open);
</script>

{#snippet said(item: StudioItem)}
  {@const content = (item as Extract<StudioItem, { type: 'userMessage' }>).content}
  <div class="user">
    {#each content as input, i (i)}
      {#if input.type === 'text' && input.text.startsWith(CONTEXT)}
        {@const origin = host.studio.text?.('said', input.text.slice(CONTEXT.length)) ?? input.text.slice(CONTEXT.length)}
        <span class="origin" title={origin}>{origin}</span>
      {:else if input.type === 'text' && parseReply(input.text)}
        {@const replies = parseReply(input.text) ?? []}
        <!-- Answers to Codex's questions, sent in the form Codex reads, shown as what the learner answered; more than a
             couple fold, so they do not push the work that follows out of view. -->
        {#snippet answers()}
          <dl class="replies">
            {#each replies as reply (reply.questionItemId)}<dt use:questionText={reply.question}></dt><dd use:questionText={reply.answer}></dd>{/each}
          </dl>
        {/snippet}
        {#if replies.length > 2}
          <details class="answered"><summary>{t('Answered {count} questions', { count: replies.length })}</summary>{@render answers()}</details>
        {:else}
          {@render answers()}
        {/if}
      {:else if input.type === 'text'}
        <p class="said">{#each segments(input) as part, j (j)}{#if part.chip}<span class="token">{part.text}</span>{:else}{host.studio.text?.('said', part.text) ?? part.text}{/if}{/each}</p>
      {:else if input.type === 'localImage'}
        <span class="attachment"><Icon icon={Image} size={16} /> {base(input.path)}</span>
      {:else if input.type === 'mention' && !content.some((c) => c.type === 'text' && c.text.includes(input.name))}
        <span class="attachment">@{input.name}</span>
      {/if}
    {/each}
  </div>
{/snippet}

{#snippet tool(item: StudioItem)}
  {#if item.type === 'commandExecution'}
    {@const command = item as Command}
    <details class="tool" class:failed={failed(command)} ontoggle={toggle(item.id)}>
      <summary>
        <span class="dot" class:live-dot={command.status === 'inProgress'} aria-hidden="true"></span>
        <span class="what">{describe(command)}</span>
        {#if failed(command)}<span class="badge chip-danger">{command.status === 'declined' ? t("declined") : t("failed")}</span>{/if}
      </summary>
      {#if shown[item.id]}
        <div class="output"><pre><code>$ {innerCommand(command.command)}{command.aggregatedOutput ? '\n' + outputTail(command.aggregatedOutput) : ''}</code></pre></div>
      {/if}
    </details>
  {:else if item.type === 'fileChange'}
    {@const change = item as Changes}
    <details class="tool" class:failed={itemFailed(change)} ontoggle={toggle(item.id)}>
      <summary>
        <span class="dot" class:live-dot={change.status === 'inProgress'} aria-hidden="true"></span>
        <span class="what">{changeSummary(change)}</span>
      </summary>
      {#if shown[item.id]}
        {#each change.changes as file (file.path)}
          <p class="file">{file.kind.type === 'add' ? t("New file") : file.kind.type === 'delete' ? t("Deleted") : t("Changed")} · <code>{file.path}</code></p>
          {#if file.diff}<div class="output diff"><pre><code>{#each file.diff.split('\n') as line, k (k)}<span class={diffClass(line)}>{line}{'\n'}</span>{/each}</code></pre></div>{/if}
        {/each}
      {/if}
    </details>
  {:else}
    <p class="tool line" class:failed={itemFailed(item)}><span class="dot" class:live-dot={running(item)} aria-hidden="true"></span><span class="what">{toolLabel(item)}</span></p>
  {/if}
{/snippet}

{#snippet message(item: Extract<StudioItem, { type: 'agentMessage' }>)}
  {#if item.text}
    <div class="prose said-by-codex" class:commentary={item.phase === 'commentary' && item !== answer} use:markdown={{ passage: false, language: locale.language, text: host.studio.text?.('agent', item.text, item.id) ?? item.text, streaming: working, onFile: openFile }}></div>
  {/if}
  {#if item.questions?.length}
    <StudioQuestions item={item.id} questions={item.questions} current={last} />
  {/if}
{/snippet}

{#snippet work(row: Row, live: boolean)}
  {#if row.kind === 'tools' && row.items.length === 1}
    {@render tool(row.items[0])}
  {:else if row.kind === 'tools'}
    {@const current = row.items.at(-1)!}
    <!-- Consecutive tool calls fold into one row; while Codex is still at them, the row names what it is doing now. -->
    <details class="tool group" class:failed={live ? itemFailed(current) : row.items.some(itemFailed)}>
      <summary>
        <span class="dot" class:live-dot={live && running(current)} aria-hidden="true"></span>
        <span class="what">{live ? toolLabel(current) : groupLabel(row.items)}</span>
        <span class="count badge">{row.items.length}</span>
      </summary>
      <div class="calls">
        {#each row.items as item (item.id)}{@render tool(item)}{/each}
      </div>
    </details>
  {:else if row.item.type === 'userMessage'}
    {@render said(row.item)}
  {:else if isMessage(row.item)}
    {@render message(row.item)}
  {:else if row.item.type === 'contextCompaction'}
    <p class="compacted">{t("Earlier messages were summarized to make room")}</p>
  {:else if row.item.type === 'plan'}
    <div class="prose plan-text" use:markdown={{ passage: false, language: locale.language, text: (row.item as { text: string }).text, onFile: openFile }}></div>
  {/if}
{/snippet}

<div class="turn">
  {#each leading as item (item.id)}{@render said(item)}{/each}

  {#if foldable}
    <button type="button" class="fold" aria-expanded={!folded} onclick={() => (opened = folded)}>
      <span class="chevron" class:open={!folded} aria-hidden="true"></span>{foldLabel}
    </button>
  {/if}
  {#each rows as row, i (row.kind === 'tools' ? row.id : row.item.id)}
    {#if !folded}
      {@render work(row, working && !answer && last && i === rows.length - 1)}
    {:else if row.kind === 'item' && row.item.type === 'userMessage'}
      <!-- What the learner added while Codex worked stays in view when the work folds, as in Codex. -->
      {@render said(row.item)}
    {:else if row.kind === 'item' && last && asks(row.item)}
      <!-- Questions still open stay in view too. -->
      {@render message(row.item as Extract<StudioItem, { type: 'agentMessage' }>)}
    {/if}
  {/each}

  {#if turn.plan?.length && !folded}
    <ol class="plan" aria-label={t("Codex's plan")}>
      {#each turn.plan as step, i (i)}
        <li class={step.status}><span class="box" aria-hidden="true">{#if step.status === 'completed'}<Icon icon={Check} size={12} />{:else if step.status === 'inProgress'}•{/if}</span>{step.step}</li>
      {/each}
    </ol>
  {/if}

  {#if working && last && !answer && !(host.studio.hosted && turn.items.at(-1)?.id.startsWith('line-'))}
    <p class="working" role="status"><span class="dot live-dot" aria-hidden="true"></span>{thinking || t("Working…")}</p>
  {/if}
  {#if answer}{@render message(answer)}{/if}
  {#if turn.status === 'interrupted'}
    <p class="ended">{t("Stopped")}</p>
  {:else if turn.status === 'failed' || turn.error}
    <p class="ended error" role="alert">{(turn.error?.message && (host.studio.text?.('error', turn.error.message) ?? turn.error.message)) || t("Codex could not finish this.")}</p>
  {/if}
</div>

<style>
  .turn {
    display: grid;
    gap: 0.55rem;
    min-width: 0;
  }

  .user {
    animation: enter-rise var(--settle) var(--ease-out);
    justify-self: end;
    display: grid;
    gap: 0.3rem;
    max-width: 85%;
    padding: 0.8rem 1rem;
    border-radius: var(--radius-l);
    background: var(--accent-wash);
    color: var(--ink);
    font-size: var(--step-0);
  }

  .said {
    margin: 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .answered .replies {
    margin-top: 0.5rem;
  }

  .replies {
    display: grid;
    gap: 0.15rem;
    margin: 0;
  }

  .replies dt {
    color: var(--ink-soft);
  }

  .replies dd {
    margin: 0 0 0.25rem;
    font-weight: 600;
  }

  /* A skill or file named in the learner's message, as Codex reads it: set in mono, apart from the words around it. */
  .token {
    padding: 0.02rem 0.3rem;
    border-radius: var(--radius-s);
    background: var(--raised);
    color: var(--accent);
    font-family: var(--mono);
    font-size: 0.92em;
  }

  .attachment {
    justify-self: end;
    font-size: 0.8rem;
    color: var(--ink-soft);
  }

  /* Where a hand-off came from, sent with the message. */
  .origin {
    justify-self: end;
    max-width: 100%;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font-size: 0.75rem;
    color: var(--accent);
  }

  .said-by-codex {
    animation: enter-fade var(--settle) var(--ease-out);
    font-size: 1rem;
    overflow-wrap: anywhere;
  }

  .commentary {
    color: var(--pencil);
  }

  .tool {
    animation: enter-fade var(--settle) var(--ease-out);
    min-width: 0;
    font-size: 0.8rem;
    color: var(--pencil);
  }

  .tool summary,
  .tool.line {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    min-width: 0;
    margin: 0;
    cursor: pointer;
    list-style: none;
  }

  .tool.line {
    cursor: default;
  }

  /* A call with nothing to unfold keeps the chevron's space, so every dot in a run lines up. */
  .calls > .tool.line::before {
    content: '';
    flex: none;
    width: 1.05em;
  }

  .tool summary::-webkit-details-marker {
    display: none;
  }

  .tool summary:hover .what {
    color: var(--ink-soft);
  }

  .what {
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font-family: var(--mono);
    transition: color var(--quick) var(--ease-out);
  }

  /* An opened run of tool calls scrolls in a box of its own, so a long run never pushes the answer far away. */
  .calls {
    display: grid;
    gap: 0.4rem;
    max-height: 14rem;
    overflow-y: auto;
    overscroll-behavior: contain;
    margin: 0.4rem 0 0 0.2rem;
    padding-left: 0.7rem;
    border-left: 1px solid var(--rule);
  }

  /* The work of a turn with an answer, folded behind how long it took. */
  .fold {
    justify-self: start;
    display: inline-flex;
    align-items: center;
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    font-size: 0.8rem;
    color: var(--pencil);
    cursor: pointer;
  }

  .fold:hover {
    color: var(--ink-soft);
  }

  .dot {
    flex: none;
    width: 0.45rem;
    height: 0.45rem;
    border-radius: 50%;
    background: var(--rule-strong);
    /* A call that finishes or fails settles into its colour rather than snapping from the pulse. */
    transition: background-color var(--settle) var(--ease-out);
  }

  .dot.live-dot {
    background: var(--accent);
  }

  /* Only the call that failed, not the others in its run. */
  .failed > .dot,
  .failed > summary > .dot {
    background: var(--danger);
  }

  .badge {
    flex: none;
  }

  /* Reversed, so a long output opens at its end, which is what the learner looks for, as in Codex. */
  .output {
    display: flex;
    flex-direction: column-reverse;
    margin: 0.35rem 0 0;
    padding: 0.5rem 0.6rem;
    max-height: 16rem;
    overflow: auto;
    overscroll-behavior: contain;
    border-radius: var(--radius);
    background: var(--raised);
    border: 1px solid var(--rule);
    font-size: 0.75rem;
    line-height: 1.45;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    color: var(--ink-soft);
  }

  .output pre {
    margin: 0;
    font: inherit;
    white-space: inherit;
  }

  .diff .add {
    color: var(--success, #2f7d4f);
  }

  .diff .del {
    color: var(--danger);
  }

  .diff .hunk {
    color: var(--pencil);
  }

  .file {
    margin: 0.4rem 0 0;
    overflow-wrap: anywhere;
  }

  .compacted {
    animation: enter-fade var(--settle) var(--ease-out);
    margin: 0;
    text-align: center;
    font-size: 0.75rem;
    color: var(--pencil);
  }

  .plan {
    animation: enter-fade var(--settle) var(--ease-out);
    display: grid;
    gap: 0.2rem;
    margin: 0;
    padding: 0.5rem 0.65rem;
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    list-style: none;
    font-size: 0.8rem;
    color: var(--ink-soft);
  }

  .plan li {
    display: flex;
    gap: 0.45rem;
    transition: color var(--settle) var(--ease-out);
  }

  .plan .completed {
    color: var(--pencil);
    text-decoration: line-through;
  }

  .plan .inProgress {
    color: var(--ink);
    font-weight: 600;
  }

  .box {
    display: inline-grid;
    place-items: center;
    flex: none;
    width: 0.95rem;
    height: 0.95rem;
    border: 1px solid var(--rule-strong);
    border-radius: 3px;
    font-size: 0.65rem;
    text-decoration: none;
  }

  .working,
  .ended {
    animation: enter-fade var(--settle) var(--ease-out);
    display: flex;
    align-items: center;
    gap: 0.45rem;
    margin: 0;
    font-size: 0.8rem;
    color: var(--pencil);
  }

  .ended.error {
    color: var(--danger);
  }

  .plan-text {
    animation: enter-fade var(--settle) var(--ease-out);
    font-size: var(--step--1);
  }
</style>
