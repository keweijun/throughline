import '@fontsource-variable/source-serif-4/opsz.css';
import '@fontsource-variable/source-serif-4/opsz-italic.css';
import 'katex/dist/katex.min.css';
import '@fontsource-variable/dm-sans/opsz.css';
import './app.css';
import { mount } from 'svelte';
import App from './App.svelte';
import { copyFormulasAsTex } from './lib/selection';

document.addEventListener('copy', copyFormulasAsTex);
mount(App, { target: document.getElementById('app')! });
