/** CodeVid brand mark ("<▶": code + video) and wordmark. */
import { useId } from 'preact/hooks';

export function BrandMark({ size = 32, class: klass }: { size?: number; class?: string }) {
  const gid = `sh-brand-${useId()}`;
  return (
    <svg class={klass} width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={gid} x1="4" y1="2" x2="44" y2="46" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="#ff8a3d" />
          <stop offset="0.55" stop-color="#ff4f3f" />
          <stop offset="1" stop-color="#e8265a" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="44" height="44" rx="14" fill={`url(#${gid})`} />
      <path d="M16.5 17.5 10.5 24l6 6.5" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" />
      <path
        class="sh-brand__play"
        d="M21.5 15.6c0-1.5 1.6-2.4 2.9-1.7l13.2 8.4c1.2.8 1.2 2.6 0 3.4l-13.2 8.4c-1.3.8-2.9-.1-2.9-1.7Z"
        fill="#fff"
      />
    </svg>
  );
}

export function Wordmark({ studio = true }: { studio?: boolean }) {
  return (
    <span class="sh-wordmark">
      CodeVid{studio && <span class="sh-wordmark__studio"> Studio</span>}
    </span>
  );
}
