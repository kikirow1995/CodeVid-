import { describe, expect, it } from 'vitest';
import type { AccountStatus } from '../../app/account/sync';
import { storageInfo } from '../../app/state';
import type { RunState } from '../../types';
import { accountNotice } from './account';
import { badgeText } from './pending-shortcuts';
import { detectPlatform, installHintMode } from './platform';
import { busyProjectIds, runPhaseLabel, runPillLabel, runsOutsideStudio, workingAgentCount } from './runs';
import { swipeOutcome } from './toast-gesture';
import { computeKeyboard, isEditable } from './viewport';

const UA = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
  iphoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  ipadOs: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15',
  instagram: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 360.0.0.0',
  android: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  samsung: 'Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36',
  desktopChrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  firefox: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
};

describe('detectPlatform', () => {
  it('recognises iOS browsers, iPadOS desktop mode and in-app browsers', () => {
    expect(detectPlatform({ userAgent: UA.iphone })).toEqual({ os: 'ios', browser: 'safari' });
    expect(detectPlatform({ userAgent: UA.iphoneChrome })).toEqual({ os: 'ios', browser: 'chrome' });
    expect(detectPlatform({ userAgent: UA.ipadOs, maxTouchPoints: 5 })).toEqual({ os: 'ios', browser: 'safari' });
    expect(detectPlatform({ userAgent: UA.ipadOs, maxTouchPoints: 0 }).os).toBe('other');
    expect(detectPlatform({ userAgent: UA.instagram }).browser).toBe('in-app');
  });

  it('recognises Android and desktop browsers', () => {
    expect(detectPlatform({ userAgent: UA.android })).toEqual({ os: 'android', browser: 'chrome' });
    expect(detectPlatform({ userAgent: UA.samsung })).toEqual({ os: 'android', browser: 'samsung' });
    expect(detectPlatform({ userAgent: UA.desktopChrome })).toEqual({ os: 'other', browser: 'chrome' });
    expect(detectPlatform({ userAgent: UA.firefox })).toEqual({ os: 'other', browser: 'firefox' });
  });
});

describe('installHintMode', () => {
  const env = { standalone: false, inClaudeApp: false, hasPrompt: false };
  it('offers the browser prompt when one is available', () => {
    expect(installHintMode(detectPlatform({ userAgent: UA.android }), { ...env, hasPrompt: true })).toBe('prompt');
    expect(installHintMode(detectPlatform({ userAgent: UA.desktopChrome }), { ...env, hasPrompt: true })).toBe('prompt');
  });
  it('shows the Add to Home Screen steps only in iOS Safari', () => {
    expect(installHintMode(detectPlatform({ userAgent: UA.iphone }), env)).toBe('ios');
    expect(installHintMode(detectPlatform({ userAgent: UA.instagram }), env)).toBeNull();
  });
  it('stays quiet when installed, inside Claude, or without a way to install', () => {
    expect(installHintMode(detectPlatform({ userAgent: UA.iphone }), { ...env, standalone: true })).toBeNull();
    expect(installHintMode(detectPlatform({ userAgent: UA.android }), { ...env, hasPrompt: true, inClaudeApp: true })).toBeNull();
    expect(installHintMode(detectPlatform({ userAgent: UA.firefox }), env)).toBeNull();
  });
});

