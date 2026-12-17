// Today's formatting helpers (web/src/lib/format.ts), the part this page uses so far.
import { locale, t } from './i18n.svelte';

/** How long ago a time in seconds was, as a list of chats or sessions says it: "5 min. ago", "yesterday", "3 days ago". */
export function ago(seconds: number | null | undefined, now = Date.now()) {
  if (!seconds) return '';
  const minutes = Math.round((seconds * 1000 - now) / 60_000);
  const format = new Intl.RelativeTimeFormat(locale.language, { numeric: 'auto', style: 'narrow' });
  // "this minute" reads oddly in a list; under a minute is just now.
  if (minutes > -1) return t('just now');
  if (Math.abs(minutes) < 60) return format.format(minutes, 'minute');
  if (Math.abs(minutes) < 60 * 24) return format.format(Math.round(minutes / 60), 'hour');
  return format.format(Math.round(minutes / (60 * 24)), 'day');
}
