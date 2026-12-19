// One-time hints the learner has seen (today's store: seen, loadSeen, markSeen; ADR 0017), saved per learner by the
// host at /api/seen. Null until loaded, so no hint flashes up; a host without the list shows none.
import { api } from './api';

class Seen {
  list = $state<string[] | null>(null);
  #asked = false;

  load() {
    if (this.#asked) return;
    this.#asked = true;
    api.get<{ seen: string[] }>('/api/seen').then(
      (answer) => (this.list = Array.isArray(answer.seen) ? answer.seen : null),
      () => {
        // Without the list no hint shows; nothing else depends on it.
      },
    );
  }

  /** Marks a hint seen, when it is dismissed or the learner does what it describes. */
  mark(key: string) {
    if (!this.list || this.list.includes(key)) return;
    this.list = [...this.list, key];
    api.post('/api/seen', { id: key }).catch(() => {});
  }
}

export const seen = new Seen();
