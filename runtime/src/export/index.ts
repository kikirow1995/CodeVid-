/**
 * Entry of codevid-export.js: installs window.__CV_EXPORT__ (ExportBundle, kernel.ts), the
 * frame-exact WebCodecs encoder the recorder uses for smooth exports, plus MediaRecorder
 * post-processing (WebM → MP4, WebM remux). Loaded after codevid.js; needs no kernel.
 */
import { createEncoder } from './encoder';
import { fixWebm, toMp4 } from './convert';
import { probe } from './probe';
import type { ExportBundleExt } from './shared';

const bundle: ExportBundleExt = {
  version: __CV_VERSION__,
  probe,
  createEncoder,
  toMp4,
  fixWebm,
};

if (typeof window !== 'undefined' && !window.__CV_EXPORT__) {
  Object.defineProperty(window, '__CV_EXPORT__', { value: Object.freeze(bundle), enumerable: false, configurable: true });
}
