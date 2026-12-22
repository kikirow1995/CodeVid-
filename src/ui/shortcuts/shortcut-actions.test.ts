import { describe, expect, it } from 'vitest';
import { importSummary, isImportedProposal } from './shortcut-actions';

describe('importSummary', () => {
  it('counts what was added, updated and skipped', () => {
    expect(importSummary({ added: 3, updated: 1, skipped: 2 })).toEqual({ text: 'Imported shortcuts: 3 added, 1 updated, 2 skipped.', tone: 'success' });
    expect(importSummary({ added: 0, updated: 0, skipped: 0 })).toEqual({ text: 'Nothing new to import.', tone: 'info' });
    expect(importSummary({ added: 0, updated: 0, skipped: 4 }).tone).toBe('info');
  });

  it('says that items which would change existing shortcuts wait for review', () => {
    // `added` includes the proposals.
    const one = importSummary({ added: 1, updated: 0, skipped: 0, proposed: 1 });
    expect(one).toEqual({ text: '1 would change a shortcut you already have: review it in the Learning inbox before it is used.', tone: 'success' });
    expect(importSummary({ added: 5, updated: 0, skipped: 0, proposed: 2 }).text).toBe(
      'Imported shortcuts: 3 added. 2 would change shortcuts you already have: review them in the Learning inbox before they are used.',
    );
  });
});

describe('isImportedProposal', () => {
  const entry = (note: string) => [{ version: 1, content: '', updatedAt: 0, note }];
  it('tells imported updates from learned ones', () => {
    expect(isImportedProposal({ status: 'pending', history: entry('Proposed update of "lowerThird" — Imported from a file') })).toBe(true);
    expect(isImportedProposal({ status: 'pending', history: entry('Proposed update of "lowerThird" — Learned from a run') })).toBe(false);
    expect(isImportedProposal({ status: 'active', history: entry('Imported from a file') })).toBe(false);
  });
});
