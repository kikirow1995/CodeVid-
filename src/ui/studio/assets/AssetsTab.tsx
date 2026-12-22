/** Assets tab: uploads and generated media (ready, in flight, failed), each with a viewer and actions. */
import { memo } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { LucideIcon } from 'lucide-preact';
import {
  AudioLines,
  CircleX,
  Clapperboard,
  Copy,
  EllipsisVertical,
  File as FileIcon,
  Image as ImageIcon,
  Images,
  Paperclip,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  Share,
  Trash,
  Upload,
  WandSparkles,
} from 'lucide-preact';
import type { AssetMeta, ID, MediaCapability, Project } from '../../../types';
import { actions } from '../../../app/actions';
import { getServices } from '../../../app/container';
import { accountStatus, currentProject, inClaudeApp } from '../../../app/state';
import { Button, CodeBlock, EmptyState, ProgressBar, Spinner, confirmDialog, cx, formatBytes, formatDuration, formatRelative, openSheet, pluralize, promptDialog } from '../../kit';
import { openMenu, type MenuItem } from '../common/menu';
import { attachToComposer } from '../composer/Composer';
import { assetMetaLine, assetUsages, guessCapability, sortAssets, sourceLabel, UPLOAD_ACCEPT, usageSnippet, validateAssetName } from '../lib/asset-utils';
import { now, retainTicker } from '../lib/reactive';
import { copyText, errorMessage, fireAndForget } from '../lib/safe';
import { GenerateMediaSheet, type GenerateRequest } from './GenerateMediaSheet';
import { useAssetUrl } from './useAssetUrl';
import './assets.css';

const KIND_ICONS: Record<AssetMeta['kind'], LucideIcon> = { image: ImageIcon, video: Clapperboard, audio: AudioLines, other: FileIcon };
const ATTACHABLE = new Set<AssetMeta['kind']>(['image', 'audio', 'video']);

function providerNames(): Record<string, string> {
  try {
    return Object.fromEntries(getServices().providers.providers.map((p) => [p.id, p.name]));
  } catch {
    return {};
  }
}

export function AssetsTab({ project }: { project: Project }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(0);
  const assets = sortAssets(project.assets);
  const ready = project.assets.filter((a) => a.status === 'ready');
  const totalBytes = ready.reduce((n, a) => n + (a.size || 0), 0);
  const pending = project.assets.filter((a) => a.status === 'pending').length;

  const onFiles = async (list: FileList | null) => {
    const files = list ? Array.from(list) : [];
    if (inputRef.current) inputRef.current.value = '';
    if (!files.length) return;
    setUploading((n) => n + files.length);
    let added = 0;
    for (const file of files) {
      try {
        if (await actions.addAssetFromFile(project.id, file)) added++;
      } catch (e) {
        actions.toast(errorMessage(e, `Couldn't add “${file.name}”`), 'error');
      } finally {
        setUploading((n) => Math.max(0, n - 1));
      }
    }
    if (added > 1) actions.toast(`Added ${pluralize(added, 'file')}.`, 'success');
  };

  const generate = () => fireAndForget(() => openGenerate(project));
  /** Inside Claude no media provider can be reached. */
  const canGenerate = !inClaudeApp.value;

  return (
    <div class="sd-scroll">
      <div class="sd-pad sd-assets">
        <input ref={inputRef} type="file" accept={UPLOAD_ACCEPT} multiple hidden onChange={(e) => void onFiles((e.currentTarget as HTMLInputElement).files)} />
        {project.assets.length ? (
          <>
            <div class="sd-assets__head">
              <div class="sd-assets__count">
                <strong>{pluralize(project.assets.length, 'asset')}</strong>
                <span>
                  {totalBytes > 0 ? formatBytes(totalBytes) : ''}
                  {pending ? `${totalBytes > 0 ? ' · ' : ''}${pending} generating` : ''}
                </span>
              </div>
              <Button size="sm" icon={Upload} loading={uploading > 0} onClick={() => inputRef.current?.click()}>
                {uploading > 0 ? 'Adding…' : 'Upload'}
              </Button>
              {canGenerate && (
                <Button size="sm" variant="primary" icon={WandSparkles} onClick={generate}>
                  Generate
                </Button>
              )}
            </div>
            <div class="sd-assets__grid">
              {assets.map((a) => (
                <AssetTile key={a.id} asset={a} projectId={project.id} />
              ))}
            </div>
            <p class="sd-assets__tip">Claude can use these in your project. Tap one for its code snippet, or attach it to a message.</p>
          </>
        ) : (
          <EmptyState
            icon={Images}
            title="No assets yet"
            action={
              <div class="sd-assets__empty-actions">
                <Button variant={canGenerate ? undefined : 'primary'} icon={Upload} loading={uploading > 0} onClick={() => inputRef.current?.click()}>
                  Upload
                </Button>
                {canGenerate && (
                  <Button variant="primary" icon={WandSparkles} onClick={generate}>
                    Generate
                  </Button>
                )}
              </div>
            }
          >
            {canGenerate
              ? 'Add images, audio or video for Claude to use, or generate them with your media providers. Claude also creates media during runs when a provider key is set.'
              : 'Add your own images, audio or video for Claude to use. Without them, it draws and composes everything itself.'}
          </EmptyState>
        )}
      </div>
    </div>
  );
}

