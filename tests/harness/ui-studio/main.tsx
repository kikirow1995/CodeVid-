/**
 * ui-studio dev harness: the Studio and Shortcuts screens with realistic fixtures, fake services and
 * fake actions. Serve the repo with `npx vite --port 5182` and open /tests/harness/ui-studio/index.html.
 *
 * URL params: screen=studio|shortcuts · scenario=running|done|empty|error|missing|locked|noconn
 *   tab=chat|code|assets|history · sheet=export|prefs|generate|console|editor|menu · export=running|done
 *   id=<shortcut id> · file=<path> · providers=some|none|all · stream=0 · theater=1
 */
import { options, render } from 'preact';
import { useEffect } from 'preact/hooks';
import '@fontsource-variable/space-grotesk';
import '../../../src/styles/tokens.css';
import '../../../src/styles/base.css';
import '../../../src/ui/kit/kit.css';
import { FolderOpen, Settings as SettingsIcon, Sparkles } from 'lucide-preact';
import { KitHost, cx } from '../../../src/ui/kit';
import { KNOWN_MODELS } from '../../../src/claude';
import { DEFAULT_SETTINGS } from '../../../src/app/defaults';
import { connectionState, currentProject, exportJobs, models, route, runs, settings, toasts, type ExportJob } from '../../../src/app/state';
import { StudioScreen } from '../../../src/ui/studio/StudioScreen';
import { ShortcutsScreen } from '../../../src/ui/shortcuts/ShortcutsScreen';
import { openExportSheet } from '../../../src/ui/studio/export/ExportSheet';
import { openConsole } from '../../../src/ui/studio/player/ConsoleSheet';
import { openFile, theater } from '../../../src/ui/studio/store';
import { openShortcutEditor } from '../../../src/ui/shortcuts/ShortcutEditor';
import { library } from '../../../src/ui/shortcuts/library-store';
import { PROJECT_ID, RUN_ACTIVE_ID, makeActiveRun, makeDoneRun, makeEmptyProject, makeProject } from './fixtures';
import { installActions, installServices, makeTestVideo, screenshotUrls, seedAssetBlobs, simulateStreaming, type HarnessOptions } from './fakes';
import type { Project } from '../../../src/types';

const params = new URLSearchParams(location.search);
const opts: HarnessOptions = {
  scenario: params.get('scenario') ?? 'running',
  providers: (params.get('providers') as HarnessOptions['providers']) ?? 'some',
  stream: params.get('stream') !== '0',
};

// ───────────────────────────── perf probes (read by the screenshot script) ─────────────────────────────
const perf = { longTasks: [] as number[], longInfo: [] as string[], frames: 0, start: performance.now(), renders: 0, diffs: 0, byName: {} as Record<string, number> };
(window as unknown as { __perf: typeof perf }).__perf = perf;
// Count component renders (by name) to spot hot spots while a run streams.
const prevDiffed = options.diffed;
options.diffed = (vnode) => {
  if (typeof vnode.type === 'function') {
    perf.diffs++;
    const t = vnode.type as { displayName?: string; name?: string };
    const n = t.displayName || t.name || 'anon';
    perf.byName[n] = (perf.byName[n] ?? 0) + 1;
  }
  prevDiffed?.(vnode);
};
try {
  new PerformanceObserver((list) =>
    list.getEntries().forEach((e) => {
      perf.longTasks.push(Math.round(e.duration));
      const a = (e as PerformanceEntry & { attribution?: { containerType?: string; name?: string }[] }).attribution?.[0];
      perf.longInfo.push(`${Math.round(e.startTime)}ms+${Math.round(e.duration)} ${e.name}/${a?.containerType ?? '-'}`);
    }),
  ).observe({ type: 'longtask', buffered: true });
} catch {
  /* not supported */
}
const countFrame = () => {
  perf.frames++;
  requestAnimationFrame(countFrame);
};
requestAnimationFrame(countFrame);

// ───────────────────────────── state ─────────────────────────────
async function setup(): Promise<void> {
  const fixtures: { project: Project | null } = { project: null };
  installServices(opts);
  installActions(opts, fixtures);

  settings.value = { ...DEFAULT_SETTINGS, onboarded: true, ui: { ...DEFAULT_SETTINGS.ui, showThinking: true } };
  models.value = KNOWN_MODELS;
  connectionState.value = opts.scenario === 'noconn' ? { mode: 'api', status: 'missing' } : { mode: 'api', status: 'ok' };

  const scenario = opts.scenario;
  let project: Project | null = null;
  if (scenario === 'empty' || scenario === 'noconn') project = makeEmptyProject(params.get('kind') === 'game' ? 'game' : 'auto');
  else if (scenario !== 'missing') project = makeProject();
  fixtures.project = project;

  if (project && project.id === PROJECT_ID) {
    await seedAssetBlobs(project.assets);
    const done = makeDoneRun(screenshotUrls(4));
    const all: Record<string, ReturnType<typeof makeDoneRun>> = { [done.id]: done };
    if (scenario === 'running' || scenario === 'locked') {
      const active = makeActiveRun();
      all[active.id] = active;
    } else {
      // Finished scenario: drop the in-flight message so the done run is the latest.
      project.messages = project.messages.filter((m) => m.runId !== RUN_ACTIVE_ID);
      project.assets = project.assets.map((a) => (a.status === 'pending' ? { ...a, status: 'ready', size: 64_000, duration: 3 } : a));
    }
    runs.value = all;
  }

  const exp = params.get('export');
  if (exp && project) {
    const job: ExportJob = { id: 'job-1', projectId: project.id, kind: 'video', label: 'Neon Rain City · 1080p', status: 'running', progress: 0.42, stage: 'Rendering frames…', startedAt: Date.now() - 14_000 };
    if (exp === 'done') {
      const blob = await makeTestVideo();
      Object.assign(job, { status: 'done', progress: 1, stage: 'Done', result: { blob, mime: 'video/webm', duration: 12, width: 1080, height: 1920, url: URL.createObjectURL(blob), filename: 'neon-rain-city.webm' } });
    }
    exportJobs.value = [job];
  }

  const file = params.get('file');
  if (file && project) openFile.value = { [project.id]: file };

  const screen = params.get('screen') ?? 'studio';
  if (screen === 'shortcuts') {
    const id = params.get('id') ?? undefined;
    route.value = { name: 'shortcuts', shortcutId: id };
  } else {
    const tab = (params.get('tab') as 'chat' | 'code' | 'assets' | 'history' | null) ?? undefined;
    route.value = { name: 'studio', projectId: project?.id ?? 'p-missing', tab };
    // Already-open project (as when coming from the projects list) unless testing the loading path.
    if (project && params.get('cold') !== '1') currentProject.value = project;
  }

  if (opts.stream && (scenario === 'running' || scenario === 'locked')) simulateStreaming(RUN_ACTIVE_ID, Number(params.get('interval') ?? 100));
}

