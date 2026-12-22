/** Fatal start-up error (storage broken, init failed): retry, or wipe local data as a last resort. */
import { useState } from 'preact/hooks';
import { RotateCw, Trash2, TriangleAlert } from 'lucide-preact';
import { Button } from '../kit';
import { errorMessage } from './guard';
import { confirmReset, resetEverything } from './reset';

/** The title already says it: drop a repeated "CodeVid couldn't start:" prefix from the reason. */
export function fatalReason(message: string): string {
  return message.replace(/^\s*CodeVid couldn['’]t start[:.]?\s*/i, '').trim() || message;
}

export function FatalScreen({ message }: { message: string }) {
  const [busy, setBusy] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  const reset = async () => {
    if (!(await confirmReset())) return;
    setBusy(true);
    setResetError(null);
    try {
      await resetEverything();
    } catch (e) {
      setBusy(false);
      setResetError(`Couldn't reset: ${errorMessage(e).replace(/\.$/, '')}. Clear this site's data in your browser settings instead.`);
    }
  };

  return (
    <main class="sh-fatal" role="alert">
      <div class="sh-fatal__icon">
        <TriangleAlert size={30} aria-hidden="true" />
      </div>
      <h1 class="sh-fatal__title">CodeVid couldn't start</h1>
      <p class="sh-fatal__message">{fatalReason(message)}</p>
      <p class="sh-fatal__hint">
        This can happen in private browsing, when the device is out of space, or after a browser update. Reloading usually fixes it.
      </p>
      <div class="sh-fatal__actions">
        <Button variant="primary" size="lg" block icon={RotateCw} onClick={() => location.reload()} disabled={busy}>
          Try again
        </Button>
        <Button variant="danger" block icon={Trash2} onClick={() => void reset()} loading={busy}>
          Reset app…
        </Button>
      </div>
      {resetError && <p class="sh-fatal__reset-error">{resetError}</p>}
    </main>
  );
}
