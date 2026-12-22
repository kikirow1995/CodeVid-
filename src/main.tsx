/** App entry: global styles, render, init. */
import { render } from 'preact';
import '@fontsource-variable/space-grotesk';
import './styles/tokens.css';
import './styles/base.css';
import './ui/kit/kit.css';
import { App } from './app';
import { keepDrafts } from './ui/keep-drafts';
import { startApp } from './ui/shell/boot';

const root = document.getElementById('app')!;
root.textContent = ''; // the static splash of index.html
keepDrafts({ keepRoute: __ARTIFACT_BUILD__ });
render(<App />, root);
// actions.init() (app-core) loads settings/projects and wires services; failures surface on the fatal screen.
void startApp();
