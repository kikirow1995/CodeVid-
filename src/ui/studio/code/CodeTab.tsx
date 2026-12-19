/** Code tab: project files (size, lines) → viewer/editor with save/revert, syntax errors and a read-only mode during runs. */
import { useEffect, useMemo, useState } from 'preact/hooks';
import { useComputed } from '@preact/signals';
import { Braces, ChevronLeft, Ellipsis, FileCode, FilePlus, FileText, Hash, Lock, Palette, Save, Trash, TriangleExclamationPoint, Undo2 } from 'lucide-preact';
import type { LucideIcon } from 'lucide-preact';
import type { ID, Project, ProjectFile } from '../../../types';
import { actions } from '../../../app/actions';
import { Badge, Button, EmptyState, IconButton, confirmDialog, cx, formatBytes, promptDialog } from '../../kit';
import { openMenu } from '../common/menu';
import { checkJsSyntax, errorsForFile, fileStats, languageOf, sortPaths, starterContent, validateNewPath, type SyntaxProblem } from '../lib/code-utils';
import { errorMessage, fireAndForget } from '../lib/safe';
import { codeDrafts, openFile, previewState, setCodeDraft } from '../store';
import { CodeEditor } from './CodeEditor';
import './code.css';

const LANG_ICONS: Record<ReturnType<typeof languageOf>, LucideIcon> = {
  html: FileCode,
  css: Palette,
  js: Braces,
  json: Hash,
  md: FileText,
  text: FileText,
};

export function CodeTab({ project, writing }: { project: Project; writing: boolean }) {
  const path = openFile.value[project.id];
  const file = path ? project.files[path] : undefined;
  const draft = path ? codeDrafts.value[project.id]?.[path] : undefined;
  if (path && (file || draft !== undefined)) {
    return <FileEditor key={path} project={project} path={path} file={file} writing={writing} />;
  }
  return <FileList project={project} writing={writing} />;
}

function open(projectId: ID, path: string | undefined) {
  openFile.value = { ...openFile.value, [projectId]: path };
}

// ───────────── file list ─────────────

