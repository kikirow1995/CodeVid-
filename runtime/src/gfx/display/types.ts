import type { LayerName } from '../../api';

export type BlendMode = GlobalCompositeOperation;

export const LAYERS: readonly LayerName[] = ['background', 'world', 'fx', 'ui'];

export function isLayer(v: unknown): v is LayerName {
  return v === 'background' || v === 'world' || v === 'fx' || v === 'ui';
}
