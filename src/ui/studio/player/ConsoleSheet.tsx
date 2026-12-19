/** Console sheet: preview errors (with file:line) and logs, plus "Ask Claude to fix". */
import { useState } from 'preact/hooks';
import { Copy, RefreshCw, TriangleExclamationPoint, Wand } from 'lucide-preact';
import type { ID } from '../../../types';
import type { PreviewError, PreviewLog } from '../../../types';
import { actions } from '../../../app/actions';
import { currentRuns } from '../../../app/state';
import { Badge, Button, EmptyState, Segmented, openSheet } from '../../kit';
import { buildFixPrompt, errorLocation } from '../lib/run-format';
import { isActiveRun } from '../lib/run-steps';
import { copyText, fireAndForget } from '../lib/safe';
import { previewController, previewState } from '../store';
import './Player.css';

type Pane = 'errors' | 'logs';

export function openConsole(projectId: ID): void {
  void openSheet<void>((close) => <ConsoleBody projectId={projectId} onDone={() => close()} />, { title: 'Console' });
}

function ConsoleBody({ projectId, onDone }: { projectId: ID; onDone: () => void }) {
  const state = previewState.value;
  const errors = state?.errors ?? [];
  const logs = state?.logs ?? [];
  const [pane, setPane] = useState<Pane>(errors.length || !logs.length ? 'errors' : 'logs');
  const running = currentRuns.value.some((r) => r.projectId === projectId && isActiveRun(r));

  const fix = () => {
    if (!errors.length) return;
    actions.haptic('light');
    fireAndForget(() => actions.startRun({ prompt: buildFixPrompt(errors) }));
    onDone();
  };
  const copyAll = async () => {
    const text = pane === 'errors' ? errors.map((e) => `${errorLocation(e) ?? ''} ${e.message}`.trim()).join('\n') : logs.map((l) => `[${l.level}] ${l.text}`).join('\n');
    const ok = await copyText(text);
    actions.toast(ok ? 'Copied to the clipboard' : 'Couldn’t copy — select the text instead', ok ? 'success' : 'warn');
  };

  return (
    <div class="sd-console">
      <Segmented<Pane>
        label="Console view"
        value={pane}
        onChange={setPane}
        options={[
          { value: 'errors', label: `Errors${errors.length ? ` (${errors.length})` : ''}` },
          { value: 'logs', label: `Logs${logs.length ? ` (${logs.length})` : ''}` },
        ]}
      />
      {pane === 'errors' ? (
        errors.length ? (
          <ul class="sd-console__list">
            {errors.map((e, i) => (
              <ErrorRow key={i} error={e} />
            ))}
          </ul>
        ) : (
          <EmptyState icon={TriangleExclamationPoint} title="No errors">
            The preview is running cleanly.
          </EmptyState>
        )
      ) : logs.length ? (
        <ul class="sd-console__list sd-console__list--logs">
          {logs.slice(-200).map((l, i) => (
            <LogRow key={i} entry={l} />
          ))}
        </ul>
      ) : (
        <EmptyState title="No logs yet">Messages from console.log in the project appear here.</EmptyState>
      )}
      <div class="sd-console__actions">
        <Button size="sm" icon={RefreshCw} onClick={() => previewController.current?.reload()}>
          Reload
        </Button>
        <Button size="sm" icon={Copy} onClick={() => void copyAll()} disabled={pane === 'errors' ? !errors.length : !logs.length}>
          Copy
        </Button>
        {errors.length > 0 && (
          <Button size="sm" variant="primary" icon={Wand} onClick={fix} disabled={running} title={running ? 'Wait for the current run to finish' : undefined}>
            Ask Claude to fix
          </Button>
        )}
      </div>
    </div>
  );
}

function ErrorRow({ error }: { error: PreviewError }) {
  const [open, setOpen] = useState(false);
  const where = errorLocation(error);
  return (
    <li class="sd-console__item">
      <div class="sd-console__head">
        <Badge tone="danger">{error.kind === 'unhandledrejection' ? 'promise' : error.kind}</Badge>
        {where && <code class="sd-console__where">{where}</code>}
        {error.count && error.count > 1 ? <span class="sd-console__count">×{error.count}</span> : null}
        <span class="sd-console__t">{error.t.toFixed(1)}s</span>
      </div>
      <p class="sd-console__msg">{error.message}</p>
      {error.stack && (
        <>
          <button type="button" class="sd-linkbtn" onClick={() => setOpen(!open)} aria-expanded={open}>
            {open ? 'Hide stack' : 'Show stack'}
          </button>
          {open && <pre class="sd-console__stack">{error.stack}</pre>}
        </>
      )}
    </li>
  );
}

function LogRow({ entry }: { entry: PreviewLog }) {
  return (
    <li class={`sd-console__log sd-console__log--${entry.level}`}>
      <span class="sd-console__t">{entry.t.toFixed(1)}s</span>
      <span class="sd-console__text">{entry.text}</span>
    </li>
  );
}
