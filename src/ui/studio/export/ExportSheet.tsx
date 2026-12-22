/** Export: a video (smooth or real-time), a standalone HTML file, or the project file. */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Clapperboard, Download, FileCode2, Gauge, Package, Share, Timer, TriangleExclamationPoint, VolumeX, X } from 'lucide-preact';
import type { ID, Project } from '../../../types';
import { actions } from '../../../app/actions';
import { currentProject, exportJobs, inClaudeApp, type ExportJob } from '../../../app/state';
import { Button, ProgressBar, Segmented, Slider, Toggle, cx, formatBytes, formatDuration, openSheet } from '../../kit';
import { previewState } from '../store';
import { now, retainTicker } from '../lib/reactive';
import { errorMessage, fireAndForget } from '../lib/safe';
import {
  canEncodeAudio,
  canRealtimeExport,
  canSmoothExport,
  estimateBytes,
  etaLabel,
  exportDims,
  formatHint,
  formatName,
  loadExportPrefs,
  missingSound,
  mp4Support,
  saveExportPrefs,
  type ExportContainer,
  type ExportFps,
  type ExportMethod,
  type ExportPrefs,
  type Mp4Support,
  type Quality,
} from './export-utils';
import './export.css';

export function openExportSheet(projectId: ID): Promise<void> {
  return openSheet<void>((close) => <ExportSheet projectId={projectId} onClose={() => close()} />, { title: 'Export', dismissValue: undefined });
}

function latestJob(jobs: readonly ExportJob[], projectId: ID, kind: ExportJob['kind']): ExportJob | undefined {
  let best: ExportJob | undefined;
  for (const j of jobs) if (j.projectId === projectId && j.kind === kind && (!best || j.startedAt > best.startedAt)) best = j;
  return best;
}

function ExportSheet({ projectId, onClose }: { projectId: ID; onClose(): void }) {
  const p = currentProject.value;
  const project = p && p.id === projectId ? p : null;
  const jobs = exportJobs.value;
  const [dismissed, setDismissed] = useState<Set<ID>>(() => new Set());
  const open = useRef(true);
  useEffect(() => () => void (open.current = false), []);
  const video = latestJob(jobs, projectId, 'video');
  const featured = video && !dismissed.has(video.id) && video.status !== 'cancelled' ? video : undefined;
  const html = latestJob(jobs, projectId, 'html');
  const htmlBusy = html?.status === 'running';
  const recent = jobs.filter((j) => j.projectId === projectId && j.kind === 'video' && j.status === 'done' && j.id !== featured?.id && j.result).sort((a, b) => b.startedAt - a.startedAt);

  if (!project) return <p class="sd-muted">Open the project to export it.</p>;
  const empty = !Object.keys(project.files).length;

  return (
    <div class="sd-export">
      {empty ? (
        <p class="sd-export__empty">There’s nothing to export yet. Describe what you want to make in the chat first.</p>
      ) : featured?.status === 'running' ? (
        <ExportProgress job={featured} />
      ) : featured?.status === 'done' && featured.result ? (
        <ExportResult job={featured} onAnother={() => setDismissed(new Set(dismissed).add(featured.id))} onClose={onClose} />
      ) : (
        <VideoForm project={project} failed={featured?.status === 'error' ? featured : undefined} cancelled={video?.status === 'cancelled'} watching={() => open.current} />
      )}

      {recent.length > 0 && (
        <section class="sd-export__recent" aria-label="Earlier exports">
          <h3 class="sd-section-title">Earlier this session</h3>
          {recent.map((j) => (
            <div key={j.id} class="sd-export__row">
              <Clapperboard size={18} aria-hidden="true" />
              <span class="sd-export__row-text">
                <span>{j.result!.filename}</span>
                <span class="sd-muted">{resultLine(j)}</span>
              </span>
              <Button size="sm" icon={Share} onClick={() => fireAndForget(() => actions.saveFile(j.result!.blob, j.result!.filename))}>
                Save
              </Button>
            </div>
          ))}
        </section>
      )}

      <section class="sd-export__other" aria-label="Other formats">
        <h3 class="sd-section-title">Other formats</h3>
        <button type="button" class="sd-export__alt" disabled={empty || htmlBusy} onClick={() => fireAndForget(() => actions.exportHtml(projectId))}>
          <span class="sd-export__alt-icon">
            <FileCode2 size={20} aria-hidden="true" />
          </span>
          <span class="sd-export__alt-text">
            <span class="sd-export__alt-title">{htmlBusy ? 'Packaging HTML…' : 'Standalone HTML'}</span>
            <span class="sd-export__alt-desc">One file that plays in any browser, interactive pieces included.</span>
          </span>
          <Download size={18} class="sd-export__alt-go" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="sd-export__alt"
          onClick={() => {
            onClose();
            fireAndForget(() => actions.exportProjectFile(projectId));
          }}
        >
          <span class="sd-export__alt-icon">
            <Package size={20} aria-hidden="true" />
          </span>
          <span class="sd-export__alt-text">
            <span class="sd-export__alt-title">Project file</span>
            <span class="sd-export__alt-desc">Back up the whole project, or open it on another device.</span>
          </span>
          <Download size={18} class="sd-export__alt-go" aria-hidden="true" />
        </button>
      </section>
    </div>
  );
}

