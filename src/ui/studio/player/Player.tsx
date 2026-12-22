/**
 * The live player: the sandboxed preview frame (mounted through getServices().preview) with custom,
 * auto-hiding controls, theater mode, error badge → console, and audio hints.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import {
  Maximize2,
  Minimize2,
  PanelBottomOpen,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  TriangleExclamationPoint,
  Volume2,
  VolumeX,
  Wand,
  WifiOff,
} from 'lucide-preact';
import type { Project } from '../../../types';
import { actions } from '../../../app/actions';
import { online } from '../../../app/state';
import { Button, IconButton, Spinner, cx } from '../../kit';
import { aspectValue, extrapolateTime, formatClock, isPortraitAspect } from '../lib/player-layout';
import { CRASH_FIX_PROMPT, buildFixPrompt } from '../lib/run-format';
import { fireAndForget } from '../lib/safe';
import { useStableComputed } from '../lib/reactive';
import { previewController, previewState, previewStateAt, theater } from '../store';
import { openConsole } from './ConsoleSheet';
import { usePreview } from './usePreview';
import './Player.css';

const HIDE_AFTER_MS = 2800;

interface PlayerView {
  status: 'none' | 'idle' | 'loading' | 'running' | 'error';
  playing: boolean;
  muted: boolean;
  audioLocked: boolean;
  duration: number | undefined;
  errorCount: number;
  firstError: string;
  usesAudio: boolean;
  usesGame: boolean;
  loadCount: number;
  /** The frame has reported in at least once (runtime loaded). */
  started: boolean;
}

const sameView = (a: PlayerView, b: PlayerView) =>
  a.status === b.status &&
  a.playing === b.playing &&
  a.muted === b.muted &&
  a.audioLocked === b.audioLocked &&
  a.duration === b.duration &&
  a.errorCount === b.errorCount &&
  a.firstError === b.firstError &&
  a.usesAudio === b.usesAudio &&
  a.usesGame === b.usesGame &&
  a.loadCount === b.loadCount &&
  a.started === b.started;

