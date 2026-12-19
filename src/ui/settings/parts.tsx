/** Building blocks of the settings page: grouped cards, rows, toggles and endpoint fields. */
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { LucideIcon } from 'lucide-preact';
import { Button, cx, Toggle } from '../kit';
import { normalizeEndpoint, validateEndpoint } from './endpoint';

export type SectionId = 'connection' | 'models' | 'providers' | 'learning' | 'quality' | 'interface' | 'defaults' | 'storage' | 'about';

export const sectionDomId = (id: SectionId) => `st-${id}`;

export function Group({
  id,
  icon: Icon,
  title,
  lead,
  aside,
  children,
}: {
  id: SectionId;
  icon: LucideIcon;
  title: string;
  lead?: ComponentChildren;
  /** Shown at the end of the heading (a status badge). */
  aside?: ComponentChildren;
  children: ComponentChildren;
}) {
  return (
    <section id={sectionDomId(id)} class="st-group" aria-labelledby={`${sectionDomId(id)}-title`} data-section={id}>
      <div class="st-group__head">
        <span class="st-group__icon" aria-hidden="true">
          <Icon size={18} />
        </span>
        <div class="st-group__titles">
          <h2 id={`${sectionDomId(id)}-title`}>{title}</h2>
          {lead && <p>{lead}</p>}
        </div>
        {aside && <div class="st-group__aside">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

/** A card of rows separated by hairlines. */
export function Panel({ children, class: klass, tone }: { children: ComponentChildren; class?: string; tone?: 'danger' }) {
  return <div class={cx('st-panel', tone && `st-panel--${tone}`, klass)}>{children}</div>;
}

/** Label (+ hint) on the left, control on the right; `stack` puts the control underneath. */
export function Row({
  label,
  hint,
  htmlFor,
  children,
  stack,
  id,
}: {
  label: ComponentChildren;
  hint?: ComponentChildren;
  htmlFor?: string;
  children?: ComponentChildren;
  stack?: boolean;
  id?: string;
}) {
  return (
    <div class={cx('st-row', stack && 'st-row--stack')} id={id}>
      <div class="st-row__text">
        {htmlFor ? (
          <label class="st-row__label" for={htmlFor}>
            {label}
          </label>
        ) : (
          <span class="st-row__label">{label}</span>
        )}
        {hint && <span class="st-row__hint">{hint}</span>}
      </div>
      {children !== undefined && <div class="st-row__control">{children}</div>}
    </div>
  );
}

export function ToggleRow(props: { label: string; description?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <div class={cx('st-row', 'st-row--toggle', props.disabled && 'st-row--disabled')}>
      <Toggle {...props} />
    </div>
  );
}

/** Inline note inside a panel. */
export function Note({ icon: Icon, tone = 'muted', children }: { icon?: LucideIcon; tone?: 'muted' | 'warn' | 'ok' | 'danger'; children: ComponentChildren }) {
  return (
    <p class={cx('st-note-line', `st-note-line--${tone}`)}>
      {Icon && <Icon size={16} aria-hidden="true" />}
      <span>{children}</span>
    </p>
  );
}

/**
 * URL setting with explicit Save (a half-typed URL must never be used), validation and Reset.
 * Saving '' clears the setting (the default is used).
 */
export function EndpointField({
  id,
  label,
  value,
  placeholder,
  help,
  onSave,
  saveLabel = 'Save',
}: {
  id: string;
  label: string;
  value: string | undefined;
  placeholder: string;
  help?: ComponentChildren;
  onSave: (url: string) => Promise<unknown> | void;
  saveLabel?: string;
}) {
  const saved = value ?? '';
  const [draft, setDraft] = useState(saved);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setDraft(saved), [saved]);

  const dirty = normalizeEndpoint(draft) !== saved;
  const submit = async (e: Event) => {
    e.preventDefault();
    const problem = validateEndpoint(draft);
    setError(problem);
    if (problem || !dirty) return;
    setBusy(true);
    try {
      await onSave(normalizeEndpoint(draft));
    } finally {
      setBusy(false);
    }
  };
  const reset = async () => {
    setError(null);
    setDraft('');
    setBusy(true);
    try {
      await onSave('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form class="st-endpoint" onSubmit={submit} noValidate>
      <label class="k-field__label" for={id}>
        {label}
      </label>
      <input
        id={id}
        class={cx('k-input', error && 'st-input--invalid')}
        type="url"
        inputMode="url"
        value={draft}
        placeholder={placeholder}
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        spellcheck={false}
        enterKeyHint="done"
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-help`}
        onInput={(e) => {
          setDraft((e.currentTarget as HTMLInputElement).value);
          setError(null);
        }}
      />
      <div id={`${id}-help`} class={cx('st-endpoint__help', error && 'st-endpoint__help--error')} aria-live="polite">
        {error ?? help}
      </div>
      {(dirty || saved) && (
        <div class="st-endpoint__actions">
          {dirty && (
            <Button type="submit" size="sm" variant="primary" loading={busy}>
              {saveLabel}
            </Button>
          )}
          {saved && (
            <Button size="sm" variant="ghost" onClick={() => void reset()} disabled={busy}>
              Use default
            </Button>
          )}
        </div>
      )}
    </form>
  );
}
