/** New / edit shortcut form (in a sheet). Validates like the library does, then saves through the service. */
import { useMemo, useState } from 'preact/hooks';
import type { LucideIcon } from 'lucide-preact';
import { BookOpen, Braces, CodeXml, Heart, LayoutTemplate, Palette, TriangleExclamationPoint } from 'lucide-preact';
import type { Shortcut, ShortcutKind } from '../../types';
import type { ShortcutDraft } from '../../services';
import { actions } from '../../app/actions';
import { Button, Field, TextArea, TextInput, cx, openSheet, useDiscardGuard } from '../kit';
import { library } from './library-store';
import { createShortcut, updateShortcut } from './shortcut-actions';
import { draftFromShortcut, draftPatch, emptyDraft, parseTags, shortcutKindLabel, toCamelName, validateDraft, type DraftErrors } from './shortcut-utils';
import './shortcuts.css';

const KIND_META: { id: ShortcutKind; icon: LucideIcon; hint: string }[] = [
  { id: 'recipe', icon: BookOpen, hint: 'Steps or a technique Claude should follow' },
  { id: 'prompt', icon: Braces, hint: 'A reusable prompt, e.g. for images, with {placeholders}' },
  { id: 'code', icon: CodeXml, hint: 'A JS helper projects call as CV.lib.name(…)' },
  { id: 'style', icon: Palette, hint: 'A look: palette, fonts, motion, as JSON' },
  { id: 'preference', icon: Heart, hint: 'Something about your taste Claude should remember' },
  { id: 'template', icon: LayoutTemplate, hint: 'A starter project' },
];

const CONTENT_LABEL: Record<ShortcutKind, string> = {
  code: 'Function',
  template: 'Notes',
  recipe: 'Recipe (Markdown)',
  prompt: 'Prompt (Markdown)',
  style: 'Style (JSON)',
  preference: 'Preference',
};

const CONTENT_PLACEHOLDER: Record<ShortcutKind, string> = {
  code: '(ctx, opts = {}) => {\n  // draw something reusable\n}',
  template: 'What this template is for and how it is organised.',
  recipe: '1. Start with a dark gradient background\n2. Ease every entrance with easeOutBack\n3. …',
  prompt: 'Cinematic photo of {subject}, golden hour, shallow depth of field',
  style: '{\n  "palette": ["#0b0c10", "#ff4f3f", "#2ec4b6"],\n  "font": "Space Grotesk"\n}',
  preference: 'Prefers 9:16 videos with bold captions and fast cuts.',
};

export interface EditorResult {
  shortcut: Shortcut;
  created: boolean;
}

/** Open the editor. Resolves with the saved shortcut, or null when dismissed. */
export function openShortcutEditor(opts: { shortcut?: Shortcut; kind?: ShortcutKind } = {}): Promise<EditorResult | null> {
  return openSheet<EditorResult | null>((close) => <ShortcutEditor shortcut={opts.shortcut} kind={opts.kind} onDone={close} />, {
    title: opts.shortcut ? 'Edit shortcut' : 'New shortcut',
    dismissValue: null,
  });
}

