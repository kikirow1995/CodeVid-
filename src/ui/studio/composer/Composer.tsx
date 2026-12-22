/**
 * The prompt composer (sticky at the bottom of the Chat tab; keyboard-aware through the studio's
 * visual-viewport sizing): auto-growing text, attachments, run settings chip, Send / Stop.
 */
import { signal } from '@preact/signals';
import { useRef, useState } from 'preact/hooks';
import { ArrowUp, ChevronDown, KeyRound, Paperclip, SlidersHorizontal, Square, WifiOff } from 'lucide-preact';
import type { Project } from '../../../types';
import { actions } from '../../../app/actions';
import { activeModels, connectionState, online, settings } from '../../../app/state';
import { Button, IconButton, Spinner, TextArea, cx, openSheet } from '../../kit';
import { AttachmentChip } from '../chat/MessageBubble';
import { UPLOAD_ACCEPT } from '../lib/asset-utils';
import { buildStartRunInput, diffOverrides, resolveRunConfig, summarizeRunConfig } from '../lib/run-config';
import { errorMessage, fireAndForget } from '../lib/safe';
import { isCoarsePointer } from '../lib/viewport';
import { runActivity } from '../run-signals';
import { chatJumpRequest, chatScroll, composerDraft } from '../store';
import { RunPrefsSheet, type RunPrefsResult } from './RunPrefsSheet';
import './composer.css';

/** The composer has focus (the studio shrinks the player while typing on phones). */
export const composerFocused = signal(false);

