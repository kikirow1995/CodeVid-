/** Inside Claude, work is kept in the user's Claude account as well: how that is going, in words. */
import { useEffect, useState } from 'preact/hooks';
import { CloudAlert, CloudOff } from 'lucide-preact';
import type { AccountStatus } from '../../app/account/sync';
import { accountStatus, storageInfo } from '../../app/state';
import { cx, pluralize, Spinner } from '../kit';

interface Notice {
  text: string;
  tone: 'busy' | 'muted' | 'warn';
  /** Wait this long before saying it: most of these pass at once. */
  afterMs: number;
}

/** Some browsers keep nothing for pages inside Claude: there, work that isn't in the account goes with the page. */
const kept = () => storageInfo.value.persistent;

export const accountWaiting = () =>
  `Your Claude account isn't answering. ${kept() ? 'Your changes are kept here, and saved there when it does.' : 'Keep CodeVid open: your changes are saved there when it does.'}`;
export const accountFull = () =>
  `Your Claude account has no room left for CodeVid, so new changes ${kept() ? 'stay on this device' : 'last only until you close CodeVid'}. Delete projects or uploads you no longer need.`;
export const notInAccount = () => `Your work is kept only in this ${kept() ? 'browser' : 'tab'}, not in your Claude account. Export projects you want to keep.`;

/** What to say on the projects screen; null while all is well. */
export function accountNotice(status: AccountStatus | null): Notice | null {
  if (!status) return null;
  if (status.incoming > 0 && status.state !== 'waiting') return { text: `Getting ${pluralize(status.incoming, 'project')} from your Claude account…`, tone: 'busy', afterMs: 0 };
  switch (status.state) {
    case 'connecting':
      return { text: 'Looking for your projects in your Claude account…', tone: 'busy', afterMs: 1500 };
    case 'waiting':
      return { text: accountWaiting(), tone: 'muted', afterMs: 5000 };
    case 'full':
      return { text: accountFull(), tone: 'warn', afterMs: 0 };
    case 'readonly':
    case 'off':
      return { text: notInAccount(), tone: 'muted', afterMs: 0 };
    default:
      return null;
  }
}

export function AccountNotice() {
  const notice = accountNotice(accountStatus.value);
  const [due, setDue] = useState<string | null>(null);
  const { text, afterMs = 0 } = notice ?? {};
  useEffect(() => {
    if (!text || !afterMs) return;
    const t = setTimeout(() => setDue(text), afterMs);
    return () => {
      clearTimeout(t);
      setDue(null);
    };
  }, [text, afterMs]);
  if (!notice || (notice.afterMs > 0 && due !== notice.text)) return null;
  const Icon = notice.tone === 'warn' ? CloudAlert : CloudOff;
  return (
    <p class={cx('sh-account', `sh-account--${notice.tone}`)} role="status">
      {notice.tone === 'busy' ? <Spinner size={16} /> : <Icon size={16} aria-hidden="true" />}
      <span>{notice.text}</span>
    </p>
  );
}
