import { describe, expect, it } from 'vitest';
import type { ChatMessage, ProjectFile, ProjectVersion, Settings } from '../../../types';
import { DEFAULT_SETTINGS } from '../../../app/defaults';
import { buildFeed, feedSignature, runsWithSummaryMessage } from './feed';
import { createUpdateScheduler, isBenignPreviewError, previewSignature, withoutBenignErrors, type SchedulerTimers } from './preview-sync';
import type { PreviewState } from '../../../services';
import { aspectValue, extrapolateTime, fitPlayer, formatClock, isPortraitAspect } from './player-layout';
import { checkJsSyntax, countLines, errorsForFile, fileStats, sortPaths, starterContent, validateNewPath } from './code-utils';
import { suggestAssetName, uniqueName, usageSnippet, validateAssetName, assetMetaLine, assetUsages, guessCapability, sourceLabel, sortAssets } from './asset-utils';
import { changeLabel, diffFiles, runHeadline, versionRows } from './history-utils';
import { buildStartRunInput, clampEffortChoice, diffOverrides, effortsFor, resolveRunConfig, summarizeRunConfig } from './run-config';

const msg = (id: string, role: ChatMessage['role'], createdAt: number, runId?: string): ChatMessage => ({ id, role, text: id, createdAt, runId });

describe('feed', () => {
  it('anchors run cards after the user message that started them', () => {
    const items = buildFeed([msg('u1', 'user', 10, 'r1'), msg('a1', 'assistant', 50, 'r1'), msg('u2', 'user', 60, 'r2')], [
      { id: 'r1', startedAt: 5 }, // started before the message was stored — still anchored
      { id: 'r2', startedAt: 61 },
    ]);
    expect(feedSignature(items)).toBe('msg:u1|run:r1|msg:a1|msg:u2|run:r2');
  });
  it('merges unanchored runs by time and places them before their summary', () => {
    const items = buildFeed([msg('u1', 'user', 10), msg('s1', 'system', 30), msg('a2', 'assistant', 90, 'r2')], [
      { id: 'r1', startedAt: 20 },
      { id: 'r2', startedAt: 100 },
      { id: 'r3', startedAt: 200 },
    ]);
    expect(feedSignature(items)).toBe('msg:u1|run:r1|msg:s1|run:r2|msg:a2|run:r3');
  });
  it('knows which runs already have an assistant summary', () => {
    expect([...runsWithSummaryMessage([msg('a', 'assistant', 1, 'r1'), msg('b', 'user', 2, 'r2')])]).toEqual(['r1']);
  });
});

const file = (path: string, content: string, updatedAt = 1): ProjectFile => ({ path, content, updatedAt });

