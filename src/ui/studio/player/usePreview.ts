/** Mounts the sandboxed preview once per project and keeps it in sync with file/asset edits. */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { RefObject } from 'preact';
import type { Project } from '../../../types';
import { getServices } from '../../../app/container';
import { online } from '../../../app/state';
import { missingIndexRefs, toPreviewProject } from '../../../preview';
import { createUpdateScheduler, previewSignature, withoutBenignErrors } from '../lib/preview-sync';
import { errorMessage } from '../lib/safe';
import { previewController, previewState, previewStateAt } from '../store';

export interface PreviewMount {
  /** Mount failed (services not ready / preview broken). */
  error: string | null;
  /** Whether a frame is mounted. */
  live: boolean;
  /** Not started: this project froze the app or ran it out of memory last time. */
  held: boolean;
  /** Start it anyway. */
  release(): void;
}

/** The project's code as it was when the app went down with it, or null when it didn't. */
function crashedCode(project: Project): string | null {
  try {
    return getServices().preview.crashedLastTime?.(project.id) ? previewSignature(project) : null;
  } catch {
    return null;
  }
}

/**
 * `enabled` = there is something to play. Once mounted, the frame stays mounted for the project's
 * lifetime in the studio (tab switches, theater mode and empty file lists never remount it).
 */
export function usePreview(hostRef: RefObject<HTMLDivElement>, project: Project, enabled: boolean, running: boolean): PreviewMount {
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const projectRef = useRef(project);
  projectRef.current = project;
  const runningRef = useRef(running);
  runningRef.current = running;
  const appliedSig = useRef('');
  // A project that took the app down last time waits for the user, or for its code to change.
  const [crashed, setCrashed] = useState(() => ({ id: project.id, code: crashedCode(project) }));
  if (crashed.id !== project.id) setCrashed({ id: project.id, code: crashedCode(project) });
  const release = () => {
    getServices().preview.clearCrash?.(projectRef.current.id);
    setCrashed({ id: projectRef.current.id, code: null });
  };
  const held = crashed.id === project.id && crashed.code !== null;
  useEffect(() => {
    if (held && previewSignature(project) !== crashed.code) release();
  }, [project, held]);

  const scheduler = useMemo(
    () =>
      createUpdateScheduler(() => {
        const ctrl = previewController.current;
        if (!ctrl) return;
        const p = projectRef.current;
        const sig = previewSignature(p);
        if (sig === appliedSig.current) return;
        // Mid-run, index.html may already load a file the next tool call writes: wait for it
        // (the next write requests again; the end of the run shows whatever is there).
        if (runningRef.current && missingIndexRefs(p.files).length > 0) return;
        // Offline, a reload can't load the frame again: keep the one that runs (applied when back online).
        if (!online.peek()) return;
        appliedSig.current = sig;
        try {
          ctrl.update(toPreviewProject(p));
        } catch (e) {
          console.error('[studio] preview update failed', e);
        }
      }),
    [],
  );

  // Same for the first frame: a run that has written index.html but not its main.js yet waits.
  const halfWritten = enabled && running && !live && missingIndexRefs(project.files).length > 0;
  const shouldMount = (enabled && !halfWritten && !held) || live;

  useEffect(() => {
    if (!shouldMount) return;
    const host = hostRef.current;
    if (!host) return;
    let ctrl: ReturnType<ReturnType<typeof getServices>['preview']['mount']>;
    try {
      const p = projectRef.current;
      ctrl = getServices().preview.mount(host, toPreviewProject(p), {
        autoplay: true,
        muted: true,
        onState(state) {
          previewStateAt.current = performance.now();
          previewState.value = withoutBenignErrors({ ...state });
        },
      });
      appliedSig.current = previewSignature(p);
    } catch (e) {
      setError(errorMessage(e, 'The preview couldn’t start. Reload the app and try again.'));
      return;
    }
    previewController.current = ctrl;
    previewStateAt.current = performance.now();
    previewState.value = withoutBenignErrors({ ...ctrl.state });
    setError(null);
    setLive(true);
    return () => {
      scheduler.cancel();
      if (previewController.current === ctrl) previewController.current = null;
      previewState.value = null;
      try {
        ctrl.destroy();
      } catch (e) {
        console.error('[studio] preview destroy failed', e);
      }
    };
    // Remount only for another project (or the first time there's something to play).
  }, [project.id, shouldMount]);

  // A different project: start over (the effect above destroys the old frame).
  useEffect(() => () => setLive(false), [project.id]);

  // Push edits: debounced when idle, throttled while a run writes files.
  useEffect(() => {
    if (!previewController.current) return;
    if (previewSignature(project) === appliedSig.current) return;
    scheduler.request(running);
  }, [project, running]);

  // Back online: apply what changed meanwhile, or retry a frame that never loaded.
  const isOnline = online.value;
  const wasOnline = useRef(isOnline);
  useEffect(() => {
    const cameBack = isOnline && !wasOnline.current;
    wasOnline.current = isOnline;
    const ctrl = previewController.current;
    if (!cameBack || !ctrl) return;
    if (previewSignature(projectRef.current) !== appliedSig.current) {
      scheduler.request(runningRef.current);
      return;
    }
    if (!ctrl.state.info) {
      try {
        ctrl.reload();
      } catch (e) {
        console.error('[studio] preview reload failed', e);
      }
    }
  }, [isOnline]);

  // When a run ends, show its final state right away.
  useEffect(() => {
    if (!running) scheduler.flush();
  }, [running]);

  useEffect(() => () => scheduler.cancel(), []);

  return { error, live, held: held && enabled && !live, release };
}