// ───────────────────────────── tiles ─────────────────────────────

const AssetTile = memo(function AssetTile({ asset, projectId }: { asset: AssetMeta; projectId: ID }) {
  const url = useAssetUrl(projectId, asset);
  const Icon = KIND_ICONS[asset.kind] ?? FileIcon;
  const open = () => fireAndForget(() => openViewer(projectId, asset.id));
  const more = () => fireAndForget(() => assetMenu(projectId, asset.id));
  const failed = asset.status === 'failed';
  const pending = asset.status === 'pending';

  return (
    <div class={cx('sd-asset', failed && 'sd-asset--failed', pending && 'sd-asset--pending')}>
      <button type="button" class="sd-asset__main" onClick={open} aria-label={`${asset.name}, ${pending ? 'generating' : failed ? 'failed' : assetMetaLine(asset)}`}>
        <div class={cx('sd-asset__media', `sd-asset__media--${asset.kind}`)}>
          {pending ? (
            <PendingMedia asset={asset} />
          ) : failed ? (
            <div class="sd-asset__state">
              <CircleX size={26} aria-hidden="true" />
              <span>Failed</span>
            </div>
          ) : asset.kind === 'image' && url ? (
            <img src={url} alt="" loading="lazy" decoding="async" draggable={false} />
          ) : asset.kind === 'video' && url ? (
            <>
              <video src={`${url}#t=0.1`} preload="metadata" muted playsInline disablePictureInPicture tabIndex={-1} aria-hidden="true" />
              <span class="sd-asset__glyph" aria-hidden="true">
                <Play size={18} fill="currentColor" />
              </span>
            </>
          ) : (
            <div class="sd-asset__state sd-asset__state--icon">
              <Icon size={30} aria-hidden="true" />
            </div>
          )}
          {!pending && !failed && asset.duration ? <span class="sd-asset__dur">{formatDuration(asset.duration)}</span> : null}
        </div>
        <span class="sd-asset__name">{asset.name}</span>
        <span class={cx('sd-asset__meta', failed && 'sd-asset__meta--error')}>{failed ? asset.error || 'Generation failed' : pending ? 'Generating…' : url === null ? 'Not on this device' : assetMetaLine(asset)}</span>
      </button>
      {asset.kind === 'audio' && asset.status === 'ready' && url && <AudioToggle url={url} name={asset.name} />}
      <button type="button" class="sd-asset__more" aria-label={`Actions for ${asset.name}`} onClick={more}>
        <EllipsisVertical size={18} aria-hidden="true" />
      </button>
    </div>
  );
});

