/**
 * Entry of codevid.js. Creates the kernel from window.__CV_BOOT__, installs every module
 * (each guarded so one failing module cannot take the runtime down) and finalizes.
 */
import { createKernel } from './core/kernel-impl';
import { readBoot } from './core/boot';
import { installPolyfills } from './core/polyfills';
import { installGfx } from './gfx';
import { installFx } from './fx';
import { installAudio } from './audio';
import { installGame } from './game';
import { installMovie } from './movie';
import { installRecorder } from './recorder';
import type { Kernel } from './kernel';

installPolyfills();
const k = createKernel(readBoot());
window.__CV_KERNEL__ = k;

const installers: [string, (k: Kernel) => void][] = [
  ['gfx', installGfx],
  ['fx', installFx],
  ['audio', installAudio],
  ['game', installGame],
  ['movie', installMovie],
  ['recorder', installRecorder],
];
for (const [name, install] of installers) {
  try {
    install(k);
  } catch (err) {
    k.reportError(err, 'runtime');
    k.log('error', `[CodeVid] module "${name}" failed to install`);
  }
}
k.finalize();