export function Player({ project, running }: { project: Project; running: boolean }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const hasFiles = Object.keys(project.files).length > 0;
  const mount = usePreview(hostRef, project, hasFiles, running);
  const isTheater = theater.value;

  // Only what the chrome needs: the ~4 Hz clock reports don't re-render the player.
  const view = useStableComputed<PlayerView>(() => {
    const s = previewState.value;
    const errorCount = s ? s.errors.reduce((n, e) => n + (e.count ?? 1), 0) : 0;
    return {
      status: s ? s.status : 'none',
      playing: !!s?.playing,
      muted: s ? s.muted : true,
      audioLocked: !!s?.audioLocked,
      duration: s?.duration,
      errorCount,
      firstError: s?.errors[0]?.message ?? '',
      usesAudio: !!s?.info?.uses?.audio,
      usesGame: !!s?.info?.uses?.game,
      loadCount: s?.loadCount ?? 0,
      started: !!s?.info,
    };
  }, sameView).value;

  const interactive = project.kind === 'game' || project.kind === 'environment' || view.usesGame;
  const [shown, setShown] = useState(true);
  const [scrubbing, setScrubbing] = useState(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unmutedOnce = useRef(false);
  /** Pointer type of the last press on the tap zone: a mouse already revealed the controls by hovering. */
  const tapPointer = useRef('');

  const poke = (keepOpen = false) => {
    setShown(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = null;
    if (!keepOpen) hideTimer.current = setTimeout(() => setShown(false), HIDE_AFTER_MS);
  };

  // Paused, scrubbing or broken players keep their controls; playing ones fade out.
  const pinned = !view.playing || scrubbing || view.status === 'error' || view.status === 'loading';
  useEffect(() => {
    if (pinned) {
      setShown(true);
      if (hideTimer.current) clearTimeout(hideTimer.current);
      hideTimer.current = null;
    } else {
      poke();
    }
  }, [pinned]);
  useEffect(() => () => void (hideTimer.current && clearTimeout(hideTimer.current)), []);

  // Theater ↔ fullscreen: entering requests fullscreen where supported; leaving fullscreen exits theater.
  useEffect(() => {
    if (!isTheater) return;
    const onFs = () => {
      if (!document.fullscreenElement) theater.value = false;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.fullscreenElement) theater.value = false;
    };
    document.addEventListener('fullscreenchange', onFs);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('fullscreenchange', onFs);
      window.removeEventListener('keydown', onKey);
    };
  }, [isTheater]);
  useEffect(
    () => () => {
      theater.value = false;
      if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
    },
    [project.id],
  );

  const toggleTheater = () => {
    const el = rootRef.current;
    if (!theater.value) {
      theater.value = true;
      const req = el?.requestFullscreen as ((opts?: FullscreenOptions) => Promise<void>) | undefined;
      if (el && req) req.call(el, { navigationUI: 'hide' }).catch(() => undefined);
    } else {
      theater.value = false;
      if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
    }
    poke();
  };

  const ctrl = () => previewController.current;
  const toggleMute = () => {
    const c = ctrl();
    if (!c) return;
    const nextMuted = !view.muted;
    c.setMuted(nextMuted);
    if (!nextMuted && !unmutedOnce.current) {
      unmutedOnce.current = true;
      actions.haptic('light');
    }
    poke();
  };
  const askToFix = () => {
    const errors = previewState.peek()?.errors ?? [];
    if (!errors.length) return;
    actions.haptic('light');
    fireAndForget(() => actions.startRun({ prompt: buildFixPrompt(errors) }));
  };

  const ar = aspectValue(project.aspect);
  const portrait = isPortraitAspect(project.aspect);
  const style = { '--sd-ar': String(ar) } as JSX.CSSProperties;
  const showEmpty = !hasFiles;
  // Browsers never serve a sandboxed frame from the offline cache: say so instead of a blank frame.
  const offlineBlocked = !online.value && !showEmpty && mount.live && !view.started;
  const showTapForSound = view.muted && view.usesAudio && !unmutedOnce.current && view.status === 'running';

  return (
    <div
      ref={rootRef}
      class={cx('sd-player', isTheater && 'sd-player--theater', portrait && 'sd-player--portrait', shown && 'sd-player--controls')}
      style={style}
      onPointerMove={(e) => e.pointerType === 'mouse' && poke(pinned)}
    >
      <div class="sd-player__stage">
        <div ref={hostRef} class="sd-player__frame" />

        {!interactive && !view.audioLocked && !showEmpty && mount.live && (
          <button
            type="button"
            class="sd-player__tapzone"
            aria-label={shown ? 'Hide player controls' : 'Show player controls'}
            onPointerDown={(e) => (tapPointer.current = e.pointerType)}
            onClick={() => (shown && !pinned && tapPointer.current !== 'mouse' ? setShown(false) : poke(pinned))}
          />
        )}

        {showEmpty && <EmptyStage running={running} />}

        {mount.error && (
          <div class="sd-player__overlay sd-player__overlay--error" role="alert">
            <TriangleExclamationPoint size={22} aria-hidden="true" />
            <p>{mount.error}</p>
          </div>
        )}

        {mount.held && (
          <div class="sd-player__overlay sd-player__overlay--held" role="status">
            <TriangleExclamationPoint size={22} aria-hidden="true" />
            <p class="sd-player__overlay-title">This project stopped the app last time</p>
            <p class="sd-player__overlay-note">It froze or used too much memory while playing. You can edit its code, or go back to an earlier version in History.</p>
            <div class="sd-player__overlay-actions">
              <Button size="sm" variant="secondary" icon={Play} onClick={mount.release} disabled={running}>
                Play anyway
              </Button>
              <Button size="sm" variant="primary" icon={Wand} onClick={() => fireAndForget(() => actions.startRun({ prompt: CRASH_FIX_PROMPT }))} disabled={running}>
                Ask Claude to fix
              </Button>
            </div>
          </div>
        )}

        {offlineBlocked && (
          <div class="sd-player__overlay sd-player__overlay--offline" role="status">
            <WifiOff size={22} aria-hidden="true" />
            <p class="sd-player__overlay-title">The player needs a connection</p>
            <p class="sd-player__overlay-note">Your project is saved on this device. It plays again as soon as you're back online.</p>
          </div>
        )}

        {!offlineBlocked && !showEmpty && mount.live && view.status === 'loading' && view.loadCount <= 1 && (
          <div class="sd-player__overlay">
            <Spinner size={26} label="Loading preview" />
          </div>
        )}

        {!offlineBlocked && !showEmpty && view.status === 'error' && (
          <div class="sd-player__overlay sd-player__overlay--error" role="alert">
            <TriangleExclamationPoint size={22} aria-hidden="true" />
            <p class="sd-player__overlay-title">The preview stopped with an error</p>
            {view.firstError && <p class="sd-player__overlay-msg">{view.firstError}</p>}
            <div class="sd-player__overlay-actions">
              <Button size="sm" variant="secondary" onClick={() => openConsole(project.id)}>
                Console
              </Button>
              <Button size="sm" variant="primary" icon={Wand} onClick={askToFix} disabled={running}>
                Ask Claude to fix
              </Button>
            </div>
          </div>
        )}

        {/* Always-visible status chips */}
        <div class="sd-player__top">
          {view.errorCount > 0 && (
            <button type="button" class="sd-pill sd-pill--danger" onClick={() => openConsole(project.id)} aria-label={`${view.errorCount} errors — open console`}>
              <TriangleExclamationPoint size={14} aria-hidden="true" />
              {view.errorCount > 99 ? '99+' : view.errorCount}
            </button>
          )}
          {view.status === 'loading' && view.loadCount > 1 && (
            <span class="sd-pill" aria-label="Updating preview">
              <Spinner size={12} label="Updating preview" />
            </span>
          )}
          <span class="sd-player__spacer" />
          {view.audioLocked && !view.muted ? (
            <span class="sd-pill sd-pill--info" role="status">
              <Volume2 size={14} aria-hidden="true" />
              Tap the player to turn on sound
            </span>
          ) : showTapForSound ? (
            <button type="button" class="sd-pill sd-pill--info" onClick={toggleMute}>
              <VolumeX size={14} aria-hidden="true" />
              Tap for sound
            </button>
          ) : null}
          {interactive && !shown && mount.live && (
            <button type="button" class="sd-pill sd-pill--icon" onClick={() => poke(pinned)} aria-label="Show player controls">
              <PanelBottomOpen size={16} aria-hidden="true" />
            </button>
          )}
        </div>

        {mount.live && !showEmpty && !offlineBlocked && (
          <Controls
            shown={shown}
            view={view}
            theater={isTheater}
            onPoke={() => poke(pinned)}
            onScrub={setScrubbing}
            onToggleMute={toggleMute}
            onToggleTheater={toggleTheater}
          />
        )}
        {running && <div class="sd-player__busy" aria-hidden="true" />}
      </div>
    </div>
  );
}

