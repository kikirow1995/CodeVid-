/** Shown where keys are entered when other sites of the same account could read them (app/shared-origin.ts). */
import { TriangleAlert } from 'lucide-preact';
import { sharedOrigin } from '../../app/shared-origin';
import { Note } from './parts';

export function SharedOriginNote() {
  const shared = sharedOrigin();
  if (!shared) return null;
  return (
    <Note icon={TriangleAlert} tone="warn">
      Every site published from this {shared.service} account shares the address {shared.host}, so another site there could read keys saved here. If you publish other sites, give CodeVid
      its own domain first.
    </Note>
  );
}
