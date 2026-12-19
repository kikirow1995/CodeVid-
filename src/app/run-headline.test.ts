import { describe, expect, it } from 'vitest';
import { summaryHeadline } from './actions-runs';

describe('summaryHeadline', () => {
  it('keeps the first clause of the summary, without markdown', () => {
    expect(summaryHeadline('**Neon Pulse** is ready: an 8-second title sting where NEON PULSE slides up letter by letter.')).toBe('Neon Pulse is ready.');
    expect(summaryHeadline('Your game is ready — press play to try it')).toBe('Your game is ready.');
    expect(summaryHeadline('I fixed the bug in main.js. The title now fades.')).toBe('I fixed the bug in main.js.');
    expect(summaryHeadline('\n## Done!\nMore text')).toBe('Done!');
  });

  it('caps long clauses at a word boundary', () => {
    const h = summaryHeadline(`A ${'very '.repeat(40)}long sentence without a stop`);
    expect(h.length).toBeLessThanOrEqual(91);
    expect(h.endsWith('…')).toBe(true);
  });

  it('is empty for an empty summary', () => {
    expect(summaryHeadline(undefined)).toBe('');
    expect(summaryHeadline('   ')).toBe('');
  });
});