// ───────────────────────────── mini shell ─────────────────────────────
function Toasts() {
  const list = toasts.value;
  if (!list.length) return null;
  return (
    <div class="hx-toasts" role="status">
      {list.map((t) => (
        <div key={t.id} class={cx('hx-toast', `hx-toast--${t.kind}`)}>
          <span>{t.message}</span>
          {t.action && (
            <button type="button" onClick={() => t.action!.run()}>
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

function TabBar() {
  const r = route.value;
  const tabs = [
    { name: 'projects', label: 'Projects', icon: FolderOpen },
    { name: 'shortcuts', label: 'Shortcuts', icon: Sparkles },
    { name: 'settings', label: 'Settings', icon: SettingsIcon },
  ] as const;
  return (
    <nav class="hx-tabbar">
      {tabs.map((t) => (
        <button key={t.name} type="button" class={cx('hx-tab', r.name === t.name && 'hx-tab--on')} onClick={() => (route.value = { name: t.name } as typeof route.value)}>
          <t.icon size={22} aria-hidden="true" />
          <span>{t.label}</span>
        </button>
      ))}
    </nav>
  );
}

function App() {
  const r = route.value;
  useEffect(() => {
    perf.renders++;
  });
  if (r.name === 'studio') return <StudioScreen projectId={r.projectId} />;
  return (
    <div class="hx-app">
      <div class="hx-screen">{r.name === 'shortcuts' ? <ShortcutsScreen /> : <div class="hx-placeholder">{r.name} (not part of this harness)</div>}</div>
      <TabBar />
    </div>
  );
}

const style = document.createElement('style');
style.textContent = `
.hx-app{min-height:100dvh}
.hx-screen{padding-bottom:calc(var(--tabbar-h) + var(--safe-bottom) + 16px)}
.hx-placeholder{padding:80px 24px;color:var(--muted);text-align:center}
.hx-tabbar{position:fixed;left:0;right:0;bottom:0;z-index:30;display:flex;height:calc(var(--tabbar-h) + var(--safe-bottom));padding-bottom:var(--safe-bottom);background:color-mix(in srgb,var(--ink) 90%,transparent);backdrop-filter:blur(16px);border-top:1px solid var(--line)}
.hx-tab{flex:1;display:grid;place-items:center;align-content:center;gap:2px;border:0;background:none;color:var(--muted);font:inherit;font-size:11px;font-weight:600}
.hx-tab--on{color:var(--text)}
.hx-tab--on svg{color:var(--accent)}
.hx-toasts{position:fixed;left:12px;right:12px;bottom:calc(var(--tabbar-h) + 16px);z-index:1000;display:grid;gap:8px;pointer-events:none}
.hx-toast{pointer-events:auto;display:flex;align-items:center;gap:12px;padding:12px 14px;border-radius:12px;background:var(--raised-2);box-shadow:var(--shadow-2);font-size:14px}
.hx-toast span{flex:1}
.hx-toast button{border:0;background:none;color:var(--accent);font:inherit;font-weight:700}
.hx-toast--error{border-left:3px solid var(--danger)}.hx-toast--success{border-left:3px solid var(--success)}.hx-toast--warn{border-left:3px solid var(--warn)}
`;
document.head.appendChild(style);

void setup().then(() => {
  render(
    <>
      <App />
      <KitHost />
      <Toasts />
    </>,
    document.getElementById('app')!,
  );
  // Theater without the fullscreen request (headless browsers refuse it without a gesture).
  if (params.get('theater') === '1') setTimeout(() => (theater.value = true), 600);
  const sheet = params.get('sheet');
  if (!sheet) return;
  setTimeout(() => {
    const p = currentProject.peek();
    switch (sheet) {
      case 'export':
        if (p) void openExportSheet(p.id);
        break;
      case 'console':
        if (p) openConsole(p.id);
        break;
      case 'prefs':
        document.querySelector<HTMLButtonElement>('.sd-prefs-chip')?.click();
        break;
      case 'generate':
        [...document.querySelectorAll<HTMLButtonElement>('.sd-assets button')].find((b) => b.textContent?.includes('Generate'))?.click();
        break;
      case 'viewer':
        document.querySelector<HTMLButtonElement>('.sd-asset__main')?.click();
        break;
      case 'menu':
        document.querySelector<HTMLButtonElement>('.sd-asset__more')?.click();
        break;
      case 'editor': {
        const s = library.peek().find((x) => x.id === (params.get('id') ?? 's-neonrain'));
        void openShortcutEditor(params.get('new') ? {} : { shortcut: s });
        break;
      }
    }
  }, 900);
});
