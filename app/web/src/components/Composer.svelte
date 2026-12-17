<script lang="ts">
  import Icon from './Icon.svelte';
  import { ArrowUp, X } from 'lucide';
  import type { Snippet } from 'svelte';
  import { t } from '../lib/i18n.svelte';

  /**
   * Today's writing box (web/src/components/Composer.svelte) with what a lesson request needs: where it goes (`header`),
   * the text and the send button in one frame. A plain text area stands in for the CodeMirror editor; images, files,
   * the math preview and quotes come with their lanes.
   */
  let {
    id,
    value,
    onvalue,
    label,
    placeholder,
    submitLabel,
    onsubmit,
    disabled = false,
    allowEmpty = false,
    header,
    onclose,
    closeLabel,
    rows = 2,
  }: {
    id?: string;
    value: string;
    onvalue: (value: string) => void;
    label: string;
    placeholder: string;
    submitLabel: string;
    onsubmit: () => void;
    disabled?: boolean;
    allowEmpty?: boolean;
    header?: Snippet;
    onclose?: () => void;
    closeLabel?: string;
    rows?: number;
  } = $props();

  const ready = $derived(!disabled && (allowEmpty || value.trim() !== ''));

  function send() {
    if (ready) onsubmit();
  }

  function keydown(event: KeyboardEvent) {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      send();
    }
  }
</script>

<form
  class="composer"
  aria-label={label}
  onsubmit={(event) => {
    event.preventDefault();
    send();
  }}
>
  {#if header || onclose}
    <div class="head">
      <div class="target">{@render header?.()}</div>
      {#if onclose}
        <button type="button" class="icon btn btn-quiet btn-small btn-round" onclick={onclose} aria-label={closeLabel} title={closeLabel}>
          <Icon icon={X} size={16} />
        </button>
      {/if}
    </div>
  {/if}
  <textarea
    class="field"
    {id}
    {rows}
    {placeholder}
    aria-label={label}
    {value}
    oninput={(event) => onvalue(event.currentTarget.value)}
    onkeydown={keydown}
  ></textarea>
  <div class="bar">
    <span class="keys">{t("Enter to send, Shift+Enter for a new line")}</span>
    <button class="btn btn-small btn-primary btn-round send" type="submit" disabled={!ready} aria-label={submitLabel} title={submitLabel}>
      <Icon icon={ArrowUp} size={16} />
    </button>
  </div>
</form>

<style>
  .composer {
    animation: enter-fade var(--settle) var(--ease-out);
    display: grid;
    min-width: 0;
    border: 1px solid var(--rule-strong);
    border-radius: var(--radius-l);
    background: var(--raised);
    box-shadow: var(--shadow-field);
    transition: border-color var(--quick) var(--ease-out), box-shadow var(--quick) var(--ease-out);
  }

  .composer:hover {
    border-color: var(--pencil);
  }

  .composer:focus-within {
    border-color: var(--accent);
    box-shadow: var(--field-ring), var(--shadow-field);
  }

  .head,
  .bar {
    user-select: none;
  }

  .head {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    min-width: 0;
    padding: 0.45rem 0.45rem 0 0.8rem;
    font-size: var(--step--1);
    color: var(--pencil);
  }

  .target {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  /* As the editor's theme sets it (web/src/lib/editor.ts). */
  .field {
    display: block;
    width: 100%;
    max-height: 18rem;
    padding: 0.9rem;
    border: 0;
    background: transparent;
    color: var(--ink);
    font-family: var(--sans);
    font-size: var(--step-0);
    line-height: 1.5;
    resize: none;
    field-sizing: content;
    min-height: 3em;
  }

  .field:focus {
    outline: none;
    box-shadow: none;
  }

  .field::placeholder {
    color: var(--pencil);
    opacity: 0.75;
  }

  .bar {
    container: composer-bar / inline-size;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem 0.35rem;
    padding: 0.5rem 0.65rem 0.6rem;
    background: var(--sheet);
    border-top: 1px solid var(--rule);
    border-radius: 0 0 var(--radius-l) var(--radius-l);
  }

  .keys {
    margin-left: auto;
    padding-inline: 0.25rem;
    font-size: var(--step--1);
    color: var(--pencil);
    opacity: 0;
    transition: opacity var(--quick) var(--ease-out);
  }

  @container composer-bar (max-width: 40rem) {
    .keys {
      display: none;
    }

    .keys + :global(*) {
      margin-left: auto;
    }
  }

  .composer:focus-within .keys {
    opacity: 1;
  }

  .send {
    flex: none;
  }
</style>
