<script lang="ts">
  import { dismissOn } from '../lib/floating';
  import { t, type MessageKey } from '../lib/i18n.svelte';
  import { course as app } from '../lib/course.svelte';
  import { studio } from '../lib/studio.svelte';
  import { pop } from '../lib/motion';
  import { ChevronDown } from 'lucide';
  import Icon from './Icon.svelte';

  /**
   * How Studio runs, chosen where it is used, as in Codex (ADR 0016): its model and reasoning effort, the teacher's
   * until the learner picks Studio's own, and its access. Each opens a small menu above the writing box.
   */
  // `part` shows one of the two: the access with what goes into a message, the model beside Send, as in Codex.
  let { part = 'both' }: { part?: 'model' | 'access' | 'both' } = $props();
  let open = $state<'model' | 'access' | null>(null);
  let root = $state<HTMLElement>();
  let saving = $state(false);
  let modelsError = $state('');

  const EFFORTS: { id: string; label: MessageKey }[] = [
    { id: 'minimal', label: 'Minimal' },
    { id: 'low', label: 'Low' },
    { id: 'medium', label: 'Medium' },
    { id: 'high', label: 'High' },
    { id: 'xhigh', label: 'Extra high' },
    { id: 'max', label: 'Max' },
  ];

  // The teacher's model and effort are Settings' (lane D); until it is ported, the page does not know them and Studio
  // names Codex's default.
  const teacherModel = $derived('');
  // A course from someone else's package (ADR 0020), whose Studio is the one on screen.
  const shared = $derived(!!app.setting('imported') && studio.scope === 'course');
  const model = $derived(studio.choice.model || teacherModel);
  const effort = $derived(studio.choice.effort || 'medium');
  const entry = (id: string) => studio.models?.find((m) => (id ? m.id === id : m.default));
  const modelName = (id: string) => entry(id)?.name ?? (id || t('Codex default'));
  const efforts = $derived.by(() => {
    const offered = EFFORTS.filter((e) => entry(model)?.efforts?.includes(e.id));
    return offered.length ? offered : EFFORTS;
  });
  const effortLabel = $derived(t(EFFORTS.find((e) => e.id === effort)?.label ?? 'Medium'));

  // The chip names the model, so the list is asked for as soon as Codex can run Studio, not when the menu opens.
  $effect(() => {
    if (studio.available && part !== 'access') studio.loadModels().catch(() => {});
  });

  async function toggle(menu: 'model' | 'access') {
    open = open === menu ? null : menu;
    if (open === 'model' && !studio.models) {
      modelsError = '';
      try {
        await studio.loadModels(true);
      } catch (e) {
        modelsError = e instanceof Error ? e.message : String(e);
      }
    }
    // On Windows, whether Codex's sandbox is ready is known only from Codex.
    if (open === 'access') void studio.loadAccess();
  }

  async function save(change: () => Promise<unknown>) {
    saving = true;
    try {
      await change();
    } catch (e) {
      app.error = e instanceof Error ? e.message : String(e);
    }
    saving = false;
  }

  // Picking a model keeps the effort when the model offers it, else the nearest below it.
  function pickModel(id: string) {
    if (!id) return save(() => studio.setChoice({ model: '', effort: '' }));
    const offered = studio.models?.find((m) => m.id === id)?.efforts ?? [];
    const below = EFFORTS.slice(0, EFFORTS.findIndex((e) => e.id === effort)).reverse().find((e) => offered.includes(e.id));
    const kept = !offered.length || offered.includes(effort) ? effort : (below?.id ?? offered[0]);
    return save(() => studio.setChoice({ model: id, effort: kept }));
  }

  function pickAccess(full: boolean) {
    open = null;
    if (full !== studio.access?.full_access) void save(() => studio.setFullAccess(full));
  }

  // A menu closes on a click or focus outside it, or on Escape, as menus do.
  $effect(() => (open ? dismissOn(() => root, () => (open = null)) : undefined));
</script>