function ShortcutEditor({ shortcut, kind, onDone }: { shortcut?: Shortcut; kind?: ShortcutKind; onDone(r: EditorResult | null): void }) {
  const editing = !!shortcut;
  const original = useMemo(() => (shortcut ? draftFromShortcut(shortcut) : emptyDraft(kind)), [shortcut?.id]);
  const [draft, setDraft] = useState<ShortcutDraft>(original);
  const [tagsText, setTagsText] = useState(original.tags.join(', '));
  const [nameTouched, setNameTouched] = useState(editing);
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<DraftErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const taken = useMemo(() => library.peek().filter((s) => s.id !== shortcut?.id).map((s) => s.name), [shortcut?.id]);
  // Back / backdrop / drag would throw the edits away: ask first (picking a kind alone isn't worth asking).
  const changed = Object.keys(draftPatch(original, { ...draft, tags: parseTags(tagsText) })).some((key) => key !== 'kind');
  useDiscardGuard(changed || note.trim() !== '', editing ? 'Your changes to this shortcut will be lost.' : 'This shortcut hasn’t been saved yet.');

  const set = <K extends keyof ShortcutDraft>(key: K, value: ShortcutDraft[K]) => {
    setDraft((d) => {
      const next = { ...d, [key]: value };
      if (key === 'title' && !nameTouched) next.name = toCamelName(String(value));
      return next;
    });
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }));
    setServerError(null);
  };

  const save = async (e?: Event) => {
    e?.preventDefault();
    if (saving) return;
    const full: ShortcutDraft = { ...draft, tags: parseTags(tagsText) };
    const found = validateDraft(full, taken);
    setErrors(found);
    if (Object.values(found).some(Boolean)) {
      actions.haptic('error');
      return;
    }
    setSaving(true);
    try {
      if (editing && shortcut) {
        const patch = draftPatch(original, full);
        if (!Object.keys(patch).length) {
          onDone({ shortcut, created: false });
          return;
        }
        const { shortcut: saved, error } = await updateShortcut(shortcut.id, { ...patch, ...(note.trim() ? { note: note.trim() } : {}) });
        if (error || !saved) {
          setServerError(error ?? 'Couldn’t save your changes.');
          return;
        }
        actions.toast(saved.version > shortcut.version ? `Saved as version ${saved.version}.` : 'Saved.', 'success');
        onDone({ shortcut: saved, created: false });
      } else {
        const result = await createShortcut(full);
        if (result.action === 'rejected' || !result.shortcut) {
          setServerError(result.reason || 'The library didn’t accept this shortcut.');
          return;
        }
        if (result.action === 'created') actions.toast(`Saved “${result.shortcut.title}”.`, 'success');
        else actions.toast(result.reason || `Saved as a new version of “${result.shortcut.title}”.`, 'info');
        onDone({ shortcut: result.shortcut, created: true });
      }
    } finally {
      setSaving(false);
    }
  };

  const k = draft.kind;
  const mono = k === 'code' || k === 'style';

  return (
    <form class="sc-editor" onSubmit={save} noValidate>
      {!editing && (
        <div class="sc-editor__kinds" role="radiogroup" aria-label="Kind">
          {KIND_META.filter((m) => m.id !== 'template').map((m) => (
            <button key={m.id} type="button" role="radio" aria-checked={k === m.id} class={cx('sc-kindpick', k === m.id && 'sc-kindpick--on')} onClick={() => set('kind', m.id)}>
              <m.icon size={18} aria-hidden="true" />
              <span>{shortcutKindLabel(m.id)}</span>
            </button>
          ))}
        </div>
      )}
      {!editing && <p class="sc-editor__hint">{KIND_META.find((m) => m.id === k)?.hint}</p>}

      {serverError && (
        <div class="sd-banner sd-banner--warn sc-editor__error" role="alert">
          <TriangleExclamationPoint size={18} aria-hidden="true" />
          <span class="sd-banner__text">{serverError}</span>
        </div>
      )}

      <Field label="Title" htmlFor="sc-title" error={errors.title}>
        <TextInput id="sc-title" value={draft.title} onValue={(v) => set('title', v)} placeholder="Neon glow text" autoComplete="off" />
      </Field>
      <Field
        label="Name"
        htmlFor="sc-name"
        error={errors.name}
        help={k === 'code' ? `Projects call it as CV.lib.${draft.name || 'name'}(…)` : 'A unique camelCase id Claude uses to refer to it'}
      >
        <TextInput
          id="sc-name"
          class="sc-mono"
          value={draft.name}
          onValue={(v) => {
            setNameTouched(true);
            set('name', v.replace(/\s+/g, ''));
          }}
          placeholder="neonGlowText"
          autoComplete="off"
          autocapitalize="off"
          spellcheck={false}
        />
      </Field>
      <Field label="What it does" htmlFor="sc-desc" error={errors.description}>
        <TextArea id="sc-desc" value={draft.description} onValue={(v) => set('description', v)} minRows={2} placeholder="Draws text with a soft neon glow that flickers on." />
      </Field>
      <Field label="When Claude should use it" htmlFor="sc-when" error={errors.whenToUse}>
        <TextArea id="sc-when" value={draft.whenToUse} onValue={(v) => set('whenToUse', v)} minRows={2} placeholder="Titles and captions in night-time, cyberpunk or retro pieces." />
      </Field>
      <Field label="Tags" htmlFor="sc-tags" help="Comma separated, e.g. text, neon, title">
        <TextInput id="sc-tags" value={tagsText} onValue={setTagsText} placeholder="text, neon, title" autoComplete="off" autocapitalize="off" />
      </Field>
      {k === 'template' && shortcut?.files && (
        <p class="sc-editor__hint">This template’s {Object.keys(shortcut.files).length} files are kept as they are. Start a project from it to change them.</p>
      )}
      <Field label={CONTENT_LABEL[k]} htmlFor="sc-content" error={errors.content}>
        <TextArea
          id="sc-content"
          class={cx(mono && 'sc-mono', 'sc-editor__content')}
          value={draft.content}
          onValue={(v) => set('content', v)}
          minRows={k === 'preference' ? 3 : 8}
          maxHeight={420}
          placeholder={CONTENT_PLACEHOLDER[k]}
          spellcheck={!mono}
          autocapitalize={mono ? 'off' : 'sentences'}
        />
      </Field>
      {k === 'code' && (
        <>
          <Field label="Parameters (optional)" htmlFor="sc-params" help="One line per parameter, e.g. text: string, the words to draw">
            <TextArea id="sc-params" class="sc-mono" value={draft.params ?? ''} onValue={(v) => set('params', v || undefined)} minRows={2} spellcheck={false} autocapitalize="off" />
          </Field>
          <Field label="Example (optional)" htmlFor="sc-example" error={errors.example} help={`A short project script that calls CV.lib.${draft.name || 'name'}(…)`}>
            <TextArea id="sc-example" class="sc-mono sc-editor__content" value={draft.example ?? ''} onValue={(v) => set('example', v || undefined)} minRows={3} spellcheck={false} autocapitalize="off" />
          </Field>
        </>
      )}
      {editing && (
        <Field label="What changed (optional)" htmlFor="sc-note" help="Shown in the version history">
          <TextInput id="sc-note" value={note} onValue={setNote} placeholder="Softer glow, faster flicker" autoComplete="off" />
        </Field>
      )}

      <div class="sc-editor__foot">
        <Button onClick={() => onDone(null)} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={saving}>
          {editing ? 'Save changes' : 'Save shortcut'}
        </Button>
      </div>
    </form>
  );
}
