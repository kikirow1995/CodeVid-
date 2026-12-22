/**
 * Hash routing: #/projects, #/studio/<id>[/<tab>], #/shortcuts[/<id>], #/settings[/<section>], #/onboarding.
 *
 * Every in-app navigation is a real history entry stamped with its depth ({ cv: n }), so the
 * Android back button and iOS swipe-back walk the app naturally, and back() knows whether there
 * is an in-app entry to return to or must fall back to the parent screen.
 */
import { route, type Route, type StudioTab } from './state';

type SettingsSection = NonNullable<Extract<Route, { name: 'settings' }>['section']>;

const STUDIO_TABS: readonly StudioTab[] = ['chat', 'code', 'assets', 'history'];
const SETTINGS_SECTIONS: readonly SettingsSection[] = ['connection', 'models', 'providers', 'learning', 'quality', 'interface', 'defaults', 'storage', 'about'];

const decode = (part: string) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};

/** '#/studio/abc/code' → { name: 'studio', projectId: 'abc', tab: 'code' }. Unknown → null; empty → projects. */
export function parseHash(hash: string): Route | null {
  const path = hash.replace(/^#/, '').split('?')[0];
  const parts = path.split('/').filter(Boolean).map(decode);
  if (parts.length === 0) return { name: 'projects' };
  const [head, a, b] = parts;
  switch (head) {
    case 'projects':
      return { name: 'projects' };
    case 'onboarding':
      return { name: 'onboarding' };
    case 'studio': {
      if (!a) return { name: 'projects' };
      const tab = STUDIO_TABS.find((t) => t === b);
      return tab ? { name: 'studio', projectId: a, tab } : { name: 'studio', projectId: a };
    }
    case 'shortcuts':
      return a ? { name: 'shortcuts', shortcutId: a } : { name: 'shortcuts' };
    case 'settings': {
      const section = SETTINGS_SECTIONS.find((s) => s === a);
      return section ? { name: 'settings', section } : { name: 'settings' };
    }
    default:
      return null;
  }
}

export function formatRoute(r: Route): string {
  const enc = encodeURIComponent;
  switch (r.name) {
    case 'projects':
      return '#/projects';
    case 'onboarding':
      return '#/onboarding';
    case 'studio':
      return `#/studio/${enc(r.projectId)}${r.tab ? `/${r.tab}` : ''}`;
    case 'shortcuts':
      return r.shortcutId ? `#/shortcuts/${enc(r.shortcutId)}` : '#/shortcuts';
    case 'settings':
      return r.section ? `#/settings/${r.section}` : '#/settings';
  }
}

export const sameRoute = (a: Route, b: Route): boolean => formatRoute(a) === formatRoute(b);

/** Where "back" leads when there is no in-app history entry (deep link / fresh launch). */
export function parentRoute(r: Route): Route | null {
  switch (r.name) {
    case 'studio':
      return { name: 'projects' };
    case 'shortcuts':
      return r.shortcutId ? { name: 'shortcuts' } : { name: 'projects' };
    case 'settings':
      return r.section ? { name: 'settings' } : { name: 'projects' };
    default:
      return null;
  }
}

interface HistoryStamp {
  cv: number;
}

const depthOf = (state: unknown): number | undefined => {
  const cv = (state as Partial<HistoryStamp> | null)?.cv;
  return typeof cv === 'number' && cv >= 0 ? cv : undefined;
};

let depth = 0;
let listening = false;
let onChange: ((next: Route, prev: Route) => void) | undefined;

function urlFor(r: Route, dropParams: readonly string[] = []): string {
  const search = new URLSearchParams(location.search);
  for (const p of dropParams) search.delete(p);
  const query = search.toString();
  return `${location.pathname}${query ? `?${query}` : ''}${formatRoute(r)}`;
}

function setRoute(next: Route): void {
  const prev = route.peek();
  if (sameRoute(prev, next)) return;
  route.value = next;
  onChange?.(next, prev);
}

function syncFromLocation(state: unknown): void {
  const stamped = depthOf(state);
  if (stamped === undefined) {
    // A plain fragment navigation (link click / typed URL): stamp it as one level deeper.
    depth += 1;
    history.replaceState({ ...(state as object | null), cv: depth } satisfies HistoryStamp, '', location.href);
  } else {
    depth = stamped;
  }
  const parsed = parseHash(location.hash);
  if (!parsed) {
    const fallback: Route = { name: 'projects' };
    history.replaceState({ cv: depth } satisfies HistoryStamp, '', urlFor(fallback));
    setRoute(fallback);
    return;
  }
  setRoute(parsed);
}

const onPopState = (e: PopStateEvent) => syncFromLocation(e.state);
const onHashChange = () => {
  // popstate already handled this entry in browsers that fire both; only react to a real difference.
  const parsed = parseHash(location.hash);
  if (!parsed || !sameRoute(parsed, route.peek())) syncFromLocation(history.state);
};

export interface RouterOptions {
  /** Query parameters consumed at startup (deep-link intents) and removed from the URL. */
  dropParams?: readonly string[];
  /** Called after every route change (navigation or history). */
  onChange?(next: Route, prev: Route): void;
}

/** The screens above a route, outermost first: #/settings/models → [projects, settings]. */
function ancestors(r: Route): Route[] {
  const chain: Route[] = [];
  for (let up = parentRoute(r); up; up = parentRoute(up)) chain.unshift(up);
  return chain;
}

/**
 * Install the router with the initial route (replaces the current history entry). Idempotent.
 * A cold start on an inner screen (deep link, restored tab) gets the screens above it as history
 * entries, so the system back button leads there instead of closing the installed app.
 */
export function startRouter(initial: Route, opts: RouterOptions = {}): void {
  onChange = opts.onChange;
  const known = depthOf(history.state);
  const above = known === undefined ? ancestors(initial) : [];
  if (above.length) {
    [...above, initial].forEach((r, i) => {
      const stamp: HistoryStamp = { cv: i };
      if (i === 0) history.replaceState(stamp, '', urlFor(r, opts.dropParams));
      else history.pushState(stamp, '', urlFor(r));
    });
    depth = above.length;
  } else {
    depth = known ?? 0;
    history.replaceState({ ...(history.state as object | null), cv: depth } satisfies HistoryStamp, '', urlFor(initial, opts.dropParams));
  }
  setRoute(initial);
  if (!listening) {
    listening = true;
    window.addEventListener('popstate', onPopState);
    window.addEventListener('hashchange', onHashChange);
  }
}

export function stopRouter(): void {
  window.removeEventListener('popstate', onPopState);
  window.removeEventListener('hashchange', onHashChange);
  listening = false;
  onChange = undefined;
}

/** The route the app would show for the current URL (without touching history). */
export function routeFromLocation(): Route {
  return parseHash(typeof location === 'undefined' ? '' : location.hash) ?? { name: 'projects' };
}

export function navigateTo(next: Route, opts: { replace?: boolean } = {}): void {
  if (sameRoute(next, route.peek())) return;
  if (opts.replace) {
    history.replaceState({ cv: depth } satisfies HistoryStamp, '', urlFor(next));
  } else {
    depth += 1;
    history.pushState({ cv: depth } satisfies HistoryStamp, '', urlFor(next));
  }
  setRoute(next);
}

/** history.back() when an in-app entry exists; otherwise go to the parent screen in place. */
export function goBack(): void {
  if (depth > 0) {
    history.back();
    return;
  }
  const parent = parentRoute(route.peek());
  if (parent) navigateTo(parent, { replace: true });
}

/** Current in-app history depth (tests / diagnostics). */
export function historyDepth(): number {
  return depth;
}