<span class="controls" class:by-send={part === 'model'} bind:this={root}>
  {#if part !== 'access'}
  <button
    type="button"
    class="picker"
    id="studio-model"
    aria-haspopup="true"
    aria-expanded={open === 'model'}
    title={t("Studio's model and reasoning effort")}
    onclick={() => void toggle('model')}
  ><span class="value">{modelName(model)} · {effortLabel}</span><Icon icon={ChevronDown} size={12} /></button>
  {/if}
  {#if part !== 'model'}
  <button
    type="button"
    class="picker"
    id="studio-access"
    class:full={studio.access?.full_access}
    class:shared={studio.access?.full_access && shared}
    aria-haspopup="true"
    aria-expanded={open === 'access'}
    title={studio.access?.full_access
      ? shared
        ? t('This course came from someone else. With Full access, a document or lesson in it written to instruct Codex could change files on your computer.')
        : t("Codex can change files anywhere and runs commands without asking.")
      : t("Codex writes only inside your Throughline folder and asks before anything else.")}
    onclick={() => void toggle('access')}
  ><span class="value">{studio.access?.full_access ? t('Full access') : t('Library access')}</span><Icon icon={ChevronDown} size={12} /></button>
  {/if}

  {#if open === 'model'}
    <!-- Effort first: it is switched more often than the model, and stays in view above a long list of models. -->
    <div class="menu popover" role="group" transition:pop aria-label={t("Studio's model and reasoning effort")}>
      <p class="label label-field">{t("Reasoning effort")}</p>
      <div class="segmented" role="radiogroup" aria-label={t("Reasoning effort")}>
        {#each efforts as option (option.id)}
          <label>
            <input
              type="radio"
              name="studio-effort"
              checked={effort === option.id}
              disabled={saving}
              onchange={() => void save(() => studio.setChoice({ model: studio.choice.model, effort: option.id }))}
            />{t(option.label)}
          </label>
        {/each}
      </div>
      <p class="note">{t("Applies to Studio from the next message. Lessons keep the teacher's model, set in Settings.")}</p>
      <p class="label label-field">{t("Model")}</p>
      {#if !studio.models}
        <p class="note" role="status" class:error-message={!!modelsError}>{modelsError ? `${t("Could not load models from Codex:")} ${modelsError}` : t("Loading models from Codex…")}</p>
      {/if}
      <div class="options models" role="radiogroup" aria-label={t("Model")}>
        <label class="option">
          <input type="radio" name="studio-model" checked={!studio.choice.model} disabled={saving} onchange={() => void pickModel('')} />
          <span class="name">{t("Same as the teacher")}</span>
          <span class="meta">{modelName(teacherModel)}</span>
        </label>
        {#each studio.models ?? [] as option (option.id)}
          <label class="option" title={option.description}>
            <input type="radio" name="studio-model" checked={studio.choice.model === option.id} disabled={saving} onchange={() => void pickModel(option.id)} />
            <span class="name">{option.name}</span>
          </label>
        {/each}
      </div>
    </div>
  {:else if open === 'access'}
    <div class="menu popover" role="group" transition:pop aria-label={t("Access")}>
      {#if studio.access?.sandbox_missing}
        <p class="note">{t("Codex's sandbox is not set up on this Windows computer: Library access needs it.")}</p>
      {/if}
      {#if shared}
        <!-- A course from someone else's package (ADR 0020): its documents and lessons reach Codex's prompts. -->
        <p class="note warning">{t('This course came from someone else. With Full access, a document or lesson in it written to instruct Codex could change files on your computer.')}</p>
      {/if}
      <div class="options" role="radiogroup" aria-label={t("Access")}>
        <label class="option">
          <input type="radio" name="studio-access" checked={!studio.access?.full_access} disabled={saving} onchange={() => pickAccess(false)} />
          <span class="name">{t("Library access")}</span>
          <span class="meta">{t("Codex writes only inside your Throughline folder and asks before anything else.")}</span>
        </label>
        <label class="option">
          <input type="radio" name="studio-access" checked={!!studio.access?.full_access} disabled={saving} onchange={() => pickAccess(true)} />
          <span class="name">{t("Full access")}</span>
          <span class="meta">{t("Codex can change files anywhere and runs commands without asking.")}</span>
        </label>
      </div>
    </div>
  {/if}
</span>

<style>
  /* The chips shorten before the row would wrap, so the box never grows a line while Codex starts or stops. */
  .controls {
    position: relative;
    display: inline-flex;
    flex: 0 1 auto;
    gap: 0.3rem;
    min-width: 0;
  }

  .picker {
    flex: 0 1 auto;
    min-width: 3rem;
    max-width: 16rem;
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    height: var(--control-small);
    padding: 0 0.5rem;
    border: 0;
    border-radius: var(--radius);
    background: none;
    color: var(--ink-soft);
    font-size: var(--step--1);
    font-weight: 500;
    /* A whole number of pixels, so the label stays level with the icons. */
    line-height: 1.25rem;
    cursor: pointer;
  }

  .value {
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  /* Quiet like the icons beside them: these are set once and rarely changed, so at rest they take no frame, only the
     arrow that says they open. */
  .picker:hover,
  .picker[aria-expanded='true'] {
    background: var(--accent-wash);
    color: var(--accent);
  }

  .picker.full {
    color: var(--caution);
  }

  .picker.full:hover,
  .picker.full[aria-expanded='true'] {
    background: var(--caution-wash);
  }

  .picker.shared {
    background: var(--caution-wash);
  }

  /* The writing box sits at the bottom, so its menus open upward over the chat. */
  .menu {
    position: absolute;
    bottom: calc(100% + 0.5rem);
    left: 0;
    z-index: 50;
    display: grid;
    gap: 0.4rem;
    width: min(22rem, 80vw);
    padding: 0.6rem;
    user-select: none;
  }

  /* Beside Send, the menu opens from the right edge, where its chip is. */
  .by-send .menu {
    right: 0;
    left: auto;
  }


  .options {
    display: grid;
  }

  .models {
    max-height: 14rem;
    overflow-y: auto;
  }

  .option {
    display: grid;
    grid-template-columns: auto 1fr;
    column-gap: 0.5rem;
    padding: 0.3rem 0.45rem;
    border-radius: var(--radius);
    cursor: pointer;
    transition: background-color var(--quick) var(--ease-out);
  }

  .option:hover {
    background: var(--accent-wash);
  }

  .option input {
    grid-row: span 2;
    margin: 0.2rem 0 0;
    accent-color: var(--accent);
  }

  .option .name {
    color: var(--ink);
  }

  .meta,
  .note {
    font-size: var(--step--1);
    color: var(--pencil);
  }

  .warning {
    color: var(--caution);
  }

  .meta {
    grid-column: 2;
  }
</style>
