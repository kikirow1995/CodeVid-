import { describe, expect, it } from 'vitest';
import type { ModelInfo, RunDecision } from '../../../types';
import {
  buildFixPrompt,
  codeTail,
  decisionNeeds,
  decisionSummary,
  decodePartialJsonString,
  describeToolCall,
  errorLocation,
  partialJsonField,
  shortModelName,
  textTail,
  flattenProse,
  toolKind,
} from './run-format';

const opus: ModelInfo = {
  id: 'claude-opus-5-5',
  displayName: 'Claude Opus 5.5',
  family: 'opus',
  tier: 'max',
  version: 5.5,
  lifecycle: 'active',
  efforts: ['low', 'medium', 'high', 'max'],
  adaptiveThinking: true,
  vision: true,
  structuredOutputs: true,
  source: 'api',
};

describe('model names', () => {
  it('prefers the catalogue display name', () => {
    expect(shortModelName('claude-opus-5-5', [opus])).toBe('Opus 5.5');
  });
  it('parses common id shapes', () => {
    expect(shortModelName('claude-opus-5-5')).toBe('Opus 5.5');
    expect(shortModelName('claude-sonnet-4-5-20250929')).toBe('Sonnet 4.5');
    expect(shortModelName('claude-3-5-haiku-20241022')).toBe('Haiku 3.5');
    expect(shortModelName('claude-fable-1')).toBe('Fable 1');
    expect(shortModelName('some-other-model')).toBe('some-other-model');
    expect(shortModelName('claude-app:complex')).toBe('Newest strong model');
  });
});

describe('decision summary', () => {
  const d: RunDecision = {
    kind: 'game',
    complexity: 'moderate',
    leadModel: 'claude-opus-5-5',
    workerModel: 'claude-sonnet-5',
    leadEffort: 'high',
    agents: 3,
    needs: { threeD: false, game: true, voice: false, music: true, sfx: true, realisticMedia: false },
    reasoning: 'A small arcade game.',
    auto: { model: true, effort: true, agents: true, kind: true },
  };
  it('reads like "Auto: Opus 5.5 · high · 3 agents"', () => {
    expect(decisionSummary(d, [opus]).text).toBe('Auto: Opus 5.5 · high · 3 agents · workers Sonnet 5');
    expect(decisionSummary({ ...d, auto: { model: false, effort: false, agents: false, kind: false }, workerModel: d.leadModel, agents: 1 }, [opus]).text).toBe('Opus 5.5 · high · 1 agent');
  });
  it('lists needs', () => {
    expect(decisionNeeds(d)).toEqual(['Game logic', 'Music', 'Sound FX']);
  });
});

describe('streamed text', () => {
  it('keeps a word-aligned tail', () => {
    const long = 'word '.repeat(100);
    const tail = textTail(long, 40);
    expect(tail.startsWith('…word')).toBe(true);
    expect(tail.length).toBeLessThanOrEqual(41);
    expect(textTail('  short   text ')).toBe('short text');
  });
  it('keeps the last lines of code', () => {
    const code = Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n');
    expect(codeTail(code, 3)).toBe('line 27\nline 28\nline 29');
  });
});

describe('partial JSON', () => {
  it('decodes escapes and stops at a dangling escape', () => {
    expect(decodePartialJsonString('a\\nb\\t\\"c\\\\')).toBe('a\nb\t"c\\');
    expect(decodePartialJsonString('abc\\')).toBe('abc');
    expect(decodePartialJsonString('\\u00e9t\\u00')).toBe('ét');
  });
  it('reads complete and unterminated string fields', () => {
    const json = '{"path":"scene.js","content":"const a = 1;\\nconst b';
    expect(partialJsonField(json, 'path')).toEqual({ value: 'scene.js', complete: true });
    expect(partialJsonField(json, 'content')).toEqual({ value: 'const a = 1;\nconst b', complete: false });
    expect(partialJsonField(json, 'missing')).toBeUndefined();
  });
});

describe('tool calls', () => {
  it('classifies tool names', () => {
    expect(toolKind('write_file')).toBe('write');
    expect(toolKind('edit_file')).toBe('edit');
    expect(toolKind('str_replace')).toBe('edit');
    expect(toolKind('read_file')).toBe('read');
    expect(toolKind('list_files')).toBe('list');
    expect(toolKind('delete_file')).toBe('delete');
    expect(toolKind('generate_image')).toBe('media');
    expect(toolKind('generateSpeech')).toBe('media');
    expect(toolKind('run_headless')).toBe('test');
    expect(toolKind('search_shortcuts')).toBe('search');
    expect(toolKind('save_shortcut')).toBe('shortcut');
    expect(toolKind('think')).toBe('other');
  });
  it('describes a streaming file write with its live content', () => {
    const v = describeToolCall({ name: 'write_file', status: 'streaming', inputPreview: '{"path":"scene.js","content":"CV.onDraw((ctx, t) => {\\n  ctx.fill' });
    expect(v).toMatchObject({ kind: 'write', verb: 'Writing', target: 'scene.js' });
    expect(v.code).toBe('CV.onDraw((ctx, t) => {\n  ctx.fill');
  });
  it('uses past tense when finished and humanizes unknown tools', () => {
    expect(describeToolCall({ name: 'write_file', status: 'done', inputPreview: '{"path":"a.js"}' }).verb).toBe('Wrote');
    expect(describeToolCall({ name: 'plan_shots', status: 'done', inputPreview: '' }).verb).toBe('Plan shots');
    expect(describeToolCall({ name: 'generate_image', status: 'running', inputPreview: '{"name":"hero.png","prompt":"x"}' })).toMatchObject({ verb: 'Generating', target: 'hero.png' });
    expect(describeToolCall({ name: 'search_shortcuts', status: 'done', inputPreview: '{"query":"neon"}' }).target).toBe('“neon”');
  });
});

describe('fix prompt', () => {
  it('lists unique errors with locations', () => {
    const errs = [
      { message: 'TypeError: x is undefined', source: 'https://host/scene.js?v=2', line: 12, column: 5, kind: 'error' as const, t: 1 },
      { message: 'TypeError: x is undefined', source: 'https://host/scene.js?v=2', line: 12, column: 5, kind: 'error' as const, t: 2 },
      { message: 'boom', kind: 'unhandledrejection' as const, t: 3, count: 3 },
    ];
    expect(errorLocation(errs[0])).toBe('scene.js:12:5');
    const p = buildFixPrompt(errs);
    expect(p).toContain('2 errors');
    expect(p).toContain('- scene.js:12:5 — TypeError: x is undefined');
    expect(p).toContain('- boom (×3)');
    expect(p.match(/scene\.js/g)?.length).toBe(1);
  });
  it('caps the list', () => {
    const errs = Array.from({ length: 12 }, (_, i) => ({ message: `e${i}`, kind: 'error' as const, t: i }));
    expect(buildFixPrompt(errs, 5)).toContain('(+7 more)');
  });
});

describe('flattenProse', () => {
  it('keeps line breaks readable and drops markdown markers', () => {
    expect(flattenProse('Ran 15 s without errors · 3 frames\nVisual review 8/10: looks good')).toBe('Ran 15 s without errors · 3 frames · Visual review 8/10: looks good');
    expect(flattenProse('**Neon Pulse** is ready.\n\nTry `CV.lib.beatRings`.')).toBe('Neon Pulse is ready. Try CV.lib.beatRings.');
    expect(flattenProse('## Plan\n- title card\n- music')).toBe('Plan · title card · music');
  });
});
