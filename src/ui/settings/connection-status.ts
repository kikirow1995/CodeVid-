/** The Claude connection state as a key status line (shared by onboarding and settings). */
import { connectionState } from '../../app/state';
import type { KeyStatus } from './SecretField';

export function connectionKeyStatus(): KeyStatus | undefined {
  const c = connectionState.value;
  if (c.status === 'checking') return { tone: 'checking', text: c.message || 'Checking…' };
  if (c.status === 'ok') return { tone: 'ok', text: c.message || 'Connected' };
  if (c.status === 'error') return { tone: 'error', text: c.message || "Couldn't connect. Check your key." };
  return undefined;
}
