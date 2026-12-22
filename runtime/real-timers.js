/**
 * esbuild inject for the 3D and export bundles: their own setTimeout & co. are the browser's.
 * On window these follow the piece's clock while frames are stepped, and an encoder waiting for
 * a timer inside a frame would then wait for ever.
 */
const real = (window.__CV_KERNEL__ && window.__CV_KERNEL__.real) || {
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (id) => window.clearTimeout(id),
  setInterval: (fn, ms) => window.setInterval(fn, ms),
  clearInterval: (id) => window.clearInterval(id),
};
const { setTimeout, clearTimeout, setInterval, clearInterval } = real;
export { setTimeout, clearTimeout, setInterval, clearInterval };
