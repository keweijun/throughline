// Titles survive distribution as a class course, renaming a folder and starting another copy.
// Pick a pair from the same six inks on every device. Never use these as control colours.
const inks = [
  ['#35589c', '#92b6ff'], ['#257367', '#79d0bd'], ['#935229', '#f2b184'],
  ['#725099', '#cbb0f7'], ['#984563', '#f0a3bf'], ['#326a82', '#87cae7'],
];

export function courseColour(title: string) {
  const name = title.normalize('NFKC').toLowerCase().trim();
  const index = Array.from(name).reduce((slot, c) => (slot + c.codePointAt(0)!) % inks.length, 0);
  const [ink, bright] = inks[index];
  return `light-dark(${ink}, ${bright})`;
}
