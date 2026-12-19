/** One project tile: thumbnail at its aspect, kind badge, title, relative time, building indicator, ⋯ menu (also long-press). */
import { memo } from 'preact/compat';
import { useRef, useState } from 'preact/hooks';
import { Ellipsis } from 'lucide-preact';
import type { ProjectSummary } from '../../types';
import { cx, formatRelative } from '../kit';
import { tick } from '../shell/guard';
import { cssAspect } from './project-list';
import { kindIcon, kindLabel, kindTone } from './kinds';

const LONG_PRESS_MS = 480;

export interface ProjectCardProps {
  project: ProjectSummary;
  busy: boolean;
  /** Just duplicated/imported: briefly highlighted. */
  fresh?: boolean;
  /** Changes every minute so relative times refresh without re-rendering on every signal change. */
  now: number;
  onOpen: (p: ProjectSummary) => void;
  onMenu: (p: ProjectSummary) => void;
}

function ProjectCardImpl({ project: p, busy, fresh, now, onOpen, onMenu }: ProjectCardProps) {
  const [loaded, setLoaded] = useState(false);
  const [broken, setBroken] = useState(false);
  const press = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  const longPressed = useRef(false);
  const Icon = kindIcon(p.kind, p.aspect);
  const label = kindLabel(p.kind, p.aspect);
  const thumb = p.thumbnail && !broken ? p.thumbnail : undefined;

  const cancelPress = () => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  };
  const onPointerDown = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    longPressed.current = false;
    cancelPress();
    press.current = {
      x: e.clientX,
      y: e.clientY,
      timer: setTimeout(() => {
        press.current = null;
        longPressed.current = true;
        tick('medium');
        onMenu(p);
      }, LONG_PRESS_MS),
    };
  };
  const onPointerMove = (e: PointerEvent) => {
    if (press.current && Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > 10) cancelPress();
  };
  const onClick = () => {
    if (longPressed.current) {
      longPressed.current = false; // the long-press already opened the menu
      return;
    }
    onOpen(p);
  };
  const onContextMenu = (e: MouseEvent) => {
    e.preventDefault();
    cancelPress();
    if (longPressed.current) return;
    longPressed.current = true;
    onMenu(p);
  };

  return (
    <article class={cx('pj-card', busy && 'pj-card--busy', fresh && 'pj-card--fresh')} data-project-id={p.id}>
      <button
        type="button"
        class="pj-card__open"
        onClick={onClick}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={cancelPress}
        onPointerCancel={cancelPress}
        onPointerLeave={cancelPress}
        onContextMenu={onContextMenu}
        aria-label={`${p.title || 'Untitled project'}, ${label}${busy ? ', building now' : ''}, edited ${formatRelative(p.updatedAt, now)}`}
      >
        <span class={cx('pj-thumb', `pj-tone--${kindTone(p.kind)}`)} style={{ aspectRatio: cssAspect(p.aspect) }}>
          {thumb ? (
            <>
              {!loaded && <span class="pj-thumb__shimmer k-skeleton" aria-hidden="true" />}
              <img
                class={cx('pj-thumb__img', loaded && 'pj-thumb__img--loaded')}
                src={thumb}
                alt=""
                loading="lazy"
                decoding="async"
                draggable={false}
                onLoad={() => setLoaded(true)}
                onError={() => setBroken(true)}
              />
            </>
          ) : (
            <span class="pj-thumb__placeholder" aria-hidden="true">
              <Icon size={28} strokeWidth={1.6} />
            </span>
          )}
          <span class="pj-kind-badge" aria-hidden="true">
            <Icon size={12} aria-hidden="true" />
            {label}
          </span>
          {busy && (
            <span class="pj-busy" aria-hidden="true">
              <span class="sh-rec-dot" />
              Building
            </span>
          )}
        </span>
        <span class="pj-card__body">
          <span class="pj-card__title">{p.title || 'Untitled project'}</span>
          <span class="pj-card__meta">{formatRelative(p.updatedAt, now)}</span>
        </span>
      </button>
      <button type="button" class="pj-card__menu" aria-label={`More options for ${p.title || 'Untitled project'}`} onClick={() => onMenu(p)}>
        <Ellipsis size={18} aria-hidden="true" />
      </button>
    </article>
  );
}

export const ProjectCard = memo(ProjectCardImpl);

export function ProjectCardSkeleton({ aspect }: { aspect: ProjectSummary['aspect'] }) {
  return (
    <div class="pj-card pj-card--skeleton" aria-hidden="true">
      <span class="pj-thumb k-skeleton" style={{ aspectRatio: cssAspect(aspect) }} />
      <span class="pj-card__body">
        <span class="k-skeleton" style={{ height: 14, width: '80%' }} />
        <span class="k-skeleton" style={{ height: 11, width: '40%', marginTop: 6 }} />
      </span>
    </div>
  );
}
