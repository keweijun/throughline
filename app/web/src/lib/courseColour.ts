// A course's own colour (ADR 0027): one of these inks, a light-theme and a dark-theme shade, all of one lightness so
// covers stay calm side by side. Never use these as control colours.
export const INKS: [string, string][] = [
  ['#35589c', '#92b6ff'], // blue
  ['#257367', '#79d0bd'], // green
  ['#935229', '#f2b184'], // orange
  ['#725099', '#cbb0f7'], // purple
  ['#984563', '#f0a3bf'], // rose
  ['#326a82', '#87cae7'], // teal
  ['#9a3f36', '#f2a497'], // brick
  ['#5f6b25', '#c3d07a'], // olive
  ['#4a4ea8', '#aab0fb'], // indigo
  ['#8a6416', '#e8c26e'], // amber
];

/** The ink picked from a title alone: the same on every device. Used where the library has not given the course one. */
export function inkFromTitle(title: string): number {
  const name = title.normalize('NFKC').toLowerCase().trim();
  return Array.from(name).reduce((slot, c) => (slot + c.codePointAt(0)!) % 6, 0);
}

/** A course's colour as CSS: the ink the library gave it, else the one its title picks. */
export function courseColour(title: string, ink?: number | null) {
  const [dark, bright] = INKS[typeof ink === 'number' && INKS[ink] ? ink : inkFromTitle(title)];
  return `light-dark(${dark}, ${bright})`;
}