function PendingMedia({ asset }: { asset: AssetMeta }) {
  useEffect(() => retainTicker(), []);
  const elapsed = Math.max(0, Math.round((now.value - asset.createdAt) / 1000));
  const who = sourceLabel(asset, providerNames()).replace(/^Generated with /, '');
  return (
    <div class="sd-asset__state sd-asset__state--pending">
      <Spinner size={22} label={`Generating ${asset.name}`} />
      <span class="sd-asset__who">{who === 'Generated' ? 'Generating' : who.split(' · ')[0]}</span>
      <span class="sd-asset__elapsed">{formatDuration(elapsed)}</span>
      <div class="sd-asset__bar">
        <ProgressBar label={`Generating ${asset.name}`} />
      </div>
    </div>
  );
}

/** One audio element plays at a time across the grid. */
let playing: { audio: HTMLAudioElement; stop(): void } | null = null;

function AudioToggle({ url, name }: { url: string; name: string }) {
  const [on, setOn] = useState(false);
  const ref = useRef<HTMLAudioElement | null>(null);
  useEffect(
    () => () => {
      const a = ref.current;
      if (a) {
        a.pause();
        if (playing?.audio === a) playing = null;
      }
    },
    [],
  );
  const toggle = () => {
    let a = ref.current;
    if (!a) {
      a = new Audio(url);
      a.preload = 'auto';
      a.addEventListener('ended', () => setOn(false));
      a.addEventListener('pause', () => setOn(false));
      a.addEventListener('play', () => setOn(true));
      ref.current = a;
    }
    if (on) {
      a.pause();
      return;
    }
    if (playing && playing.audio !== a) playing.stop();
    playing = { audio: a, stop: () => a!.pause() };
    a.play().catch(() => {
      setOn(false);
      actions.toast(`Couldn't play ${name}. Check that your device isn't muted.`, 'warn');
    });
  };
  return (
    <button type="button" class={cx('sd-asset__play', on && 'sd-asset__play--on')} aria-label={on ? `Pause ${name}` : `Play ${name}`} aria-pressed={on} onClick={toggle}>
      {on ? <Pause size={18} fill="currentColor" aria-hidden="true" /> : <Play size={18} fill="currentColor" aria-hidden="true" />}
    </button>
  );
}

// ───────────────────────────── actions ─────────────────────────────

function findAsset(projectId: ID, assetId: ID): { project: Project; asset: AssetMeta } | null {
  const project = currentProjectFor(projectId);
  const asset = project?.assets.find((a) => a.id === assetId);
  return project && asset ? { project, asset } : null;
}

function currentProjectFor(projectId: ID): Project | null {
  const p = currentProject.peek();
  return p && p.id === projectId ? p : null;
}

type AssetAction = 'attach' | 'copy' | 'rename' | 'retry' | 'delete';

async function assetMenu(projectId: ID, assetId: ID): Promise<void> {
  const found = findAsset(projectId, assetId);
  if (!found) return;
  const { asset } = found;
  const items: MenuItem<AssetAction>[] = [];
  if (asset.status === 'ready' && ATTACHABLE.has(asset.kind)) items.push({ id: 'attach', label: 'Attach to message', icon: Paperclip, description: 'Show it to Claude with your next request' });
  if (asset.status !== 'failed') items.push({ id: 'copy', label: 'Copy code snippet', icon: Copy, description: usageSnippet(asset) });
  if (asset.status === 'failed') items.push({ id: 'retry', label: 'Try again', icon: RotateCcw });
  if (asset.status !== 'pending') items.push({ id: 'rename', label: 'Rename', icon: Pencil });
  items.push({ id: 'delete', label: asset.status === 'pending' ? 'Cancel and delete' : 'Delete', icon: Trash, danger: true });
  const choice = await openMenu(items, { title: asset.name });
  if (choice) await runAssetAction(choice, projectId, assetId);
}