describe('accountNotice', () => {
  const says = (state: AccountStatus['state'], incoming = 0) => accountNotice({ state, incoming, mediaBytes: 0 })?.text ?? null;

  it('is quiet while all is well, and counts what is on its way', () => {
    expect(accountNotice(null)).toBeNull();
    expect(says('saved')).toBeNull();
    expect(says('saving')).toBeNull();
    expect(says('saving', 2)).toMatch(/Getting 2 projects/);
    expect(says('waiting', 2)).toMatch(/isn't answering/);
  });

  it('promises to keep work here only in a browser that keeps it', () => {
    storageInfo.value = { persistent: true };
    expect(says('waiting')).toMatch(/kept here/);
    expect(says('full')).toMatch(/stay on this device/);
    expect(says('off')).toMatch(/only in this browser/);
    storageInfo.value = { persistent: false };
    expect(says('waiting')).toMatch(/Keep CodeVid open/);
    expect(says('full')).toMatch(/last only until you close CodeVid/);
    expect(says('readonly')).toMatch(/only in this tab/);
    storageInfo.value = { persistent: true };
  });
});

describe('computeKeyboard', () => {
  const base = { innerHeight: 844, vvHeight: 844, vvOffsetTop: 0, baselineHeight: 844, editableFocused: false, coarse: true };
  it('measures the keyboard from the visual viewport', () => {
    expect(computeKeyboard({ ...base, vvHeight: 500, editableFocused: true })).toEqual({ inset: 344, open: true });
  });
  it('ignores small viewport changes such as browser toolbars', () => {
    expect(computeKeyboard({ ...base, vvHeight: 790 }).inset).toBe(0);
  });
  it('treats a focused field on a touch device as typing even when the layout viewport resized instead', () => {
    expect(computeKeyboard({ ...base, innerHeight: 500, vvHeight: 500, editableFocused: true })).toEqual({ inset: 0, open: true });
    expect(computeKeyboard({ ...base, editableFocused: true, coarse: false }).open).toBe(false);
    expect(computeKeyboard(base).open).toBe(false);
  });
});

describe('isEditable', () => {
  it('knows which elements raise a keyboard', () => {
    const text = document.createElement('input');
    const box = document.createElement('input');
    box.type = 'checkbox';
    const area = document.createElement('textarea');
    const locked = document.createElement('textarea');
    locked.readOnly = true;
    expect(isEditable(text)).toBe(true);
    expect(isEditable(box)).toBe(false);
    expect(isEditable(area)).toBe(true);
    expect(isEditable(locked)).toBe(false);
    expect(isEditable(document.createElement('button'))).toBe(false);
    expect(isEditable(null)).toBe(false);
  });
});

function run(partial: Partial<RunState> & Pick<RunState, 'id' | 'projectId'>): RunState {
  return {
    request: { prompt: 'x' } as RunState['request'],
    status: 'building',
    agents: [],
    usage: {} as unknown as RunState['usage'],
    learnedShortcuts: [],
    pendingMedia: 0,
    log: [],
    startedAt: 0,
    ...partial,
  };
}

const agent = (status: RunState['agents'][number]['status']) => ({ status }) as RunState['agents'][number];

describe('run labels', () => {
  it('labels phases in plain words', () => {
    expect(runPhaseLabel('queued')).toBe('Starting…');
    expect(runPhaseLabel('integrating')).toBe('Assembling…');
    expect(runPhaseLabel('error')).toBe('Failed');
  });
  it('counts working agents, falling back to the plan', () => {
    expect(workingAgentCount(run({ id: 'r', projectId: 'p', agents: [agent('running'), agent('running'), agent('done')] }))).toBe(2);
    expect(workingAgentCount(run({ id: 'r', projectId: 'p', decision: { agents: 4 } as RunState['decision'] }))).toBe(4);
    expect(workingAgentCount(run({ id: 'r', projectId: 'p' }))).toBe(0);
  });
  it('builds the pill label', () => {
    expect(runPillLabel(run({ id: 'r', projectId: 'p', agents: [agent('running'), agent('running')] }))).toBe('Building… 2 agents');
    expect(runPillLabel(run({ id: 'r', projectId: 'p', status: 'testing', agents: [agent('running')] }))).toBe('Testing… 1 agent');
    expect(runPillLabel(run({ id: 'r', projectId: 'p', status: 'planning' }))).toBe('Planning…');
  });
  it('hides runs of the project whose studio is open, newest first', () => {
    const a = run({ id: 'a', projectId: 'p1', startedAt: 1 });
    const b = run({ id: 'b', projectId: 'p2', startedAt: 5 });
    const c = run({ id: 'c', projectId: 'p3', startedAt: 3 });
    expect(runsOutsideStudio([a, b, c], { name: 'projects' }).map((r) => r.id)).toEqual(['b', 'c', 'a']);
    expect(runsOutsideStudio([a, b, c], { name: 'studio', projectId: 'p2' }).map((r) => r.id)).toEqual(['c', 'a']);
    expect([...busyProjectIds([a, b, run({ id: 'd', projectId: 'p1' })])].sort()).toEqual(['p1', 'p2']);
  });
});

describe('swipeOutcome', () => {
  it('dismisses on a clear sideways swipe', () => {
    expect(swipeOutcome(-80, 5, 'bottom')).toBe('left');
    expect(swipeOutcome(90, -10, 'top')).toBe('right');
  });
  it('dismisses toward the nearest screen edge', () => {
    expect(swipeOutcome(0, 40, 'bottom')).toBe('edge');
    expect(swipeOutcome(0, -40, 'top')).toBe('edge');
    expect(swipeOutcome(0, -40, 'bottom')).toBeNull();
  });
  it('snaps back on small or diagonal drags', () => {
    expect(swipeOutcome(30, 10, 'bottom')).toBeNull();
    expect(swipeOutcome(75, 90, 'top')).toBeNull();
  });
});

describe('badgeText', () => {
  it('caps large counts', () => {
    expect(badgeText(7)).toBe('7');
    expect(badgeText(99)).toBe('99');
    expect(badgeText(120)).toBe('99+');
  });
});

describe('scrub', () => {
  it('masks key-shaped strings before logging', async () => {
    const { scrub } = await import('./guard');
    expect(scrub('failed with sk-ant-api03-abcdefgh123 at x')).toBe('failed with •••• at x');
    expect(scrub('google AIzaSyD-1234567890abc')).toBe('google ••••');
    expect(scrub('nothing secret here')).toBe('nothing secret here');
  });
});
