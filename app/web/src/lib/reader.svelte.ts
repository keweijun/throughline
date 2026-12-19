// The side panel and the reader (today's store: panel*, source*, openSource, sourceView), over the new server's routes.
// A source location's view is fetched once (revisions never change). The source list reads the live copy's sources and
// source_revisions; which sections use each document comes from GET /sources, since coverage and links are bodies.
import { site } from './base';
import { live } from './live.svelte';
import { t } from './i18n.svelte';
import { pref } from './storage';

/** A cited source location. */
export type Ref = { source_id: string; revision: string; unit_id: string; detail?: string };
export type AnnotationSource = Ref & { label?: string; page?: number };
export type SourceView = Ref & {
  title: string;
  kind: string;
  /** The file name of the document this one was converted from, such as a slide deck exported to PDF. */
  converted_from: string | null;
  text?: string;
  /** The text is Codex's reading of the page (clean, with formulas in LaTeX), not text extracted from the PDF. */
  reading?: boolean;
  /** How a page's text was made, in courses built before page readings: `visually_reviewed_transcription` was checked
   * against the page image. */
  text_origin?: string;
  locator?: { page?: number; line?: number };
  verification: string;
  stale: boolean;
  image_url: string | null;
  /** Width over height of the page, for a picture of it to keep its place while it loads. */
  aspect?: number | null;
  pdf_url: string | null;
  /** A PDF's page count. */
  pages: number | null;
  render_message: string | null;
  document: { id: string; text: string }[] | null;
};
export type PanelTab = 'questions' | 'source' | 'notes';

/** A registered source as the live copy holds it, with its current revision's reading counts. */
export type SourceRow = { id: string; path: string; revision: string | null; status: string; converted_from: { path: string; revision: string } | null };
export type RevisionRow = { source_id: string; revision: string; path: string; status: string; pages: number; pages_read: number; problem_pages: number };

const DEFAULT_PANEL = 400;

function storedWidth(): number {
  try {
    const value = Number(pref.get('panel-width'));
    if (value >= 320) return value;
  } catch {
    // no storage: the default applies
  }
  return DEFAULT_PANEL;
}

class Reader {
  /** Whether the learner left the side panel open; `panelShown` says whether it is on screen. */
  panelOpen = $state(false);
  panelTab = $state<PanelTab>('source');
  panelWidth = $state(storedWidth());
  source = $state<SourceView | null>(null);
  /** The page of a PDF source the reader shows, which scrolling there changes; null for other sources. */
  sourcePage = $state<number | null>(null);
  sourceLoading = $state(false);
  /** The list of every source, shown over the open one. */
  sourceList = $state(false);
  /** Set by the page when the learner's error toast should show a message. */
  onError: (message: string) => void = () => {};
  /** Bookmarks of source pages and lines: annotations, which are lane A's notes. Until that lane sets this, the reader
   * offers no bookmark button. */
  bookmarks = $state<{ find(sectionId: string, ref: AnnotationSource): unknown; toggle(sectionId: string, ref: AnnotationSource): void } | null>(null);
  /** Sends a request to Studio with where it came from (set by Studio once it is on the page). */
  studio = $state<((request: string, origin: { label: string; text: string }) => void) | null>(null);
  /** The side panel's views that are on the page: lane A adds 'questions' and 'notes' when it ports them. */
  tabs = $state<PanelTab[]>(['source']);
  /** Open side questions, for the rail's badge (lane A). */
  openQuestions = $state(0);
  /** Whether Studio is on screen: in Studio only Source opens beside it; Questions and Notes return to Learn. */
  inStudio: () => boolean = () => false;
  leaveStudio: () => void = () => {};
  #widthChosen = storedWidth() !== DEFAULT_PANEL;
  #sources = new Map<string, Promise<SourceView>>();
  #sourceRequest = 0;

  /** Opens a view of the side panel. */
  openPanel(tab: PanelTab) {
    if (tab !== 'source') this.leaveStudio();
    this.panelTab = tab;
    this.panelOpen = true;
  }

  get panelShown() {
    return this.panelOpen && (!this.inStudio() || this.panelTab === 'source');
  }

  /** Sets the panel width; a width the learner chose is kept for later visits unless `save` defers that. */
  resizePanel(width: number, chosen = true, save = chosen) {
    this.panelWidth = Math.round(Math.min(Math.max(width, 320), window.innerWidth * 0.62));
    if (!chosen) return;
    this.#widthChosen = true;
    if (save) this.savePanelWidth();
  }

  savePanelWidth() {
    try {
      pref.set('panel-width', String(this.panelWidth));
    } catch {
      // The width still applies for this visit.
    }
  }

  /** A course URL for the open course. */
  url(path: string) {
    return site(`/api/courses/${encodeURIComponent(live.key ?? '')}${path}`);
  }

  /** Source revisions never change, so each location is fetched once. */
  sourceView(ref: Ref): Promise<SourceView> {
    const key = `${ref.source_id}/${ref.revision}/${ref.unit_id}`;
    let view = this.#sources.get(key);
    if (!view) {
      view = fetch(this.url(`/sources/${ref.source_id}/${ref.revision}/${encodeURIComponent(ref.unit_id)}`)).then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error?.message ?? t('Request failed ({status})', { status: response.status }));
        return data as SourceView;
      });
      view.catch(() => this.#sources.delete(key));
      this.#sources.set(key, view);
    }
    return view;
  }

  /** Opens a source location in the Source view; `restoring` loads it there without opening the panel or reporting a
   * source that is gone. */
  async openSource(ref: Ref, { restoring = false } = {}) {
    const request = ++this.#sourceRequest;
    if (!restoring) {
      this.openPanel('source');
      this.sourceList = false;
    }
    this.sourceLoading = true;
    try {
      const view = await this.sourceView(ref);
      if (request !== this.#sourceRequest) return;
      this.source = view;
      // A page of a PDF needs room; widen once unless the learner has chosen a width.
      if (view.pdf_url && !this.#widthChosen) this.resizePanel(Math.max(this.panelWidth, window.innerWidth * 0.42), false);
    } catch (e) {
      if (request !== this.#sourceRequest) return;
      this.source = null;
      if (!restoring) this.onError((e as Error).message);
    } finally {
      if (request === this.#sourceRequest) this.sourceLoading = false;
    }
  }

  // ---- the live copy's sources ----

  get sources(): SourceRow[] {
    return [...live.rows('sources').values()] as unknown as SourceRow[];
  }

  /** Changes whenever the plan may have: a section or chapter row changed, or the plan's head (route, coverage count is
   * not live, but every plan write touches sections.updated_at). */
  get planVersion(): string {
    let latest = 0;
    for (const row of live.rows('sections').values()) latest = Math.max(latest, Number(row.updated_at) || 0);
    return `${latest}:${live.rows('sections').size}:${live.rows('chapters').size}`;
  }

  revision(sourceId: string, revision: string | null): RevisionRow | undefined {
    return revision ? (live.get('source_revisions', sourceId, revision) as unknown as RevisionRow | undefined) : undefined;
  }
}

export const reader = new Reader();
