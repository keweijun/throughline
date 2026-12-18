<script lang="ts">
  import { host } from '../lib/host.svelte';
  import { ArchiveIcon, GoIcon, RenameIcon } from '../lib/menu-icons';
  import { t } from '../lib/i18n.svelte';
  import { ago } from '../lib/format';
  import { studio } from '../lib/studio.svelte';
  import { course as app } from '../lib/course.svelte';
  import { contextMenu, type MenuSpec } from '../lib/menu.svelte';

  /**
   * The course's Studio chats beside Studio, as Codex lists its threads: a new chat, then each chat by its title, with
   * a dot while Codex works in it and when it was last used. The open chat is marked; picking one opens it in Studio.
   */
  let now = $state(Date.now());
  $effect(() => {
    const clock = setInterval(() => (now = Date.now()), 60_000);
    return () => clearInterval(clock);
  });

  const when = (seconds: number | null) => ago(seconds, now);

  // A chat's menu (ADR 0031): rename it in place, or archive it, as Codex does with its threads. A chat just begun has
  // nothing to rename until Codex lists it.
  let renaming = $state<string | null>(null);
  let name = $state('');

  async function change(action: () => Promise<void>) {
    try {
      await action();
    } catch (error) {
      app.error = error instanceof Error ? error.message : String(error);
    }
  }

  function startRename(id: string) {
    renaming = id;
    name = studio.label(id);
    requestAnimationFrame(() => (document.getElementById(`chat-rename-${id}`) as HTMLInputElement | null)?.select());
  }

  async function rename(id: string) {
    if (renaming !== id) return;
    renaming = null;
    if (name.trim() && name.trim() !== studio.label(id)) await change(() => studio.rename(id, name.trim()));
  }

  const chatMenu = (id: string): MenuSpec | null =>
    studio.threads.some((thread) => thread.id === id)
      ? {
          label: t('Actions for {chat}', { chat: studio.label(id) }),
          items: [
            { label: t('Open'), icon: GoIcon, run: () => id !== studio.threadId && void studio.open(id) },
            { label: t('Rename'), icon: RenameIcon, run: () => startRename(id) },
            { label: t('Archive'), icon: ArchiveIcon, run: () => void change(() => studio.archive(id)) },
          ],
        }
      : null;

  // A chat just begun is listed before the list knows it.
  const listed = $derived(
    studio.threadId && !studio.thread
      ? [{ id: studio.threadId, name: '', preview: '', updated_at: Date.now() / 1000, running: studio.running }, ...studio.threads]
      : studio.threads,
  );
</script>

<!-- No chats yet: the section waits until there is one, as the chat on screen is the new one. -->
{#if listed.length}
<section class="chats" aria-labelledby="studio-chats-title">
  <div class="head">
    <h2 id="studio-chats-title">{t('Chats')}</h2>
    {#if host.offer.learn}<button class="btn btn-quiet btn-small" disabled={!studio.threadId} onclick={() => studio.newThread()}>{t('New chat')}</button>{/if}
  </div>
  <ul>
      {#each listed as thread (thread.id)}
        <li>
          {#if renaming === thread.id}
            <input
              type="text"
              id="chat-rename-{thread.id}"
              class="rename"
              aria-label={t('Chat name')}
              maxlength="200"
              bind:value={name}
              onblur={() => void rename(thread.id)}
              onkeydown={(event) => {
                if (event.key === 'Enter') (event.preventDefault(), void rename(thread.id));
                else if (event.key === 'Escape') (event.stopPropagation(), (renaming = null));
              }}
            />
          {:else}
          <button class="chat" aria-current={thread.id === studio.threadId ? 'true' : undefined} onclick={() => thread.id !== studio.threadId && void studio.open(thread.id)} use:contextMenu={() => chatMenu(thread.id)}>
            <span class="name">{studio.label(thread.id)}</span>
            {#if thread.running || studio.working.includes(thread.id)}
              <span class="live-dot" title={t('Codex is working')} aria-label={t('Codex is working')}></span>
            {:else}
              <span class="when">{when(thread.updated_at)}</span>
            {/if}
          </button>
          {/if}
        </li>
      {/each}
    </ul>
</section>
{/if}

<style>
  .chats {
    display: grid;
    gap: 0.6rem;
    align-content: start;
  }

  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }

  /* A label for the list, not a heading that competes with the course's title. */
  h2 {
    font-size: var(--step--1);
    font-weight: 600;
    letter-spacing: 0.02em;
    color: var(--pencil);
  }

  /* Long lists scroll on their own, so how the learner is taught stays in reach below. */
  ul {
    display: grid;
    /* A title may wrap, but the time stays in view. */
    grid-template-columns: minmax(0, 1fr);
    gap: 0.1rem;
    max-height: 18rem;
    margin: 0;
    padding: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    list-style: none;
  }

  li {
    animation: enter-fade var(--settle) var(--ease-out);
  }

  .chat {
    display: flex;
    align-items: baseline;
    gap: 0.5rem;
    width: 100%;
    padding: 0.6rem 0.55rem;
    border: 0;
    border-radius: var(--radius);
    background: none;
    color: var(--ink-soft);
    font: inherit;
    font-size: var(--step--1);
    text-align: left;
    cursor: pointer;
  }

  .chat:hover {
    background: var(--raised);
    color: var(--ink);
  }

  .chat[aria-current='true'] {
    background: var(--accent-wash);
    color: var(--ink);
    font-weight: 600;
  }

  .rename {
    width: 100%;
    padding: 0.3rem 0.5rem;
    font-size: var(--step--1);
  }

  .name {
    flex: 1;
    min-width: 0;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    overflow-wrap: anywhere;
  }

  .when {
    flex: none;
    font-size: var(--step--2);
    font-weight: 400;
    color: var(--pencil);
  }
</style>