async function runAssetAction(action: AssetAction, projectId: ID, assetId: ID): Promise<boolean> {
  const found = findAsset(projectId, assetId);
  if (!found) return false;
  const { project, asset } = found;
  switch (action) {
    case 'attach':
      attachToComposer(projectId, assetId);
      actions.haptic('light');
      return true;
    case 'copy': {
      const ok = await copyText(usageSnippet(asset));
      actions.toast(ok ? 'Snippet copied.' : "Couldn't copy. Long-press the snippet to copy it instead.", ok ? 'success' : 'warn');
      return ok;
    }
    case 'rename': {
      const others = project.assets.filter((a) => a.id !== assetId).map((a) => a.name);
      const name = await promptDialog({
        title: 'Rename asset',
        message: 'Code that uses this asset is updated too.',
        initial: asset.name,
        confirmLabel: 'Rename',
        validate: (v) => validateAssetName(v, others),
      });
      if (name == null || name.trim() === asset.name) return false;
      await actions.renameAsset(projectId, assetId, name.trim());
      return true;
    }
    case 'retry': {
      const others = project.assets.filter((a) => a.id !== assetId).map((a) => a.name);
      const req = await openGenerateSheet(others, { capability: guessCapability(asset), name: asset.name, prompt: asset.prompt ?? '' });
      if (!req) return false;
      await actions.deleteAsset(projectId, assetId);
      startGeneration(projectId, req);
      return true;
    }
    case 'delete': {
      const usedIn = assetUsages(project.files, asset.name);
      const ok = await confirmDialog({
        title: asset.status === 'pending' ? `Stop generating ${asset.name}?` : `Delete ${asset.name}?`,
        message: usedIn.length
          ? `${usedIn.join(', ')} ${usedIn.length === 1 ? 'uses' : 'use'} it, so the preview may break until Claude or you update the code.`
          : 'This removes it from the project. Restoring an older version won’t bring it back.',
        confirmLabel: asset.status === 'pending' ? 'Stop and delete' : 'Delete',
        danger: true,
      });
      if (!ok) return false;
      await actions.deleteAsset(projectId, assetId);
      actions.haptic('medium');
      return true;
    }
  }
}

function openGenerateSheet(existingNames: string[], initial?: Partial<GenerateRequest>): Promise<GenerateRequest | null> {
  return openSheet<GenerateRequest | null>((close) => <GenerateMediaSheet existingNames={existingNames} initial={initial} onDone={close} />, {
    title: 'Generate media',
    dismissValue: null,
  });
}

async function openGenerate(project: Project): Promise<void> {
  const req = await openGenerateSheet(project.assets.map((a) => a.name));
  if (req) startGeneration(project.id, req);
}

function startGeneration(projectId: ID, req: GenerateRequest): void {
  actions.haptic('light');
  const { capability, ...request } = req;
  // Resolves when the media is ready (can take minutes); the pending tile shows progress meanwhile.
  fireAndForget(
    () => actions.generateMedia(projectId, capability as MediaCapability, request),
    (e) => actions.toast(errorMessage(e, "Couldn't generate the media"), 'error'),
  );
}

// ───────────────────────────── viewer ─────────────────────────────

async function openViewer(projectId: ID, assetId: ID): Promise<void> {
  const found = findAsset(projectId, assetId);
  if (!found) return;
  const next = await openSheet<AssetAction | null>((close) => <AssetViewer projectId={projectId} assetId={assetId} onAction={close} />, {
    title: found.asset.name,
    dismissValue: null,
  });
  if (next) await runAssetAction(next, projectId, assetId);
}

