/** App-core internal activity state (wake lock, reload guards) and page-level side effects. */
import { computed, signal } from '@preact/signals';
import { activeRuns, exportJobs } from './state';

/** The orchestrator reports work in flight (OrchestratorDeps.onRunActive). */
export const orchestratorBusy = signal(false);
/** Manual media generations in flight. */
export const mediaInFlight = signal(0);

/** Long work is running: keep the screen awake, warn before leaving. */
export const busy = computed(
  () => orchestratorBusy.value || activeRuns.value.length > 0 || mediaInFlight.value > 0 || exportJobs.value.some((j) => j.status === 'running'),
);

/** Page navigation side effects (overridable in tests). */
export const page = {
  reload(): void {
    window.location.reload();
  },
  /** Reload at the app's start URL (no hash, no query). */
  restart(): void {
    window.location.replace(window.location.pathname);
  },
};