function resultLine(j: ExportJob): string {
  const r = j.result;
  if (!r) return '';
  const parts: string[] = [];
  if (r.width && r.height) parts.push(`${r.width}×${r.height}`);
  if (r.duration) parts.push(formatDuration(r.duration));
  parts.push(formatBytes(r.blob.size));
  parts.push(formatName(r.mime));
  return parts.join(' · ');
}

// ───────────────────────────── form ─────────────────────────────

const QUALITY_OPTIONS = [
  { value: '720', label: '720p' },
  { value: '1080', label: '1080p' },
];
const FPS_OPTIONS = [
  { value: '30', label: '30 fps' },
  { value: '60', label: '60 fps' },
];
const FORMAT_OPTIONS: { value: ExportContainer; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'mp4', label: 'MP4' },
  { value: 'webm', label: 'WebM' },
];

function VideoForm({ project, failed, cancelled, watching }: { project: Project; failed?: ExportJob; cancelled?: boolean; watching(): boolean }) {
  const [prefs, setPrefs] = useState<ExportPrefs>(loadExportPrefs);
  const smoothOk = useMemo(canSmoothExport, []);
  const realtimeOk = useMemo(canRealtimeExport, []);
  const method: ExportMethod = prefs.method === 'smooth' && !smoothOk ? 'realtime' : prefs.method === 'realtime' && !realtimeOk && smoothOk ? 'smooth' : prefs.method;
  const timeline = project.durationSec || previewState.value?.duration || 0;
  const [useProject, setUseProject] = useState(timeline > 0);
  const [custom, setCustom] = useState(() => Math.round(Math.min(120, Math.max(3, timeline || 10))));
  const duration = useProject && timeline > 0 ? timeline : custom;
  const dims = exportDims(project.aspect, prefs.quality);
  const uses = previewState.value?.info?.uses;
  // Until the preview reports, assume the piece makes sound: most do.
  const sound = prefs.includeAudio && uses?.audio !== false;
  const [mp4, setMp4] = useState<Mp4Support | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    setMp4(null);
    void mp4Support({ method, dims, fps: prefs.fps, sound }).then((support) => alive && setMp4(support));
    return () => {
      alive = false;
    };
  }, [method, dims.width, dims.height, prefs.fps, sound]);

  const set = <K extends keyof ExportPrefs>(key: K, value: ExportPrefs[K]) => {
    const next = { ...prefs, [key]: value };
    setPrefs(next);
    saveExportPrefs(next);
  };

  const start = () => {
    if (busy) return;
    setBusy(true);
    actions.haptic('light');
    fireAndForget(
      async () => {
        try {
          await actions.exportVideo(project.id, {
            height: dims.height,
            fps: prefs.fps,
            method,
            duration,
            includeAudio: prefs.includeAudio,
            container: prefs.container,
            watching,
          });
        } finally {
          setBusy(false);
        }
      },
      (e) => actions.toast(errorMessage(e, 'The export failed'), 'error'),
    );
  };

  const hint = formatHint({
    container: prefs.container,
    method,
    mp4,
    mov: method === 'smooth' && sound && !canEncodeAudio(),
    inClaudeApp: inClaudeApp.value,
    realtimeOk,
  });

  return (
    <div class="sd-export__form">
      {failed && (
        <div class="sd-banner sd-banner--warn" role="alert">
          <TriangleExclamationPoint size={18} aria-hidden="true" />
          <span class="sd-banner__text">
            <strong>The last export failed.</strong> {failed.error || 'Please try again.'}
            {method === 'smooth' && realtimeOk ? ' If it keeps failing, try Real-time.' : ''}
          </span>
        </div>
      )}
      {cancelled && !failed && <p class="sd-export__note">Export cancelled.</p>}

      <div class="sd-export__methods" role="radiogroup" aria-label="Export method">
        <MethodCard
          id="smooth"
          icon={Gauge}
          title="Smooth"
          tag="Frame-perfect"
          desc="Renders every frame exactly. Slower on phones, best quality."
          checked={method === 'smooth'}
          disabled={!smoothOk}
          disabledNote="Needs a newer browser"
          onPick={() => set('method', 'smooth')}
        />
        <MethodCard
          id="realtime"
          icon={Timer}
          title="Real-time"
          tag="Fast"
          desc="Records live playback. Busy scenes may drop frames."
          checked={method === 'realtime'}
          disabled={!realtimeOk}
          disabledNote="Not supported here"
          onPick={() => set('method', 'realtime')}
        />
      </div>

      <div class="sd-export__grid">
        <div class="sd-export__field">
          <span class="sd-export__label">Quality</span>
          <Segmented label="Quality" options={QUALITY_OPTIONS} value={String(prefs.quality)} onChange={(v) => set('quality', Number(v) as Quality)} />
        </div>
        <div class="sd-export__field">
          <span class="sd-export__label">Frame rate</span>
          <Segmented label="Frame rate" options={FPS_OPTIONS} value={String(prefs.fps)} onChange={(v) => set('fps', Number(v) as ExportFps)} />
        </div>
      </div>

      <div class="sd-export__field">
        {timeline > 0 && <Toggle label={`Use project length (${formatDuration(timeline)})`} checked={useProject} onChange={setUseProject} />}
        {(!useProject || !timeline) && <Slider label="Length" value={custom} min={1} max={120} step={1} onChange={setCustom} format={(v) => formatDuration(v)} />}
      </div>

      <div class="sd-export__field">
        <span class="sd-export__label">Format</span>
        <Segmented label="Format" options={FORMAT_OPTIONS} value={prefs.container} onChange={(v) => set('container', v)} />
        <span class="sd-export__hint">{hint}</span>
      </div>

      <Toggle
        label="Include audio"
        description={
          uses?.audio === false
            ? 'This piece doesn’t seem to play sound.'
            : uses?.speech
              ? 'The narration uses your device’s own voice, which can’t be recorded. Everything else is mixed in.'
              : method === 'realtime'
                ? 'Recorded from playback.'
                : 'Mixed in from the project’s audio.'
        }
        checked={prefs.includeAudio}
        onChange={(v) => set('includeAudio', v)}
      />

      <div class="sd-export__go">
        <span class="sd-export__summary">
          {dims.width}×{dims.height} · {prefs.fps} fps · {formatDuration(duration)} · about {formatBytes(estimateBytes(dims, prefs.fps, duration))}
        </span>
        <Button variant="primary" size="lg" block icon={Clapperboard} loading={busy} disabled={busy || (!smoothOk && !realtimeOk)} onClick={start}>
          {failed ? 'Try again' : 'Export video'}
        </Button>
        {!smoothOk && !realtimeOk && <span class="sd-export__hint">This browser can’t record video. Try the latest Chrome or Safari, or export Standalone HTML.</span>}
      </div>
    </div>
  );
}