function EmptyStage({ running }: { running: boolean }) {
  return (
    <div class="sd-player__empty">
      <div class="sd-player__empty-icon">{running ? <Spinner size={22} label="Building" /> : <Sparkles size={24} aria-hidden="true" />}</div>
      <p class="sd-player__empty-title">{running ? 'Claude is setting up the stage…' : 'Describe what you want to make'}</p>
      <p class="sd-player__empty-sub">{running ? 'The preview appears as soon as the first files are written.' : 'Claude builds it right here, live — then you can play, tweak and export it.'}</p>
    </div>
  );
}

interface ControlsProps {
  shown: boolean;
  view: PlayerView;
  theater: boolean;
  onPoke(): void;
  onScrub(active: boolean): void;
  onToggleMute(): void;
  onToggleTheater(): void;
}

function Controls({ shown, view, theater: isTheater, onPoke, onScrub, onToggleMute, onToggleTheater }: ControlsProps) {
  const rangeRef = useRef<HTMLInputElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const lineRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const duration = view.duration && Number.isFinite(view.duration) && view.duration > 0 ? view.duration : undefined;

  // Smooth playhead: extrapolate between the frame's time reports (direct DOM writes, no re-render).
  useEffect(() => {
    let raf = 0;
    let lastLabel = '';
    let lastWrite = 0;
    const tick = (ts: number) => {
      raf = requestAnimationFrame(tick);
      if (ts - lastWrite < 33) return;
      lastWrite = ts;
      const s = previewState.peek();
      if (!s) return;
      const t = extrapolateTime(s.time, previewStateAt.current, performance.now(), s.playing, duration);
      const range = rangeRef.current;
      if (range) {
        if (!dragging.current) range.value = String(t);
        if (duration) range.style.setProperty('--p', `${(Math.min(1, Number(range.value) / duration) * 100).toFixed(2)}%`);
      }
      if (lineRef.current && duration) lineRef.current.style.transform = `scaleX(${Math.min(1, t / duration)})`;
      const label = duration ? `${formatClock(dragging.current ? Number(rangeRef.current?.value ?? t) : t)} / ${formatClock(duration)}` : formatClock(t);
      if (label !== lastLabel && timeRef.current) {
        timeRef.current.textContent = label;
        lastLabel = label;
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [duration]);

  const ctrl = () => previewController.current;
  const onInput = (e: Event) => {
    dragging.current = true;
    onScrub(true);
    const v = Number((e.currentTarget as HTMLInputElement).value);
    if (timeRef.current && duration) timeRef.current.textContent = `${formatClock(v)} / ${formatClock(duration)}`;
  };
  const onChange = (e: Event) => {
    const v = Number((e.currentTarget as HTMLInputElement).value);
    dragging.current = false;
    onScrub(false);
    ctrl()?.seek(v);
    onPoke();
  };

  return (
    <>
      {duration && <div class="sd-player__line" aria-hidden="true"><div ref={lineRef} /></div>}
      <div class={cx('sd-controls', shown && 'sd-controls--shown')} onPointerDown={onPoke} aria-hidden={!shown}>
        {duration ? (
          <input
            ref={rangeRef}
            class="sd-controls__scrub"
            type="range"
            min={0}
            max={duration}
            step={0.01}
            defaultValue="0"
            aria-label="Seek"
            tabIndex={shown ? 0 : -1}
            onInput={onInput}
            onChange={onChange}
          />
        ) : null}
        <div class="sd-controls__row">
          <IconButton
            icon={view.playing ? Pause : Play}
            label={view.playing ? 'Pause' : 'Play'}
            tabIndex={shown ? 0 : -1}
            onClick={() => {
              ctrl()?.toggle();
              onPoke();
            }}
          />
          <IconButton
            class="sd-controls__restart"
            icon={RotateCcw}
            label="Restart"
            tabIndex={shown ? 0 : -1}
            onClick={() => {
              ctrl()?.restart();
              onPoke();
            }}
          />
          <span ref={timeRef} class="sd-controls__time" aria-live="off">
            0:00
          </span>
          <span class="sd-player__spacer" />
          <IconButton icon={view.muted ? VolumeX : Volume2} label={view.muted ? 'Unmute' : 'Mute'} tabIndex={shown ? 0 : -1} onClick={onToggleMute} />
          <IconButton icon={isTheater ? Minimize2 : Maximize2} label={isTheater ? 'Exit full screen' : 'Full screen'} tabIndex={shown ? 0 : -1} onClick={onToggleTheater} />
        </div>
      </div>
    </>
  );
}
