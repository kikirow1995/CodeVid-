/** What the player, headless runner, recorder and exporter share (built once per service). */
import type { BootAsset } from '../../runtime/src/bridge-protocol';
import type { BuiltDocument, PreviewProject, PreviewService } from '../services';
import type { AssetBlob } from './boot';
import type { DocumentExtras, DocumentMode } from './document';
import type { FrameEnv, PreviewTimings } from './frame';

export interface PreviewContext {
  doc: Document;
  env: FrameEnv;
  timings: PreviewTimings;
  /** Absolute URL of public/preview.html. */
  previewUrl(): string;
  /** Note that a frame runs this project's code, in case it takes the app down (running-note.ts). Returns "it stopped". */
  running(projectId: string): () => void;
  build(project: PreviewProject, mode: DocumentMode, extras?: DocumentExtras): Promise<BuiltDocument>;
  /** READY asset blobs (cached per project), then the project's data files. */
  readAssets(project: PreviewProject, signal?: AbortSignal): Promise<{ blobs: AssetBlob[]; failed: string[] }>;
  /** Fresh, transferable asset buffers for one load. */
  bootAssets(project: PreviewProject, signal?: AbortSignal): Promise<{ assets: BootAsset[]; failed: string[] }>;
}

export type RecordRequest = Parameters<PreviewService['record']>[1];
export type RecordFn = PreviewService['record'];
