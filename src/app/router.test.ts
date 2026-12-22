import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { formatRoute, goBack, historyDepth, navigateTo, parentRoute, parseHash, startRouter, stopRouter } from './router';
import { route, type Route } from './state';

describe('parseHash / formatRoute', () => {
  const cases: [string, Route][] = [
    ['#/projects', { name: 'projects' }],
    ['#/onboarding', { name: 'onboarding' }],
    ['#/studio/abc-123', { name: 'studio', projectId: 'abc-123' }],
    ['#/studio/abc-123/code', { name: 'studio', projectId: 'abc-123', tab: 'code' }],
    ['#/shortcuts', { name: 'shortcuts' }],
    ['#/shortcuts/s%201', { name: 'shortcuts', shortcutId: 's 1' }],
    ['#/settings', { name: 'settings' }],
    ['#/settings/providers', { name: 'settings', section: 'providers' }],
  ];

  it.each(cases)('round-trips %s', (hash, expected) => {
    expect(parseHash(hash)).toEqual(expected);
    expect(formatRoute(expected)).toBe(hash);
  });

  it('handles empty, unknown and partial hashes', () => {
    expect(parseHash('')).toEqual({ name: 'projects' });
    expect(parseHash('#/')).toEqual({ name: 'projects' });
    expect(parseHash('#/nope')).toBeNull();
    expect(parseHash('#/studio')).toEqual({ name: 'projects' });
    expect(parseHash('#/studio/x/bogus')).toEqual({ name: 'studio', projectId: 'x' });
    expect(parseHash('#/settings/bogus')).toEqual({ name: 'settings' });
  });

  it('knows parent screens', () => {
    expect(parentRoute({ name: 'studio', projectId: 'x' })).toEqual({ name: 'projects' });
    expect(parentRoute({ name: 'settings', section: 'models' })).toEqual({ name: 'settings' });
    expect(parentRoute({ name: 'shortcuts', shortcutId: 'a' })).toEqual({ name: 'shortcuts' });
    expect(parentRoute({ name: 'projects' })).toBeNull();
  });
});

describe('history binding', () => {
  beforeEach(() => {
    history.replaceState(null, '', '/app/?new=video#/projects');
    route.value = { name: 'projects' };
  });
  afterEach(() => stopRouter());

  it('starts from the initial route, drops consumed params and pushes entries', () => {
    startRouter({ name: 'projects' }, { dropParams: ['new'] });
    expect(location.search).toBe('');
    expect(location.hash).toBe('#/projects');
    expect(historyDepth()).toBe(0);

    navigateTo({ name: 'studio', projectId: 'p1' });
    expect(route.value).toEqual({ name: 'studio', projectId: 'p1' });
    expect(location.hash).toBe('#/studio/p1');
    expect(historyDepth()).toBe(1);
    expect(history.state).toEqual({ cv: 1 });

    navigateTo({ name: 'studio', projectId: 'p1', tab: 'code' }, { replace: true });
    expect(location.hash).toBe('#/studio/p1/code');
    expect(historyDepth()).toBe(1);

    // Same route again: no new entry.
    navigateTo({ name: 'studio', projectId: 'p1', tab: 'code' });
    expect(historyDepth()).toBe(1);
  });

  it('a cold start on an inner screen puts the screens above it into history', () => {
    const entries: string[] = [];
    const original = { push: history.pushState.bind(history), replace: history.replaceState.bind(history) };
    history.replaceState(null, '', '/app/?new=video#/settings/models');
    const record = (kind: 'push' | 'replace') => (state: unknown, title: string, url?: string | URL | null) => {
      entries.push(`${kind} ${(state as { cv: number }).cv} ${url}`);
      original[kind](state, title, url);
    };
    history.pushState = record('push');
    history.replaceState = record('replace');
    try {
      startRouter({ name: 'settings', section: 'models' }, { dropParams: ['new'] });
    } finally {
      history.pushState = original.push;
      history.replaceState = original.replace;
    }
    expect(entries).toEqual(['replace 0 /app/#/projects', 'push 1 /app/#/settings', 'push 2 /app/#/settings/models']);
    expect(historyDepth()).toBe(2);
    expect(route.value).toEqual({ name: 'settings', section: 'models' });

    // The system back button lands on the screen above.
    window.dispatchEvent(new PopStateEvent('popstate', { state: { cv: 1 } }));
    expect(historyDepth()).toBe(1);
  });

  it('a reload keeps the history entries it has', () => {
    history.replaceState({ cv: 3 }, '', '/app/#/studio/p1/code');
    startRouter({ name: 'studio', projectId: 'p1', tab: 'code' });
    expect(historyDepth()).toBe(3);
    expect(history.state).toEqual({ cv: 3 });
  });

  it('back() falls back to the parent screen when there is no in-app entry', () => {
    history.replaceState({ cv: 0 }, '', '/app/#/settings/models');
    startRouter({ name: 'settings', section: 'models' });
    goBack();
    expect(route.value).toEqual({ name: 'settings' });
    expect(location.hash).toBe('#/settings');
    goBack();
    expect(route.value).toEqual({ name: 'projects' });
  });

  it('follows popstate (Android back / swipe-back) and reports changes', () => {
    const seen: string[] = [];
    startRouter({ name: 'projects' }, { onChange: (next) => seen.push(formatRoute(next)) });
    navigateTo({ name: 'settings' });
    // Simulate the browser restoring the previous entry.
    history.replaceState({ cv: 0 }, '', '/app/#/projects');
    window.dispatchEvent(new PopStateEvent('popstate', { state: { cv: 0 } }));
    expect(route.value).toEqual({ name: 'projects' });
    expect(historyDepth()).toBe(0);
    expect(seen).toEqual(['#/settings', '#/projects']);
  });

  it('stamps plain fragment navigations and repairs unknown hashes', () => {
    startRouter({ name: 'projects' });
    history.pushState(null, '', '/app/#/shortcuts');
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    expect(route.value).toEqual({ name: 'shortcuts' });
    expect(historyDepth()).toBe(1);
    history.pushState(null, '', '/app/#/garbage');
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    expect(route.value).toEqual({ name: 'projects' });
    expect(location.hash).toBe('#/projects');
  });
});
