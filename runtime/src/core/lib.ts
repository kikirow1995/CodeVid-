/** CV.lib — the shortcut library: a plain object plus a non-enumerable define(name, value). */
import type { CVApi } from '../api';
import type { WarnFn } from './util';

export function createLib(warn: WarnFn): CVApi['lib'] {
  const lib: Record<string, unknown> = {};
  Object.defineProperty(lib, 'define', {
    enumerable: false,
    configurable: false,
    writable: false,
    value(name: string, value: unknown): void {
      if (typeof name !== 'string' || !name || name === 'define') {
        warn(`lib-name:${String(name)}`, `CV.lib.define(name, value): name must be a non-empty string other than "define"`);
        return;
      }
      if (Object.prototype.hasOwnProperty.call(lib, name)) {
        warn(`lib-overwrite:${name}`, `CV.lib.define: "${name}" is already defined — overwriting`);
      }
      lib[name] = value;
    },
  });
  return lib as CVApi['lib'];
}
