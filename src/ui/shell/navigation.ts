/** Navigation helpers shared by the shell screens. */
import { actions } from '../../app/actions';
import { currentProject, route, type Route } from '../../app/state';
import type { ID } from '../../types';
import { attempt, errorMessage, scrub } from './guard';

export type TabName = 'projects' | 'shortcuts' | 'settings';
export const TAB_ROUTES: readonly TabName[] = ['projects', 'shortcuts', 'settings'];

export function isTabRoute(r: Route): r is Extract<Route, { name: TabName }> {
  return (TAB_ROUTES as readonly string[]).includes(r.name);
}

/** Identity of the screen a route shows (studio per project; settings sections share one screen). */
export function routeKey(r: Route): string {
  return r.name === 'studio' ? `studio:${r.projectId}` : r.name;
}

export function navigate(r: Route, opts?: { replace?: boolean }): void {
  try {
    actions.navigate(r, opts);
  } catch (e) {
    console.error('navigate failed:', scrub(errorMessage(e)));
  }
}

/**
 * Open a project in the Studio. Loads it (unless it's already the open project) and makes sure the
 * route ends up on its studio, whether or not openProject navigates by itself.
 */
export async function openStudio(projectId: ID): Promise<boolean> {
  if (currentProject.value?.id !== projectId) {
    await attempt(() => actions.openProject(projectId), "Couldn't open the project");
    if (currentProject.value?.id !== projectId && !isStudioOf(projectId)) return false;
  }
  if (!isStudioOf(projectId)) navigate({ name: 'studio', projectId });
  return true;
}

function isStudioOf(projectId: ID): boolean {
  const r = route.value;
  return r.name === 'studio' && r.projectId === projectId;
}

export function documentTitleFor(r: Route, projectTitle?: string): string {
  switch (r.name) {
    case 'onboarding':
      return 'Welcome · CodeVid Studio';
    case 'projects':
      return 'CodeVid Studio';
    case 'studio':
      return projectTitle ? `${projectTitle} · CodeVid` : 'Studio · CodeVid';
    case 'shortcuts':
      return 'Shortcuts · CodeVid';
    case 'settings':
      return 'Settings · CodeVid';
  }
}
