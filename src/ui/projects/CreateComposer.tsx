/** Prompt + kind chips + Create. Used by the Projects hero and the quick-create sheet (same draft). */
import { useRef } from 'preact/hooks';
import { ArrowUp } from 'lucide-preact';
import { settings } from '../../app/state';
import { Chip, ChipRow, cx, TextArea } from '../kit';
import { tick } from '../shell/guard';
import { shortDuration, styleName } from '../settings/catalog';
import { creating, createAndStart, currentChoice, draftChoice, draftPrompt, MIN_PROMPT } from './create-flow';
import { KIND_CHOICES, kindChoice, resolveKindChoice, type KindChoiceId } from './kinds';

export function CreateComposer({ variant, autoFocus }: { variant: 'hero' | 'sheet'; autoFocus?: boolean }) {
  const wrap = useRef<HTMLDivElement>(null);
  const text = draftPrompt.value;
  const choice = currentChoice();
  const busy = creating.value;
  const { defaults } = settings.value;
  const { aspect } = resolveKindChoice(choice, defaults);
  const ready = text.trim().length >= MIN_PROMPT;
  const fieldId = `pj-prompt-${variant}`;

  const focusField = () => wrap.current?.querySelector('textarea')?.focus();

  const submit = () => {
    if (busy) return;
    if (!ready) {
      tick('error');
      focusField();
      return;
    }
    void createAndStart(text, choice);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    // Phones insert a newline on Return (like chat apps); Cmd/Ctrl+Enter, or Enter on a desktop keyboard, creates.
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    const desktop = typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches;
    if (e.metaKey || e.ctrlKey || desktop) {
      e.preventDefault();
      submit();
    }
  };

  const pick = (id: KindChoiceId) => {
    tick('light');
    draftChoice.value = id;
  };

  const meta = [aspect, shortDuration(defaults.durationSec), defaults.style !== 'auto' ? styleName(defaults.style) : null].filter(Boolean).join(' · ');

  return (
    <div class={cx('pj-composer', `pj-composer--${variant}`)} ref={wrap}>
      <div class={cx('pj-composer__box', busy && 'pj-composer__box--busy')}>
        <label class="visually-hidden" for={fieldId}>
          Describe what you want to make
        </label>
        <TextArea
          id={fieldId}
          class="pj-composer__input"
          value={text}
          onValue={(v) => {
            // The draft is cleared once the project exists: don't take edits mid-create.
            if (!busy) draftPrompt.value = v;
          }}
          placeholder={kindChoice(choice).id === 'auto' ? 'Describe a video, game, movie or 3D world…' : `Describe your ${kindChoice(choice).label.replace(' 9:16', '').toLowerCase()}…`}
          minRows={3}
          maxHeight={variant === 'hero' ? 240 : 200}
          autoFocus={autoFocus}
          aria-busy={busy || undefined}
          onKeyDown={onKeyDown}
        />
        <div class="pj-composer__bar">
          <span class="pj-composer__meta" aria-label={`Format ${meta}`}>
            {meta}
          </span>
          <button
            type="button"
            class={cx('pj-composer__go', ready && 'pj-composer__go--ready')}
            onClick={submit}
            aria-label={busy ? 'Creating your project' : 'Create'}
            aria-disabled={!ready || busy}
          >
            {busy ? <span class="k-spinner" aria-hidden="true" /> : <ArrowUp size={20} strokeWidth={2.6} aria-hidden="true" />}
            <span class="pj-composer__go-label">{busy ? 'Creating…' : 'Create'}</span>
          </button>
        </div>
      </div>
      <ChipRow label="What to make">
        {KIND_CHOICES.map((c) => (
          <Chip key={c.id} icon={c.icon} selected={c.id === choice} onClick={() => pick(c.id)} title={c.hint} disabled={busy}>
            {c.label}
          </Chip>
        ))}
      </ChipRow>
    </div>
  );
}

/** Fill the shared draft from an example and focus the visible composer. */
export function useExampleFill() {
  return (prompt: string, choice: KindChoiceId) => {
    tick('light');
    draftPrompt.value = prompt;
    draftChoice.value = choice;
    requestAnimationFrame(() => {
      const field = document.querySelector<HTMLTextAreaElement>('.k-sheet .pj-composer__input') ?? document.querySelector<HTMLTextAreaElement>('.pj-composer__input');
      if (!field) return;
      field.scrollIntoView({ block: 'center', behavior: 'smooth' });
      field.focus({ preventScroll: true });
      field.setSelectionRange(field.value.length, field.value.length);
    });
  };
}
