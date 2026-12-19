/**
 * API key field: masked display of a saved key (reveal / replace / remove / re-test) or an entry
 * field with paste + "Save & test". Keys are never logged and never leave this component except
 * through the save callback (which goes to actions).
 */
import { useEffect, useState } from 'preact/hooks';
import { CircleAlert, CircleCheck, ClipboardPaste, Eye, EyeOff, KeyRound, RefreshCw, Trash2 } from 'lucide-preact';
import { Button, confirmDialog, cx, IconButton, Spinner } from '../kit';
import { errorMessage, notify } from '../shell/guard';
import { maskKey } from './providers-catalog';
import './settings.css';

export interface KeyStatus {
  tone: 'ok' | 'error' | 'warn' | 'checking' | 'idle';
  text: string;
}

/** Browsers without -webkit-text-security (older Firefox) mask with a password field instead. */
const CSS_MASK = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('-webkit-text-security', 'disc');

export interface SecretFieldProps {
  id: string;
  label: string;
  /** The saved key, if any. */
  value: string | undefined;
  placeholder?: string;
  /** Soft format check: return a warning to show under the field (does not block saving). */
  warn?: (key: string) => string | null;
  /** Save (and test) a key. */
  onSave: (key: string) => Promise<{ ok: boolean; message: string } | undefined>;
  /** Re-test the saved key. */
  onTest?: () => Promise<{ ok: boolean; message: string } | undefined>;
  onRemove?: () => Promise<unknown>;
  /** Status from outside (e.g. connection state); shown when there's no fresher local result. */
  status?: KeyStatus;
  /** Name for confirmations ("your Anthropic key"). */
  noun?: string;
  saveLabel?: string;
}

export function SecretField({ id, label, value, placeholder, warn, onSave, onTest, onRemove, status, noun = 'this key', saveLabel = 'Save & test' }: SecretFieldProps) {
  const saved = !!value;
  const [editing, setEditing] = useState(!saved);
  const [draft, setDraft] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState<'save' | 'test' | 'remove' | null>(null);
  const [result, setResult] = useState<KeyStatus | null>(null);

  // A key saved or removed elsewhere (another screen) resets the local editing state.
  useEffect(() => {
    setEditing(!value);
    setRevealed(false);
  }, [value]);

  const shown = result ?? status;
  const warning = editing && draft.trim() && warn ? warn(draft.trim()) : null;

  const save = async (e?: Event) => {
    e?.preventDefault();
    const key = draft.trim();
    if (!key || busy) return;
    setBusy('save');
    setResult({ tone: 'checking', text: 'Checking the key…' });
    try {
      const r = await onSave(key);
      if (r) setResult({ tone: r.ok ? 'ok' : 'error', text: r.message });
      else setResult(null);
      if (r?.ok) {
        setDraft('');
        setEditing(false);
      }
    } catch (err) {
      setResult({ tone: 'error', text: errorMessage(err) });
    } finally {
      setBusy(null);
    }
  };

  const test = async () => {
    if (!onTest || busy) return;
    setBusy('test');
    setResult({ tone: 'checking', text: 'Checking…' });
    try {
      const r = await onTest();
      setResult(r ? { tone: r.ok ? 'ok' : 'error', text: r.message } : null);
    } catch (err) {
      setResult({ tone: 'error', text: errorMessage(err) });
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!onRemove || busy) return;
    const ok = await confirmDialog({ title: `Remove ${noun}?`, message: 'It is deleted from this device. You can add it again any time.', confirmLabel: 'Remove', danger: true });
    if (!ok) return;
    setBusy('remove');
    try {
      await onRemove();
      setResult(null);
      setDraft('');
    } catch (err) {
      setResult({ tone: 'error', text: errorMessage(err) });
    } finally {
      setBusy(null);
    }
  };

  const paste = async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) return notify('The clipboard is empty.', 'info');
      setDraft(text);
      setResult(null);
    } catch {
      notify("Couldn't read the clipboard. Long-press the field and choose Paste.", 'info');
    }
  };

  return (
    <div class="st-secret">
      {editing ? (
        <form class="st-secret__form" onSubmit={save}>
          <label class="k-field__label" for={id}>
            {label}
          </label>
          <div class="st-secret__row">
            <div class="st-secret__input-wrap">
              <KeyRound size={18} class="st-secret__lead" aria-hidden="true" />
              <input
                id={id}
                class={cx('k-input', 'st-secret__input', !revealed && CSS_MASK && 'st-secret__input--masked')}
                type={revealed || CSS_MASK ? 'text' : 'password'}
                inputMode="text"
                value={draft}
                onInput={(e) => {
                  setDraft((e.currentTarget as HTMLInputElement).value);
                  setResult(null);
                }}
                placeholder={placeholder}
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellcheck={false}
                enterKeyHint="done"
                data-1p-ignore=""
                data-lpignore="true"
                aria-describedby={`${id}-status`}
              />
              <button type="button" class="st-secret__eye" aria-label={revealed ? 'Hide key' : 'Show key'} aria-pressed={revealed} onClick={() => setRevealed((r) => !r)}>
                {revealed ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
              </button>
            </div>
            <IconButton icon={ClipboardPaste} label="Paste from clipboard" variant="secondary" onClick={() => void paste()} />
          </div>
          <div class="st-secret__actions">
            <Button type="submit" variant="primary" size="sm" loading={busy === 'save'} disabled={!draft.trim()}>
              {saveLabel}
            </Button>
            {saved && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setEditing(false);
                  setDraft('');
                  setResult(null);
                }}
              >
                Cancel
              </Button>
            )}
          </div>
        </form>
      ) : (
        <div class="st-secret__saved">
          <span class="k-field__label" id={`${id}-label`}>
            {label}
          </span>
          <div class="st-secret__row">
            <code class="st-secret__value" aria-labelledby={`${id}-label`}>
              {revealed && value ? value : maskKey(value ?? '')}
            </code>
            <IconButton icon={revealed ? EyeOff : Eye} label={revealed ? 'Hide key' : 'Show key'} variant="secondary" pressed={revealed} onClick={() => setRevealed((r) => !r)} />
          </div>
          <div class="st-secret__actions">
            {onTest && (
              <Button size="sm" icon={RefreshCw} loading={busy === 'test'} onClick={() => void test()}>
                Test
              </Button>
            )}
            <Button
              size="sm"
              icon={KeyRound}
              onClick={() => {
                setEditing(true);
                setRevealed(false);
                setResult(null);
              }}
            >
              Replace
            </Button>
            {onRemove && (
              <Button size="sm" variant="ghost" icon={Trash2} loading={busy === 'remove'} onClick={() => void remove()} class="st-secret__remove">
                Remove
              </Button>
            )}
          </div>
        </div>
      )}
      <div id={`${id}-status`} class="st-secret__status" aria-live="polite">
        {warning && !shown?.text && <StatusLine status={{ tone: 'warn', text: warning }} />}
        {shown && shown.text && <StatusLine status={shown} />}
      </div>
    </div>
  );
}

export function StatusLine({ status }: { status: KeyStatus }) {
  return (
    <p class={cx('st-status', `st-status--${status.tone}`)}>
      {status.tone === 'checking' ? (
        <Spinner size={14} label="Checking" />
      ) : status.tone === 'ok' ? (
        <CircleCheck size={16} aria-hidden="true" />
      ) : status.tone === 'error' || status.tone === 'warn' ? (
        <CircleAlert size={16} aria-hidden="true" />
      ) : null}
      <span>{status.text}</span>
    </p>
  );
}