describe('preview sync', () => {
  const base = { id: 'p', aspect: '16:9' as const, style: 'auto' as const, durationSec: 10, files: { 'main.js': file('main.js', 'a') }, assets: [] };
  it('ignores pending assets but not file revisions', () => {
    const sig = previewSignature(base);
    expect(previewSignature({ ...base, assets: [{ id: 'x', name: 'x.png', kind: 'image', mime: 'image/png', size: 0, source: 'generated', status: 'pending', createdAt: 1 }] })).toBe(sig);
    expect(previewSignature({ ...base, files: { 'main.js': file('main.js', 'ab', 2) } })).not.toBe(sig);
  });

  function fakeTimers() {
    let now = 0;
    let seq = 0;
    const queue = new Map<number, { at: number; fn: () => void }>();
    const timers: SchedulerTimers = {
      now: () => now,
      setTimeout: (fn, ms) => {
        queue.set(++seq, { at: now + ms, fn });
        return seq;
      },
      clearTimeout: (h) => void queue.delete(h as number),
    };
    const advance = (ms: number) => {
      const end = now + ms;
      for (;;) {
        const next = [...queue.entries()].sort((a, b) => a[1].at - b[1].at)[0];
        if (!next || next[1].at > end) break;
        now = next[1].at;
        queue.delete(next[0]);
        next[1].fn();
      }
      now = end;
    };
    return { timers, advance };
  }

  it('debounces idle edits', () => {
    const { timers, advance } = fakeTimers();
    let applied = 0;
    const s = createUpdateScheduler(() => applied++, { timers });
    s.request(false);
    advance(300);
    s.request(false);
    advance(300);
    expect(applied).toBe(0);
    advance(150);
    expect(applied).toBe(1);
  });

  it('throttles during a run without starving', () => {
    const { timers, advance } = fakeTimers();
    const times: number[] = [];
    const s = createUpdateScheduler(() => times.push(timers.now()), { timers });
    for (let t = 0; t < 7000; t += 100) {
      s.request(true);
      advance(100);
    }
    expect(times.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(2000);
    s.request(true);
    s.flush();
    expect(s.pending).toBe(false);
  });
});

describe('benign preview errors', () => {
  const state = (messages: string[]): PreviewState => ({
    status: 'running',
    time: 0,
    duration: 6,
    playing: true,
    fps: 60,
    muted: true,
    audioLocked: false,
    errors: messages.map((message) => ({ message, kind: 'error' as const, t: 1 })),
    logs: [],
    loadCount: 1,
  });

  it('recognises ResizeObserver loop noise only', () => {
    expect(isBenignPreviewError('ResizeObserver loop completed with undelivered notifications.')).toBe(true);
    expect(isBenignPreviewError('ResizeObserver loop limit exceeded')).toBe(true);
    expect(isBenignPreviewError("TypeError: Cannot read properties of undefined (reading 'width')")).toBe(false);
    expect(isBenignPreviewError(undefined)).toBe(false);
  });

  it('drops them and keeps the same object when there are none', () => {
    const clean = state(['Boom']);
    expect(withoutBenignErrors(clean)).toBe(clean);
    const noisy = state(['ResizeObserver loop completed with undelivered notifications.', 'Boom']);
    const out = withoutBenignErrors(noisy);
    expect(out.errors.map((e) => e.message)).toEqual(['Boom']);
    expect(noisy.errors).toHaveLength(2);
  });
});

describe('player layout', () => {
  it('parses aspects', () => {
    expect(aspectValue('9:16')).toBeCloseTo(0.5625);
    expect(aspectValue('nonsense')).toBeCloseTo(16 / 9);
    expect(isPortraitAspect('4:5')).toBe(true);
    expect(isPortraitAspect('1:1')).toBe(false);
  });
  it('fits landscape to the width and caps portrait height', () => {
    expect(fitPlayer('16:9', 390, 844)).toEqual({ width: 390, height: 219 });
    const p = fitPlayer('9:16', 390, 844);
    expect(p.height).toBe(464);
    expect(p.width).toBe(261);
  });
  it('formats clocks and extrapolates', () => {
    expect(formatClock(7.9)).toBe('0:07');
    expect(formatClock(3725)).toBe('1:02:05');
    expect(formatClock(undefined)).toBe('0:00');
    expect(extrapolateTime(1, 0, 500, true, 10)).toBeCloseTo(1.5);
    expect(extrapolateTime(9.9, 0, 900, true, 10)).toBe(10);
    expect(extrapolateTime(1, 0, 500, false, 10)).toBe(1);
  });
});

describe('code utils', () => {
  it('counts lines and caches stats', () => {
    expect(countLines('')).toBe(0);
    expect(countLines('a')).toBe(1);
    expect(countLines('a\nb\n')).toBe(2);
    const f = file('x.js', 'é\n');
    expect(fileStats(f)).toEqual({ bytes: 3, lines: 1 });
  });
  it('orders paths like the preview loads them', () => {
    expect(sortPaths(['main.js', 'b.js', 'style.css', 'index.html', 'a.js', 'notes.md'])).toEqual(['index.html', 'style.css', 'a.js', 'b.js', 'main.js', 'notes.md']);
  });
  it('validates new paths', () => {
    expect(validateNewPath('scenes/intro.js', [])).toBeNull();
    expect(validateNewPath('/abs.js', [])).toMatch(/leading/);
    expect(validateNewPath('../up.js', [])).toMatch(/\.\./);
    expect(validateNewPath('noext', [])).toMatch(/extension/);
    expect(validateNewPath('main.js', ['main.js'])).toMatch(/exists/);
    expect(starterContent('a.js')).toContain('Classic script');
  });
  it('matches errors to files', () => {
    const errs = [
      { message: 'a', source: 'scene.js', line: 1, kind: 'error' as const, t: 0 },
      { message: 'b', source: 'https://x/lib/scene.js', line: 2, kind: 'error' as const, t: 0 },
      { message: 'c', source: 'main.js', kind: 'error' as const, t: 0 },
    ];
    expect(errorsForFile(errs, 'scene.js').map((e) => e.message)).toEqual(['a']);
    expect(errorsForFile(errs, 'lib/scene.js').map((e) => e.message)).toEqual(['b']);
  });
  it('checks JS syntax with acorn', async () => {
    expect(await checkJsSyntax('const a = 1;\nfunction f() { return a; }')).toBeNull();
    const bad = await checkJsSyntax('const a = 1;\nconst = 2;');
    expect(bad).toMatchObject({ line: 2 });
    expect(bad?.message).not.toMatch(/\(\d+:\d+\)/);
  });
});

describe('asset utils', () => {
  it('suggests unique names from prompts', () => {
    expect(suggestAssetName('A neon city skyline at night, rain', 'image')).toBe('neon-city-skyline-night.png');
    expect(suggestAssetName('', 'music')).toBe('music.mp3');
    expect(suggestAssetName('Crowd cheering', 'sound', ['crowd-cheering.mp3'])).toBe('crowd-cheering-2.mp3');
    expect(uniqueName('a.png', ['a.png', 'a-2.png'])).toBe('a-3.png');
  });
  it('validates names and builds snippets', () => {
    expect(validateAssetName('hero.png', ['hero.png'], 'hero.png')).toBeNull();
    expect(validateAssetName('hero.png', ['hero.png'])).toMatch(/already/);
    expect(validateAssetName('../x', [])).toMatch(/simple/);
    expect(usageSnippet({ name: "it's.mp3", kind: 'audio' })).toBe("CV.audio.play('it\\'s.mp3');");
    expect(usageSnippet({ name: 'data.bin', kind: 'other' })).toBe("CV.asset('data.bin')");
    expect(assetMetaLine({ kind: 'audio', size: 2048, duration: 12, status: 'ready' })).toBe('Audio · 0:12 · 2.0 KB');
  });
  it('finds where an asset is used and labels its source', () => {
    const files = {
      'scene.js': { content: "CV.draw.image('hero.png', 0, 0);" },
      'main.js': { content: 'const s = "hero.png";' },
      'other.js': { content: "CV.asset('hero.png.bak')" },
    };
    expect(assetUsages(files, 'hero.png')).toEqual(['main.js', 'scene.js']);
    expect(assetUsages(files, '')).toEqual([]);
    expect(sourceLabel({ source: 'generated', provider: 'openai:gpt-image-1' })).toBe('Generated with OpenAI · gpt-image-1');
    expect(sourceLabel({ source: 'upload' })).toBe('Uploaded');
    expect(guessCapability({ kind: 'audio', name: 'theme-music.mp3' })).toBe('music');
    expect(guessCapability({ kind: 'audio', name: 'narration-1.mp3', prompt: 'Narrator voice' })).toBe('speech');
    expect(guessCapability({ kind: 'audio', name: 'door.mp3', prompt: 'creaky door' })).toBe('sound');
    expect(guessCapability({ kind: 'image', name: 'x.png' })).toBe('image');
  });
  it('keeps in-flight generations first, then newest', () => {
    const list = [
      { id: 'a', status: 'ready' as const, createdAt: 3 },
      { id: 'b', status: 'pending' as const, createdAt: 1 },
      { id: 'c', status: 'failed' as const, createdAt: 2 },
      { id: 'd', status: 'ready' as const, createdAt: 5 },
    ];
    expect(sortAssets(list).map((a) => a.id)).toEqual(['b', 'c', 'd', 'a']);
  });
});

describe('history utils', () => {
  it('diffs versions newest first', () => {
    const v = (id: string, at: number, files: Record<string, ProjectFile>): ProjectVersion => ({ id, createdAt: at, label: id, files });
    const rows = versionRows([
      v('v1', 1, { 'a.js': file('a.js', '1'), 'b.js': file('b.js', '1') }),
      v('v2', 2, { 'a.js': file('a.js', '2'), 'c.js': file('c.js', '1') }),
    ]);
    expect(rows[0].version.id).toBe('v2');
    expect(rows[0].changes).toEqual({ added: ['c.js'], removed: ['b.js'], modified: ['a.js'] });
    expect(changeLabel(rows[0])).toBe('3 files changed');
    expect(changeLabel(rows[1])).toBe('First version · 2 files');
    expect(diffFiles(undefined, {}).added).toEqual([]);
  });
  it('picks a headline for runs', () => {
    expect(runHeadline({ summary: '## Built a **neon** runner\nmore', request: { prompt: 'x' } as never })).toBe('Built a neon runner');
    expect(runHeadline({ request: { prompt: 'Make it rain' } as never })).toBe('Make it rain');
  });
});

describe('run config', () => {
  const settings: Settings = { ...DEFAULT_SETTINGS, run: { ...DEFAULT_SETTINGS.run, model: 'claude-opus-5-5' } };
  const project = { kind: 'game' as const, style: 'pixel-art' as const, aspect: '9:16' as const, durationSec: undefined };
  it('resolves overrides over project over settings', () => {
    const c = resolveRunConfig(project, settings, { prefs: { agents: 3 } });
    expect(c).toMatchObject({ kind: 'game', style: 'pixel-art', aspect: '9:16', durationSec: 15, model: 'claude-opus-5-5', agents: 3, effort: 'auto' });
    expect(summarizeRunConfig(c)).toBe('Game · Opus 5.5 · 3 agents · 9:16');
    expect(summarizeRunConfig(resolveRunConfig(null, DEFAULT_SETTINGS, null))).toBe('Auto · 16:9');
  });
  it('diffs against the baseline and builds the run input', () => {
    const baseline = resolveRunConfig(project, settings, null);
    expect(diffOverrides(baseline, baseline)).toBeNull();
    const o = diffOverrides({ ...baseline, aspect: '1:1', effort: 'high' }, baseline);
    expect(o).toEqual({ aspect: '1:1', prefs: { effort: 'high' } });
    expect(buildStartRunInput('  hi ', ['a1'], o)).toEqual({ prompt: 'hi', attachments: ['a1'], aspect: '1:1', prefs: { effort: 'high' } });
    expect(buildStartRunInput('x', [], null)).toEqual({ prompt: 'x' });
  });
  it('offers the efforts of the chosen model', () => {
    const models = [{ id: 'm', efforts: ['low', 'high'] }] as never;
    expect(effortsFor('m', models, ['low', 'medium', 'high'])).toEqual(['low', 'high']);
    expect(effortsFor('auto', models, ['low', 'medium'])).toEqual(['low', 'medium']);
    expect(clampEffortChoice('medium', ['low', 'high'])).toBe('auto');
    expect(clampEffortChoice('high', ['low', 'high'])).toBe('high');
  });
});
