/** Offline notice (and a short "back online" confirmation). Transient on full-screen routes so it never blocks work. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { Wifi, WifiOff } from 'lucide-preact';
import { online, storageInfo } from '../../app/state';
import { cx } from '../kit';

const BACK_ONLINE_MS = 2500;
const TRANSIENT_MS = 6000;

export function OfflineBanner({ transient }: { transient: boolean }) {
  const isOnline = online.value;
  const [backOnline, setBackOnline] = useState(false);
  const [expired, setExpired] = useState(false);
  const wasOffline = useRef(!isOnline);

  useEffect(() => {
    setExpired(false);
    if (isOnline) {
      if (!wasOffline.current) return;
      wasOffline.current = false;
      setBackOnline(true);
      const t = setTimeout(() => setBackOnline(false), BACK_ONLINE_MS);
      return () => clearTimeout(t);
    }
    wasOffline.current = true;
    setBackOnline(false);
    if (!transient) return;
    const t = setTimeout(() => setExpired(true), TRANSIENT_MS);
    return () => clearTimeout(t);
  }, [isOnline, transient]);

  if (isOnline && !backOnline) return null;
  if (!isOnline && expired) return null;
  return (
    <div class={cx('sh-banner', 'sh-banner--pill', isOnline ? 'sh-banner--online' : 'sh-banner--offline')} role="status">
      <span class="sh-banner__icon">{isOnline ? <Wifi size={16} aria-hidden="true" /> : <WifiOff size={16} aria-hidden="true" />}</span>
      <span class="sh-banner__text">
        {isOnline ? (
          <strong>Back online</strong>
        ) : (
          <>
            <strong>You're offline</strong>
            <span>{storageInfo.value.persistent ? 'Projects are safe on this device.' : 'Keep CodeVid open so nothing is lost.'} Building needs a connection.</span>
          </>
        )}
      </span>
    </div>
  );
}