function MethodCard(props: {
  id: ExportMethod;
  icon: typeof Gauge;
  title: string;
  tag: string;
  desc: string;
  checked: boolean;
  disabled: boolean;
  disabledNote: string;
  onPick(): void;
}) {
  const Icon = props.icon;
  return (
    <button type="button" role="radio" aria-checked={props.checked} disabled={props.disabled} class={cx('sd-method', props.checked && 'sd-method--on')} onClick={props.onPick}>
      <span class="sd-method__top">
        <Icon size={18} aria-hidden="true" />
        <span class="sd-method__title">{props.title}</span>
      </span>
      <span class="sd-method__tag">{props.tag}</span>
      <span class="sd-method__desc">{props.disabled ? props.disabledNote : props.desc}</span>
    </button>
  );
}

// ───────────────────────────── progress & result ─────────────────────────────

function ExportProgress({ job }: { job: ExportJob }) {
  useEffect(() => retainTicker(), []);
  const elapsed = Math.max(0, now.value - job.startedAt);
  const pct = Math.round(job.progress * 100);
  const eta = etaLabel(job.progress, elapsed);
  return (
    <div class="sd-export__progress" aria-live="polite">
      <div class="sd-export__ring" style={{ '--p': String(job.progress) } as Record<string, string>} aria-hidden="true">
        <span>{pct}%</span>
      </div>
      <div class="sd-export__stage">{job.stage || 'Exporting…'}</div>
      <div class="sd-export__bar">
        <ProgressBar value={job.progress} label={`Export ${pct}%`} />
      </div>
      <div class="sd-export__times">
        <span>{formatDuration(elapsed / 1000)} elapsed</span>
        {eta && <span>{eta}</span>}
      </div>
      <p class="sd-export__note">You can close this sheet; the export keeps going. Keep the app open until it finishes.</p>
      <Button icon={X} onClick={() => actions.cancelExport(job.id)}>
        Cancel export
      </Button>
    </div>
  );
}

