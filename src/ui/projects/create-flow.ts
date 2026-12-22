/** "Describe it → Create": new project, open its studio, start the first run. Shared by the hero and the Create sheet. */
import { signal } from '@preact/signals';
import { actions } from '../../app/actions';
import { online, settings } from '../../app/state';
import { closeAllSheets } from '../kit';
import { attempt, notify, tick } from '../shell/guard';
import { navigate, openStudio } from '../shell/navigation';
import { choiceForDefaults, resolveKindChoice, titleFromPrompt, type KindChoiceId } from './kinds';

/** The prompt being written survives switching between the hero and the Create sheet. */
export const draftPrompt = signal('');
/** null = follow the default kind from settings. */
export const draftChoice = signal<KindChoiceId | null>(null);
/** A create is in flight (both composers show it). */
export const creating = signal(false);

export const MIN_PROMPT = 3;

export function currentChoice(): KindChoiceId {
  return draftChoice.value ?? choiceForDefaults(settings.value.defaults);
}

/** Reasons not to create yet; checked first so the prompt isn't lost in an empty project. */
function blocker(): string | null {
  const { connection } = settings.value;
  if (connection.mode === 'api' && !connection.apiKey) return 'no-key';
  if (!online.value) return 'offline';
  return null;
}

export async function createAndStart(prompt: string, choiceId: KindChoiceId): Promise<boolean> {
  const text = prompt.trim();
  if (text.length < MIN_PROMPT || creating.value) return false;
  const blocked = blocker();
  if (blocked === 'no-key') {
    tick('error');
    notify('Connect Claude first: add your Anthropic API key in Settings.', 'warn', {
      action: { label: 'Settings', run: () => navigate({ name: 'settings', section: 'connection' }) },
      timeoutMs: 8000,
    });
    return false;
  }
  if (blocked === 'offline') {
    tick('error');
    notify("You're offline. Building needs an internet connection; your prompt is kept.", 'warn');
    return false;
  }
  creating.value = true;
  try {
    const { defaults } = settings.value;
    const { kind, aspect } = resolveKindChoice(choiceId, defaults);
    const project = await attempt(
      () => actions.createProject({ title: titleFromPrompt(text), kind, aspect, style: defaults.style, durationSec: defaults.durationSec }),
      "Couldn't create the project",
    );
    if (!project) return false;
    tick('success');
    // The draft now lives in the project's chat; don't offer it again.
    draftPrompt.value = '';
    draftChoice.value = null;
    // From the Create sheet: let it close (and its history entry go) before the studio opens.
    await closeAllSheets();
    await openStudio(project.id);
    const runId = await attempt(
      () => actions.startRun({ prompt: text, kind, aspect, style: defaults.style, durationSec: defaults.durationSec }),
      "Couldn't start building",
    );
    // startRun toasts its own reasons (no key, offline…); the project stays so nothing is lost.
    return runId !== undefined;
  } catch (e) {
    notify(`Something went wrong: ${e instanceof Error ? e.message : String(e)}`, 'error');
    return false;
  } finally {
    creating.value = false;
  }
}
