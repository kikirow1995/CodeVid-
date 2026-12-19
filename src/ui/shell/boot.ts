/** App start: run actions.init() and surface a failure that happened before app-core could report it. */
import { signal } from '@preact/signals';
import { actions } from '../../app/actions';
import { errorMessage } from './guard';

/**
 * Set when actions.init() itself throws/rejects (app-core normally reports fatal problems through
 * state.appError; this is the shell's own fallback so the splash never spins forever).
 */
export const bootFailure = signal<string | null>(null);

export async function startApp(): Promise<void> {
  bootFailure.value = null;
  try {
    await actions.init();
  } catch (e) {
    bootFailure.value = errorMessage(e);
  }
}
