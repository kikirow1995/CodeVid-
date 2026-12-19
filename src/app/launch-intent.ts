/**
 * Deep-link intents from the Home Screen shortcuts in the manifest ("New video" → ./?new=video).
 * Consumed once at startup; deferred until onboarding is complete.
 */
import type { ProjectKind } from '../types';
import type { AppActions } from './actions-types';
import { isProjectKind } from './project-model';

export const INTENT_PARAMS = ['new'] as const;

export interface LaunchIntent {
  newProject: ProjectKind;
}

export function readLaunchIntent(search: string): LaunchIntent | null {
  const kind = new URLSearchParams(search).get('new');
  if (!kind) return null;
  return { newProject: isProjectKind(kind) ? kind : 'auto' };
}

let pending: LaunchIntent | null = null;

export function deferIntent(intent: LaunchIntent | null): void {
  pending = intent;
}

export function takeDeferredIntent(): LaunchIntent | null {
  const intent = pending;
  pending = null;
  return intent;
}

/** Create the project the shortcut asked for and open it in place of the current screen. */
export async function runIntent(actions: AppActions, intent: LaunchIntent): Promise<void> {
  const project = await actions.createProject({ kind: intent.newProject });
  actions.navigate({ name: 'studio', projectId: project.id }, { replace: true });
}
