// Keep the selected prototype through the reload when a course opens.
function design() {
  const query = new URLSearchParams(location.search).get('design');
  try {
    if (query === 'folio' || query === 'relay') sessionStorage.setItem('design', query);
    return sessionStorage.getItem('design') === 'relay' ? 'relay' : 'folio';
  } catch {
    return query === 'relay' ? 'relay' : 'folio';
  }
}

export const direction = design();
export const relay = direction === 'relay';
document.documentElement.dataset.design = direction;

// A print colour travels with the subject from the library into Studio and the margin.
export function inkFor(name: string) {
  return [...name].reduce((value, char) => (value * 31 + char.codePointAt(0)!) % 997, 0) % 8;
}
