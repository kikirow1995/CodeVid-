/** About: version and build, updates, install, the intro again, and what happens to your data. */
import { useEffect, useState } from 'preact/hooks';
import { BookOpenText, Download, Info, Lock, RefreshCw, RotateCcw, Sparkles, TriangleAlert } from 'lucide-preact';
import { serviceIssues, type ServiceIssue } from '../../../app/container';
import { checkForAppUpdate, serviceWorkerEnabled } from '../../../app/pwa';
import { isStandalone, online, savesToAccount, updateReady } from '../../../app/state';
import { Badge, Button, openSheet, Spinner } from '../../kit';
import { BrandMark, Wordmark } from '../../shell/Brand';
import { currentInstallMode, startInstall } from '../../shell/InstallHint';
import { navigate } from '../../shell/navigation';
import { applyUpdateSafely } from '../../shell/UpdateBanner';
import { Group, Note, Panel, Row } from '../parts';

/** Give a freshly found worker a moment to install before saying "up to date". */
const SETTLE_MS = 1500;

export function AboutSection() {
  return (
    <Group id="about" icon={Info} title="About" lead="Version, updates and how your data is handled.">
      <Panel>
        <div class="st-about">
          <BrandMark size={44} />
          <div class="st-about__text">
            <Wordmark />
            <span class="st-about__version">Version {__APP_VERSION__}</span>
            <span class="st-about__build">
              Build <code>{__BUILD_ID__}</code>
            </span>
          </div>
        </div>
        <UpdateRow />
        <InstallRow />
        <Diagnostics />
        <Row label="Welcome tour" hint="See the intro and connection setup again.">
          <Button size="sm" variant="ghost" icon={RotateCcw} onClick={() => navigate({ name: 'onboarding' })}>
            Replay
          </Button>
        </Row>
        <Row label="Open-source licences" hint="The free software CodeVid is built with.">
          <Button size="sm" variant="ghost" icon={BookOpenText} onClick={() => void openSheet(() => <Licences />, { title: 'Open-source licences' })}>
            View
          </Button>
        </Row>
      </Panel>
      <Panel>
        <div class="st-row st-row--stack st-privacy">
          <span class="st-row__label">
            <Lock size={16} aria-hidden="true" /> Privacy
          </span>
          <p>
            CodeVid has no accounts, analytics or servers of its own.{' '}
            {savesToAccount.value
              ? 'Your projects, shortcuts and settings are kept in this browser and in your Claude account, where only you can see them.'
              : 'Your projects, shortcuts, settings and keys are stored only in this browser on this device.'}
          </p>
          <p>
            When you build, your prompt and project files are sent to Anthropic (or to Claude through the Claude app) to do the work. Media prompts go only to the providers
            you added keys for.
          </p>
          <p>
            Previews run in a sandbox that can't reach your keys, your other projects or this app, and can only load fonts and code libraries from the web. Still, open project
            files and shortcut packs only from people you trust: they contain code.
          </p>
          <p>Exported project files never include your keys.</p>
        </div>
      </Panel>
    </Group>
  );
}

function UpdateRow() {
  const [state, setState] = useState<'idle' | 'checking' | 'latest' | 'offline'>('idle');
  if (updateReady.value) {
    return (
      <Row label="New version ready" hint="Reload to update. Your work is saved.">
        <Button size="sm" variant="primary" icon={Sparkles} onClick={applyUpdateSafely}>
          Reload
        </Button>
      </Row>
    );
  }
  if (!serviceWorkerEnabled()) {
    return <Row label="Updates" hint="This version updates whenever the page reloads." />;
  }
  const check = async () => {
    if (!online.peek()) {
      setState('offline');
      return;
    }
    setState('checking');
    try {
      await checkForAppUpdate();
      await new Promise((r) => setTimeout(r, SETTLE_MS));
    } catch {
      // checkForAppUpdate never throws, but stay calm if it does.
    }
    setState(updateReady.peek() ? 'idle' : 'latest');
  };
  const hint =
    state === 'latest'
      ? "You're on the latest version."
      : state === 'offline'
        ? "You're offline. Connect and try again."
        : 'CodeVid updates itself in the background and asks before reloading.';
  return (
    <Row label="Updates" hint={hint}>
      <Button size="sm" icon={RefreshCw} loading={state === 'checking'} onClick={() => void check()}>
        Check
      </Button>
    </Row>
  );
}

function InstallRow() {
  if (isStandalone.value) {
    return (
      <Row label="App" hint="Installed on this device.">
        <Badge tone="success">Installed</Badge>
      </Row>
    );
  }
  const mode = currentInstallMode();
  if (!mode) return null;
  return (
    <>
      <Row label="Install CodeVid" hint="Full screen, opens instantly from your Home Screen and works offline.">
        <Button size="sm" icon={Download} onClick={() => void startInstall()}>
          Install
        </Button>
      </Row>
      {mode === 'ios' && (
        <div class="st-row st-row--status">
          <Note>On iPhone and iPad this takes three taps in Safari. We'll show you where.</Note>
        </div>
      )}
    </>
  );
}

/** licenses.txt is written by the build (scripts/vite-licenses-plugin.ts); the dev server has none. */
function Licences() {
  const [text, setText] = useState<string | null>();
  useEffect(() => {
    fetch('./licenses.txt')
      .then((r) => (r.ok && r.headers.get('content-type')?.startsWith('text/plain') ? r.text() : null))
      .then(setText, () => setText(null));
  }, []);
  if (text === undefined) return <Spinner size={24} label="Loading" />;
  return text === null ? <p class="st-licences__none">The list couldn't be loaded. Check your connection and try again.</p> : <pre class="st-licences">{text}</pre>;
}

const SERVICE_LABEL: Record<ServiceIssue['service'], string> = {
  providers: 'Media providers',
  shortcuts: 'Shortcuts',
  preview: 'Preview',
  orchestrator: 'Building',
  connection: 'Claude connection',
};

/** Optional parts that failed to start (the app runs without them). */
function Diagnostics() {
  let issues: readonly ServiceIssue[] = [];
  try {
    issues = serviceIssues();
  } catch {
    issues = [];
  }
  if (issues.length === 0) return null;
  return (
    <div class="st-row st-row--stack">
      <span class="st-row__label">Running with limits</span>
      <ul class="st-facts st-facts--warn">
        {issues.map((i) => (
          <li key={i.service}>
            <TriangleAlert size={16} aria-hidden="true" />
            <span>
              <strong>{SERVICE_LABEL[i.service] ?? i.service}:</strong> {i.message}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