export function Composer({ project }: { project: Project }) {
  const draft = composerDraft(project.id);
  const d = draft.value;
  const conn = connectionState.value;
  const activity = runActivity.value;
  const isOnline = online.value;
  const [uploading, setUploading] = useState(0);
  const [sending, setSending] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const s = settings.value;
  const config = resolveRunConfig(project, s, d.overrides);
  const summary = summarizeRunConfig(config, activeModels.value);
  const noConnection = conn.status === 'missing';
  const hasText = d.text.trim().length > 0;
  const canSend = hasText && !uploading && !sending && !noConnection && !activity.active;
  const isEmptyProject = !Object.keys(project.files).length && !project.messages.length;

  const update = (patch: Partial<typeof d>) => {
    draft.value = { ...draft.value, ...patch };
  };

  const send = async () => {
    if (!canSend) return;
    const current = draft.peek();
    const input = buildStartRunInput(current.text, current.attachments, current.overrides);
    actions.haptic('light');
    setSending(true);
    let runId: string | null = null;
    try {
      runId = await actions.startRun(input);
    } catch (e) {
      actions.toast(errorMessage(e, 'The run couldn’t start. Please try again.'), 'error');
    } finally {
      setSending(false);
    }
    if (!runId) return; // the action explained why (toast); keep the draft
    draft.value = { text: '', attachments: [], overrides: null };
    chatScroll.set(project.id, { top: 0, stick: true });
    chatJumpRequest.value++;
  };

  const stop = () => {
    if (!activity.runId) return;
    actions.haptic('medium');
    actions.cancelRun(activity.runId);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.isComposing) return;
    // Phones: Enter is a newline. Keyboards: Enter sends, Shift+Enter is a newline.
    if (e.metaKey || e.ctrlKey || (!e.shiftKey && !isCoarsePointer())) {
      e.preventDefault();
      void send();
    }
  };

  const onFiles = async (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    for (const file of files) {
      setUploading((n) => n + 1);
      try {
        const meta = await actions.addAssetFromFile(project.id, file);
        if (meta) update({ attachments: [...draft.peek().attachments, meta.id] });
      } catch (err) {
        actions.toast(errorMessage(err, `Couldn’t add ${file.name}.`), 'error');
      } finally {
        setUploading((n) => n - 1);
      }
    }
  };

  const openPrefs = async () => {
    const baseline = resolveRunConfig(project, settings.peek(), null);
    const result = await openSheet<RunPrefsResult | null>((close) => <RunPrefsSheet initial={config} baseline={baseline} models={activeModels.peek()} onDone={close} />, {
      title: 'Run settings',
      dismissValue: null,
    });
    if (!result) return;
    const c = result.config;
    if (result.saveDefault) {
      try {
        await actions.updateSettings({
          run: { model: c.model, effort: c.effort, agents: c.agents, allowPremium: c.allowPremium },
          defaults: { kind: c.kind, style: c.style, aspect: c.aspect, durationSec: c.durationSec },
        });
        actions.toast('Saved as your default run settings', 'success');
      } catch (e) {
        actions.toast(errorMessage(e, 'Couldn’t save your defaults.'), 'error');
      }
    }
    update({ overrides: diffOverrides(c, resolveRunConfig(project, settings.peek(), null)) });
  };

  return (
    <div class="sd-composer-wrap">
      {noConnection ? (
        <div class="sd-banner sd-banner--accent sd-composer__notice">
          <KeyRound size={18} aria-hidden="true" />
          <span class="sd-banner__text">Connect Claude to start creating: add your API key in Settings.</span>
          <Button size="sm" variant="primary" onClick={() => actions.navigate({ name: 'settings', section: 'connection' })}>
            Connect
          </Button>
        </div>
      ) : conn.status === 'error' ? (
        <div class="sd-banner sd-banner--warn sd-composer__notice">
          <KeyRound size={18} aria-hidden="true" />
          <span class="sd-banner__text">
            {conn.message || 'Claude isn’t reachable.'}
            {conn.mode === 'api' && ' Check your API key in Settings.'}
          </span>
          <Button size="sm" onClick={() => actions.navigate({ name: 'settings', section: 'connection' })}>
            Settings
          </Button>
        </div>
      ) : !isOnline ? (
        <div class="sd-banner sd-banner--warn sd-composer__notice">
          <WifiOff size={18} aria-hidden="true" />
          <span class="sd-banner__text">You’re offline. Runs need an internet connection.</span>
        </div>
      ) : null}

      <form
        class={cx('sd-composer', activity.active && 'sd-composer--running')}
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        {(d.attachments.length > 0 || uploading > 0) && (
          <div class="sd-composer__attachments">
            {d.attachments.map((id) => (
              <AttachmentChip key={id} projectId={project.id} assetId={id} onRemove={() => update({ attachments: draft.peek().attachments.filter((x) => x !== id) })} />
            ))}
            {uploading > 0 && (
              <span class="sd-attach sd-attach--busy">
                <Spinner size={14} label="Uploading" />
                <span class="sd-attach__name">Adding…</span>
              </span>
            )}
          </div>
        )}
        <TextArea
          value={d.text}
          onValue={(text) => update({ text })}
          minRows={1}
          maxHeight={160}
          placeholder={isEmptyProject ? 'Describe what you want to make…' : activity.active ? 'Draft your next change…' : 'Ask for a change…'}
          aria-label="Message to Claude"
          enterkeyhint={isCoarsePointer() ? 'enter' : 'send'}
          onKeyDown={onKeyDown}
          onFocus={() => (composerFocused.value = true)}
          onBlur={() => (composerFocused.value = false)}
        />
        <div class="sd-composer__bar">
          <IconButton icon={Paperclip} label="Attach images, audio or video" onClick={() => fileRef.current?.click()} disabled={uploading > 0} />
          <input ref={fileRef} type="file" accept={UPLOAD_ACCEPT} multiple hidden onChange={(e) => void onFiles(e)} />
          <button type="button" class={cx('sd-prefs-chip', d.overrides && 'sd-prefs-chip--custom')} onClick={() => fireAndForget(openPrefs)} aria-label={`Run settings: ${summary}`}>
            <SlidersHorizontal size={14} aria-hidden="true" />
            <span class="sd-prefs-chip__text">{summary}</span>
            <ChevronDown size={14} aria-hidden="true" />
          </button>
          <span class="sd-composer__grow" />
          {activity.active ? (
            <button type="button" class="sd-send sd-send--stop" onClick={stop} aria-label="Stop the run">
              <Square size={14} aria-hidden="true" fill="currentColor" />
            </button>
          ) : (
            <button type="submit" class="sd-send" disabled={!canSend} aria-label="Send">
              {sending ? <Spinner size={16} label="Starting" /> : <ArrowUp size={20} aria-hidden="true" />}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}

/** For other tabs: attach an existing asset to the next message and jump to the chat. */
export function attachToComposer(projectId: string, assetId: string): void {
  const draft = composerDraft(projectId);
  if (!draft.value.attachments.includes(assetId)) draft.value = { ...draft.value, attachments: [...draft.value.attachments, assetId] };
  fireAndForget(() => actions.navigate({ name: 'studio', projectId, tab: 'chat' }, { replace: true }));
}