function AssetViewer({ projectId, assetId, onAction }: { projectId: ID; assetId: ID; onAction(a: AssetAction | null): void }) {
  const project = currentProject.value;
  const asset = project?.id === projectId ? project.assets.find((a) => a.id === assetId) : undefined;
  const url = useAssetUrl(projectId, asset);
  const [blob, setBlob] = useState<Blob | null>(null);
  const ready = asset?.status === 'ready';

  // Fetch the blob up front so "Save / Share" can hand it over inside the tap (iOS needs the gesture).
  useEffect(() => {
    if (!ready) return;
    let alive = true;
    setBlob(null);
    (async () => {
      try {
        const b = await getServices().projects.getAssetBlob(projectId, assetId);
        if (alive && b) setBlob(b);
      } catch {
        /* the Save button stays disabled */
      }
    })();
    return () => {
      alive = false;
    };
  }, [projectId, assetId, ready, asset?.size]);

  if (!asset || !project) {
    return <p class="sd-muted">This asset was deleted.</p>;
  }
  const usedIn = assetUsages(project.files, asset.name);
  const Icon = KIND_ICONS[asset.kind] ?? FileIcon;
  const accountAway = ['connecting', 'waiting'].includes(accountStatus.value?.state ?? '');

  return (
    <div class="sd-viewer">
      <div class={cx('sd-viewer__media', `sd-viewer__media--${asset.kind}`)}>
        {asset.status === 'pending' ? (
          <PendingMedia asset={asset} />
        ) : asset.status === 'failed' ? (
          <div class="sd-asset__state">
            <CircleX size={28} aria-hidden="true" />
            <span>{asset.error || 'Generation failed'}</span>
          </div>
        ) : url === null ? (
          <div class="sd-asset__state">
            <Icon size={28} aria-hidden="true" />
            <span>This file isn’t on this device. {accountAway ? 'It may still arrive from your Claude account.' : 'Upload it here again to use it.'}</span>
          </div>
        ) : !url ? (
          <Spinner label="Loading" />
        ) : asset.kind === 'image' ? (
          <img src={url} alt={asset.prompt ? `Image: ${asset.prompt}` : asset.name} />
        ) : asset.kind === 'video' ? (
          <video src={url} controls playsInline preload="metadata" />
        ) : asset.kind === 'audio' ? (
          <div class="sd-viewer__audio">
            <Icon size={36} aria-hidden="true" />
            <audio src={url} controls preload="metadata" />
          </div>
        ) : (
          <div class="sd-asset__state sd-asset__state--icon">
            <Icon size={36} aria-hidden="true" />
          </div>
        )}
      </div>

      <dl class="sd-viewer__facts">
        <div>
          <dt>Type</dt>
          <dd>{assetMetaLine(asset)}</dd>
        </div>
        <div>
          <dt>Source</dt>
          <dd>{sourceLabel(asset, providerNames())}</dd>
        </div>
        <div>
          <dt>Added</dt>
          <dd>{formatRelative(asset.createdAt)}</dd>
        </div>
        {asset.status === 'ready' && (
          <div>
            <dt>Used in</dt>
            <dd>{usedIn.length ? usedIn.join(', ') : 'Not used in code yet'}</dd>
          </div>
        )}
      </dl>

      {asset.prompt && (
        <div class="sd-viewer__prompt">
          <span class="sd-section-title">Prompt</span>
          <p>{asset.prompt}</p>
        </div>
      )}

      {asset.status !== 'failed' && (
        <div class="sd-viewer__code">
          <CodeBlock code={usageSnippet(asset)} lang="js" title="Use it in code" wrap />
        </div>
      )}

      <div class="sd-viewer__actions">
        {asset.status === 'ready' && ATTACHABLE.has(asset.kind) && (
          <Button variant="primary" icon={Paperclip} onClick={() => onAction('attach')}>
            Attach to message
          </Button>
        )}
        {asset.status === 'ready' && (
          <Button
            icon={Share}
            disabled={!blob}
            onClick={() => {
              // Called directly in the tap handler: Web Share on iOS requires the user gesture.
              if (blob) fireAndForget(() => actions.saveFile(blob, asset.name));
            }}
          >
            Save / Share
          </Button>
        )}
        {asset.status === 'failed' && (
          <Button variant="primary" icon={RotateCcw} onClick={() => onAction('retry')}>
            Try again
          </Button>
        )}
        {asset.status !== 'pending' && (
          <Button icon={Pencil} onClick={() => onAction('rename')}>
            Rename
          </Button>
        )}
        <Button variant="danger" icon={Trash} onClick={() => onAction('delete')}>
          {asset.status === 'pending' ? 'Stop and delete' : 'Delete'}
        </Button>
      </div>
    </div>
  );
}
