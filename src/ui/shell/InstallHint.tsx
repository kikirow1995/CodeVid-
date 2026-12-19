/** "Install CodeVid" hint: the browser prompt on Android/desktop, illustrated Add-to-Home-Screen steps on iOS. */
import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { Download, Ellipsis, Share, SquarePlus, X } from 'lucide-preact';
import { actions } from '../../app/actions';
import { inClaudeApp, installPrompt, isStandalone } from '../../app/state';
import { Button, IconButton, openSheet } from '../kit';
import { BrandMark } from './Brand';
import { attempt } from './guard';
import { currentPlatform, installHintMode } from './platform';

const SNOOZE_KEY = 'codevid.installHint.snoozedUntil';

/** The address shown in the Safari illustration: this site's own host. */
function siteHost(): string {
  try {
    return location.host || 'CodeVid';
  } catch {
    return 'CodeVid';
  }
}
const SNOOZE_MS = 14 * 24 * 3600 * 1000;
const SHOW_DELAY_MS = 1500;

function readSnooze(): number {
  try {
    return Number(localStorage.getItem(SNOOZE_KEY)) || 0;
  } catch {
    return 0; // storage blocked (sandboxed host): just show it this session
  }
}

const snoozedUntil = signal(readSnooze());

function snooze() {
  const until = Date.now() + SNOOZE_MS;
  snoozedUntil.value = until;
  try {
    localStorage.setItem(SNOOZE_KEY, String(until));
  } catch {
    /* session-only snooze */
  }
}

export function currentInstallMode() {
  return installHintMode(currentPlatform(), {
    standalone: isStandalone.value,
    inClaudeApp: inClaudeApp.value,
    hasPrompt: installPrompt.value !== null,
  });
}

export async function startInstall(): Promise<void> {
  const mode = currentInstallMode();
  if (mode === 'prompt') await attempt(() => actions.promptInstall(), "Couldn't open the install prompt");
  else if (mode === 'ios') await openIosInstallSheet();
}

export function openIosInstallSheet(): Promise<void> {
  return openSheet<void>(() => <IosSteps />, { title: 'Add CodeVid to your Home Screen' });
}

function IosSteps() {
  return (
    <div class="sh-ios">
      <p class="sh-ios__intro">Install CodeVid for a full-screen app that opens instantly and keeps working offline.</p>
      <ol class="sh-ios__steps">
        <li class="sh-ios__step">
          <span class="sh-ios__num">1</span>
          <div class="sh-ios__body">
            <strong>Tap Share</strong>
            <span>In Safari's toolbar. On iOS 26, tap the ⋯ button first, then Share.</span>
            <div class="sh-ios__art sh-ios__art--toolbar" aria-hidden="true">
              <span class="sh-ios__url">{siteHost()}</span>
              <span class="sh-ios__key">
                <Ellipsis size={18} />
              </span>
              <span class="sh-ios__key sh-ios__key--hot">
                <Share size={18} />
              </span>
            </div>
          </div>
        </li>
        <li class="sh-ios__step">
          <span class="sh-ios__num">2</span>
          <div class="sh-ios__body">
            <strong>Choose "Add to Home Screen"</strong>
            <span>Scroll down the share sheet if you don't see it.</span>
            <div class="sh-ios__art sh-ios__art--menu" aria-hidden="true">
              <span class="sh-ios__row">Add to Reading List</span>
              <span class="sh-ios__row sh-ios__row--hot">
                Add to Home Screen <SquarePlus size={18} />
              </span>
              <span class="sh-ios__row">Find on Page</span>
            </div>
          </div>
        </li>
        <li class="sh-ios__step">
          <span class="sh-ios__num">3</span>
          <div class="sh-ios__body">
            <strong>Tap Add</strong>
            <span>CodeVid appears on your Home Screen. Open it from there.</span>
            <div class="sh-ios__art sh-ios__art--home" aria-hidden="true">
              <span class="sh-ios__app" />
              <span class="sh-ios__app" />
              <span class="sh-ios__app sh-ios__app--ours">
                <BrandMark size={40} />
                <small>CodeVid</small>
              </span>
              <span class="sh-ios__app" />
            </div>
          </div>
        </li>
      </ol>
    </div>
  );
}

/** Card shown on the Projects screen (the shell decides where). */
export function InstallHint() {
  const mode = currentInstallMode();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setReady(true), SHOW_DELAY_MS);
    return () => clearTimeout(t);
  }, []);
  if (!mode || !ready || snoozedUntil.value > Date.now()) return null;
  return (
    <div class="sh-banner sh-banner--install" role="region" aria-label="Install the app">
      <BrandMark size={36} />
      <span class="sh-banner__text">
        <strong>Install CodeVid</strong>
        <span>Full screen, quick to open, works offline.</span>
      </span>
      <Button size="sm" variant="primary" icon={mode === 'ios' ? Share : Download} onClick={() => void startInstall()}>
        {mode === 'ios' ? 'How' : 'Install'}
      </Button>
      <IconButton icon={X} label="Not now" size="sm" onClick={snooze} />
    </div>
  );
}
