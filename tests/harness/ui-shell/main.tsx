/**
 * ui-shell dev harness. Serve from the repo root (`npx vite --port 5181`) and open
 * /tests/harness/ui-shell/index.html?screen=projects
 *
 * Query parameters:
 *   screen   projects | settings | onboarding | shortcuts | studio | splash | fatal   (default projects)
 *   section  settings section to deep-link (connection, models, providers, learning, storage, about)
 *   empty=1  no projects          offline=1  offline         update=1  update waiting
 *   runs=1   two builds running   toasts=1   sample toasts    nokey=1   no API key yet
 *   claude=1 running inside the Claude app (account mode)    prompt=1  Android/desktop install prompt
 *   standalone=1 installed app    inbox=0    no pending shortcuts
 */
import '@fontsource-variable/space-grotesk';
import '../../../src/styles/tokens.css';
import '../../../src/styles/base.css';
import '../../../src/ui/kit/kit.css';
import { render } from 'preact';
import { actions } from '../../../src/app/actions';
import { DEFAULT_SETTINGS } from '../../../src/app/defaults';
import {
  appError,
  appReady,
  connectionState,
  inClaudeApp,
  installPrompt,
  isStandalone,
  models,
  modelsState,
  online,
  projectList,
  route,
  runs,
  settings,
  storageInfo,
  updateReady,
  type Route,
} from '../../../src/app/state';
import { App } from '../../../src/app';
import { KNOWN_MODELS } from '../../../src/claude';
import { FAKE_ANTHROPIC_KEY, FAKE_OPENAI_KEY, fixtureProjects, fixtureRuns } from './fixtures';
import { installFakes } from './fakes';

const q = new URLSearchParams(location.search);
const flag = (name: string) => q.get(name) === '1';
const screen = q.get('screen') ?? 'projects';

installFakes({ pendingShortcuts: q.get('inbox') !== '0' });

// ── environment
inClaudeApp.value = flag('claude');
isStandalone.value = flag('standalone');
online.value = !flag('offline');
updateReady.value = flag('update');
if (flag('prompt')) installPrompt.value = new Event('beforeinstallprompt');
storageInfo.value = { persistent: true, used: 18_400_000, quota: 2_400_000_000, persisted: false };

// ── settings & connection
const noKey = flag('nokey') || screen === 'onboarding';
settings.value = {
  ...DEFAULT_SETTINGS,
  onboarded: screen !== 'onboarding',
  connection: inClaudeApp.value ? { mode: 'claude-app' } : noKey ? { mode: 'api' } : { mode: 'api', apiKey: FAKE_ANTHROPIC_KEY },
  providers: { ...DEFAULT_SETTINGS.providers, keys: noKey ? {} : { openai: FAKE_OPENAI_KEY } },
};
connectionState.value = inClaudeApp.value
  ? { mode: 'claude-app', status: 'ok', message: 'Using your Claude account.' }
  : noKey
    ? { mode: 'api', status: 'missing', message: 'Add your Anthropic API key in Settings to start creating.' }
    : { mode: 'api', status: 'ok', message: `Connected. ${KNOWN_MODELS.length} models available.` };
models.value = KNOWN_MODELS;
modelsState.value = noKey ? { status: 'ready', source: 'known' } : { status: 'ready', source: 'api', fetchedAt: Date.now() - 5 * 60_000 };

// ── content
projectList.value = flag('empty') ? [] : fixtureProjects();
if (flag('runs')) runs.value = fixtureRuns();

// ── route
const routes: Record<string, Route> = {
  projects: { name: 'projects' },
  onboarding: { name: 'onboarding' },
  shortcuts: { name: 'shortcuts' },
  studio: { name: 'studio', projectId: 'p-neon' },
  settings: { name: 'settings', section: (q.get('section') as Extract<Route, { name: 'settings' }>['section']) ?? undefined },
};
route.value = routes[screen] ?? routes.projects;

if (screen === 'fatal') {
  appError.value = "CodeVid couldn't start: The database could not be opened (QuotaExceededError). Reload the page to try again.";
} else if (screen !== 'splash') {
  appReady.value = true;
}

render(<App />, document.getElementById('app')!);

if (flag('toasts')) {
  setTimeout(() => {
    actions.toast('Duplicated as “Neon earbuds teaser copy”.', 'success', { action: { label: 'Open', run: () => undefined }, timeoutMs: 600_000 });
    actions.toast("The build of “Firefly fox platformer” failed: the preview crashed. Check your API key in Settings.", 'error', { timeoutMs: 600_000 });
  }, 300);
}