function ExportResult({ job, onAnother, onClose }: { job: ExportJob; onAnother(): void; onClose(): void }) {
  const r = job.result!;
  const missing = missingSound(r, inClaudeApp.value);
  return (
    <div class="sd-export__result">
      <div class="sd-export__video" style={r.width && r.height ? { aspectRatio: `${r.width} / ${r.height}` } : undefined}>
        <video src={r.url} controls playsInline preload="metadata" />
      </div>
      <div class="sd-export__file">
        <span class="sd-export__filename">{r.filename}</span>
        <span class="sd-muted">{resultLine(job)}</span>
      </div>
      {missing && (
        <div class="sd-banner sd-banner--warn" role="note">
          <VolumeX size={18} aria-hidden="true" />
          <span class="sd-banner__text">{missing.text}</span>
          {missing.voice && !inClaudeApp.value && (
            <Button
              size="sm"
              onClick={() => {
                onClose();
                actions.navigate({ name: 'settings', section: 'providers' });
              }}
            >
              Voices
            </Button>
          )}
        </div>
      )}
      <Button
        variant="primary"
        size="lg"
        block
        icon={Share}
        onClick={() => {
          // Straight from the tap: iOS only opens the share sheet inside a user gesture.
          fireAndForget(() => actions.saveFile(r.blob, r.filename));
        }}
      >
        Save / Share
      </Button>
      <Button block onClick={onAnother}>
        Export another
      </Button>
    </div>
  );
}
