/** OWNER: UI shell agent (A7). App entry: global styles, render, init. */
import { render } from 'preact';
import '@fontsource-variable/space-grotesk';
import './styles/tokens.css';
import './styles/base.css';
import './ui/kit/kit.css';
import { App } from './app';
import { startApp } from './ui/shell/boot';

render(<App />, document.getElementById('app')!);
// actions.init() (app-core) loads settings/projects and wires services; failures surface on the fatal screen.
void startApp();
