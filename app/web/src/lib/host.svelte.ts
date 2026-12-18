// What the page offers and where a host adds its own parts (the seam "what the page offers", spec: One app, two
// deployments). Locally everything is offered and no slot is filled. A host with many accounts sets them before it
// mounts the page: the server's offer arrives with the session, and the slots are components the host supplies.
//
// - `offer.learn` false is read-only: the page hides every control that changes the course (the server refuses them
//   anyway) and mounts nothing that would start a turn.
// - `offer.library` false hides the library and the local course switcher.
// - `offer.studio` false hides Studio's place, hand-offs to it and its introduction.
// - Slots are mounted where named: `rail` inside the app sidebar in place of the course list, `barStart` and `barEnd` in
//   the course bar, `banner` above the reading sheet, `turnFailure` in place of a failed turn's error (it receives the
//   turn and decides whether to show itself; it returns nothing when the error is not one it knows).
// - `events.screen(place)` is called whenever the place on screen changes, `events.track(name, detail)` at the
//   moments a host may record (`handoff`: a request sent to Studio; `suggestion`: a suggested course change taken or
//   dismissed); `openCourse(key)` replaces switching courses by address.
// - `studio` says how a host runs Studio: `hosted` when the host runs the agent itself (in a sandbox), so there is no
//   access or model to choose and no Codex chat to open instead, and a hand-off runs in one click. `reword` gives the
//   host's own wording for a catalog message (one that names Codex), by key and language.
import type { Component } from 'svelte';

export type Offer = { library: boolean; learn: boolean; studio?: boolean };

export type Slots = {
  rail?: Component<{ expanded: boolean; expand: () => void }>;
  barStart?: Component;
  barEnd?: Component;
  banner?: Component;
  turnFailure?: Component<{ turn: { id: string; error: string | null; status: string; started_at: number } }>;
};

class Host {
  offer = $state<Offer>({ library: true, learn: true, studio: true });
  /** The product's name in the sidebar's brand and its label; the app's own when empty. */
  name = $state('');
  /** The interface keeps the language the person chose instead of following each course's. */
  keepsLanguage = false;
  /** Where the page opens once the course is loaded, for a host that links into a course (a section or chapter id,
   * or `studio`); returning nothing opens at the learner's position. */
  startAt: ((course: { route: string[]; chapters: string[]; titles: Record<string, string>; latestLesson: string | null }) => { section?: string; chapter?: string; studio?: boolean } | null) | null = null;
  slots = $state.raw<Slots>({});
  events: { screen?: (place: string) => void; track?: (name: string, detail: Record<string, unknown>) => void } = {};
  /** How the host runs Studio. `text` shows a chat's text the host's way: what the learner sent (`said`, without
   * transport markers the host adds), the agent's message (`agent`, with its item id) and a turn's error (`error`).
   * A hosted Studio's message waiting for a free agent is an agent message whose id starts `line-`: no "Working…"
   * under it. */
  studio: { hosted: boolean; text?: (kind: 'said' | 'agent' | 'error', text: string, id?: string) => string } = { hosted: false };
  reword: ((key: string, language: string) => string | undefined) | null = null;
  openCourse: ((key: string) => void) | null = null;
}

export const host = new Host();