function FileList({ project, writing }: { project: Project; writing: boolean }) {
  const paths = useMemo(() => sortPaths(Object.keys(project.files)), [project.files]);
  const drafts = codeDrafts.value[project.id] ?? {};
  const errors = previewState.value?.errors ?? [];
  const totalBytes = paths.reduce((n, p) => n + fileStats(project.files[p]).bytes, 0);

  const newFile = async () => {
    const existing = Object.keys(project.files);
    const raw = await promptDialog({
      title: 'New file',
      label: 'File name',
      placeholder: 'scene.js',
      confirmLabel: 'Create',
      message: 'Scripts (.js) load automatically in alphabetical order, main.js last. Use folders like scenes/intro.js if you like.',
      validate: (v) => validateNewPath(v, existing),
    });
    if (raw === null) return;
    const p = raw.trim();
    try {
      await actions.writeFile(project.id, p, starterContent(p));
      open(project.id, p);
    } catch (e) {
      actions.toast(errorMessage(e, `Couldn’t create ${p}.`), 'error');
    }
  };

  const fileMenu = async (p: string) => {
    const choice = await openMenu(
      [
        { id: 'open', label: 'Open', icon: FileCode },
        { id: 'delete', label: 'Delete file', icon: Trash, danger: true, disabled: writing },
      ],
      { title: p },
    );
    if (choice === 'open') open(project.id, p);
    if (choice === 'delete') await deleteFile(project.id, p);
  };

  return (
    <div class="sd-scroll">
      <div class="sd-pad sd-files">
        <div class="sd-files__head">
          <div class="sd-files__meta">
            {paths.length} {paths.length === 1 ? 'file' : 'files'} · {formatBytes(totalBytes)}
          </div>
          <Button size="sm" icon={FilePlus} onClick={() => void newFile()} disabled={writing}>
            New file
          </Button>
        </div>
        {writing && <ReadOnlyBanner />}
        {paths.length === 0 ? (
          <EmptyState icon={FileCode} title="No files yet">
            Claude writes the project’s files here as it builds. You can also start one yourself.
          </EmptyState>
        ) : (
          <ul class="sd-files__list">
            {paths.map((p) => {
              const f = project.files[p];
              const st = fileStats(f);
              const Icon = LANG_ICONS[languageOf(p)];
              const errs = errorsForFile(errors, p).length;
              return (
                <li key={p} class="sd-file">
                  <button type="button" class="sd-file__main" onClick={() => open(project.id, p)}>
                    <span class={cx('sd-file__icon', `sd-file__icon--${languageOf(p)}`)} aria-hidden="true">
                      <Icon size={16} />
                    </span>
                    <span class="sd-file__text">
                      <span class="sd-file__path">
                        {p}
                        {drafts[p] !== undefined && <span class="sd-dot" aria-label="Unsaved changes" />}
                      </span>
                      <span class="sd-file__sub">
                        {formatBytes(st.bytes)} · {st.lines} {st.lines === 1 ? 'line' : 'lines'}
                      </span>
                    </span>
                    {errs > 0 && (
                      <Badge tone="danger" icon={TriangleExclamationPoint}>
                        {errs}
                      </Badge>
                    )}
                  </button>
                  <IconButton icon={Ellipsis} label={`More for ${p}`} onClick={() => void fileMenu(p)} />
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

async function deleteFile(projectId: ID, path: string) {
  const ok = await confirmDialog({ title: `Delete ${path}?`, message: 'You can bring it back by restoring an earlier version in History.', confirmLabel: 'Delete', danger: true });
  if (!ok) return;
  actions.haptic('medium');
  setCodeDraft(projectId, path, undefined);
  if (openFile.peek()[projectId] === path) open(projectId, undefined);
  fireAndForget(() => actions.deleteFile(projectId, path));
}

function ReadOnlyBanner() {
  return (
    <div class="sd-banner sd-banner--accent" role="status">
      <Lock size={16} aria-hidden="true" />
      <span class="sd-banner__text">Claude is editing files right now — editing is paused until the run finishes.</span>
    </div>
  );
}

// ───────────── editor ─────────────

interface DraftMeta {
  /** updatedAt of the file revision the draft started from. */
  base: number;
}
const draftBases = new Map<string, DraftMeta>();

function FileEditor({ project, path, file, writing }: { project: Project; path: string; file: ProjectFile | undefined; writing: boolean }) {
  const key = `${project.id}\u0000${path}`;
  const draft = codeDrafts.value[project.id]?.[path];
  const saved = file?.content ?? '';
  const text = draft ?? saved;
  const dirty = draft !== undefined && draft !== saved;
  const [saving, setSaving] = useState(false);
  const [syntax, setSyntax] = useState<SyntaxProblem | null>(null);
  const [reveal, setReveal] = useState<{ line: number; seq: number } | undefined>(undefined);
  const runtimeErrors = useComputed(() => errorsForFile(previewState.value?.errors ?? [], path)).value;
  const lang = languageOf(path);
  const base = draftBases.get(key)?.base;
  const conflict = dirty && !!file && base !== undefined && file.updatedAt !== base;

  // Live syntax check for scripts (acorn; debounced).
  useEffect(() => {
    if (lang !== 'js') return;
    let alive = true;
    const t = setTimeout(() => {
      checkJsSyntax(text).then(
        (p) => alive && setSyntax(p),
        () => alive && setSyntax(null),
      );
    }, 450);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [text, lang]);

  const edit = (v: string) => {
    if (!draftBases.has(key)) draftBases.set(key, { base: file?.updatedAt ?? 0 });
    setCodeDraft(project.id, path, v === saved ? undefined : v);
    if (v === saved) draftBases.delete(key);
  };
  const revert = () => {
    setCodeDraft(project.id, path, undefined);
    draftBases.delete(key);
  };
  const save = async () => {
    if (!dirty || saving) return;
    setSaving(true);
    try {
      await actions.writeFile(project.id, path, text);
      setCodeDraft(project.id, path, undefined);
      draftBases.delete(key);
      actions.haptic('success');
      actions.toast(`Saved ${path}`, 'success', { timeoutMs: 1800 });
    } catch (e) {
      actions.toast(errorMessage(e, `Couldn’t save ${path}.`), 'error');
    } finally {
      setSaving(false);
    }
  };

  const errorLines = [...(syntax ? [syntax.line] : []), ...runtimeErrors.map((e) => e.line ?? 0)];
  const firstRuntime = runtimeErrors.find((e) => e.line);

  return (
    <div class="sd-code">
      <div class="sd-code__bar">
        <IconButton icon={ChevronLeft} label="All files" onClick={() => open(project.id, undefined)} />
        <div class="sd-code__name">
          <span class="sd-code__path">{path}</span>
          <span class="sd-code__state">{!file ? 'Deleted — save to restore' : dirty ? 'Edited' : `${fileStats(file).lines} lines`}</span>
        </div>
        {dirty && <IconButton icon={Undo2} label="Revert changes" onClick={revert} />}
        <Button size="sm" variant={dirty ? 'primary' : 'secondary'} icon={Save} onClick={() => void save()} disabled={!dirty || writing} loading={saving}>
          Save
        </Button>
      </div>
      {writing && (
        <div class="sd-code__notice">
          <ReadOnlyBanner />
        </div>
      )}
      {conflict && (
        <div class="sd-code__notice">
          <div class="sd-banner sd-banner--warn" role="alert">
            <TriangleExclamationPoint size={16} aria-hidden="true" />
            <span class="sd-banner__text">Claude changed this file since you started editing.</span>
            <Button size="sm" onClick={revert}>
              Use theirs
            </Button>
          </div>
        </div>
      )}
      {(syntax || firstRuntime) && (
        <div class="sd-code__errors" role="alert">
          {syntax && (
            <button type="button" class="sd-code__err" onClick={() => setReveal({ line: syntax.line, seq: Date.now() })}>
              <TriangleExclamationPoint size={14} aria-hidden="true" />
              <span>
                <b>Line {syntax.line}:</b> {syntax.message}
              </span>
            </button>
          )}
          {!syntax && firstRuntime && (
            <button type="button" class="sd-code__err" onClick={() => setReveal({ line: firstRuntime.line ?? 1, seq: Date.now() })}>
              <TriangleExclamationPoint size={14} aria-hidden="true" />
              <span>
                <b>Line {firstRuntime.line}:</b> {firstRuntime.message}
                {runtimeErrors.length > 1 ? ` (+${runtimeErrors.length - 1} more)` : ''}
              </span>
            </button>
          )}
        </div>
      )}
      <CodeEditor value={text} onChange={edit} readOnly={writing} errorLines={errorLines} label={`Contents of ${path}`} revealLine={reveal} />
    </div>
  );
}
