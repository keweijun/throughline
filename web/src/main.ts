import '@fontsource-variable/source-serif-4/opsz.css';
import '@fontsource-variable/source-serif-4/opsz-italic.css';
import 'katex/dist/katex.min.css';
import '@fontsource-variable/dm-sans/opsz.css';
import './app.css';
import './system.css';
import './folio.css';
import './relay.css';
import { mount } from 'svelte';
import App from './App.svelte';
import { copyFormulasAsTex } from './lib/selection';

try {
  const theme = localStorage.getItem('theme');
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
  const reading = localStorage.getItem('reading');
  if (reading === 'small' || reading === 'large' || reading === 'larger') document.documentElement.dataset.reading = reading;
} catch {
  // Storage can be unavailable in private windows; the system theme still applies.
}

document.addEventListener('copy', copyFormulasAsTex);
mount(App,{ target: document.getElementById('app')! });
