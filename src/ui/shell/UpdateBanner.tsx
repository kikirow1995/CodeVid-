/** "New version ready - Reload" when the service worker has an update waiting. */
import { signal } from '@preact/signals';
import { Sparkles, X } from 'lucide-preact';
import { actions } from '../../app/actions';
import { updateReady } from '../../app/state';
import { Button, IconButton } from '../kit';

/** "Later" lasts for this session. */
const snoozed = signal(false);

/** applyUpdate waits (with a "Reload anyway" toast) while builds or exports are running. */
export function applyUpdateSafely(): void {
  try {
    actions.applyUpdate();
  } catch {
    location.reload();
  }
}

export function UpdateBanner() {
  if (!updateReady.value || snoozed.value) return null;
  return (
    <div class="sh-banner sh-banner--update" role="status">
      <span class="sh-banner__icon sh-banner__icon--accent">
        <Sparkles size={18} aria-hidden="true" />
      </span>
      <span class="sh-banner__text">
        <strong>New version ready</strong>
        <span>Reload to update. Your work is saved.</span>
      </span>
      <Button size="sm" variant="primary" onClick={applyUpdateSafely}>
        Reload
      </Button>
      <IconButton icon={X} label="Remind me later" size="sm" onClick={() => (snoozed.value = true)} />
    </div>
  );
}
