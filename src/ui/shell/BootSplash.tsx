/** Shown until appReady: brand mark with a gentle "recording" pulse; offers a reload if start-up stalls. */
import { useEffect, useState } from 'preact/hooks';
import { RotateCw } from 'lucide-preact';
import { startupNote } from '../../app/state';
import { Button } from '../kit';
import { BrandMark, Wordmark } from './Brand';

const SLOW_MS = 12_000;

export function BootSplash() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(t);
  }, []);
  return (
    <div class="sh-splash" role="status" aria-live="polite" aria-label="Starting CodeVid Studio">
      <div class="sh-splash__stage">
        <span class="sh-splash__glow" aria-hidden="true" />
        <BrandMark size={84} class="sh-splash__mark" />
      </div>
      <div class="sh-splash__name">
        <Wordmark />
      </div>
      <div class="sh-splash__bar" aria-hidden="true">
        <span />
      </div>
      {startupNote.value && <p class="sh-splash__note">{startupNote.value}</p>}
      {slow && (
        <div class="sh-splash__slow">
          <p>This is taking longer than usual.</p>
          <Button size="sm" icon={RotateCw} onClick={() => location.reload()}>
            Reload
          </Button>
        </div>
      )}
    </div>
  );
}
