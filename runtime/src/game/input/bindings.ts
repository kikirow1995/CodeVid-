/** Default action map. Touch buttons add `Touch:<action>` implicitly for every action. */
export const DEFAULT_BINDINGS: Record<string, string[]> = {
  jump: ['Space', 'ArrowUp', 'KeyW', 'KeyZ', 'Pad:A'],
  fire: ['KeyX', 'KeyJ', 'Enter', 'NumpadEnter', 'Pad:B'],
  action: ['KeyE', 'KeyC', 'ShiftLeft', 'ShiftRight', 'Pad:X'],
  a: ['KeyZ', 'KeyJ', 'Pad:A'],
  b: ['KeyX', 'KeyK', 'Pad:B'],
  left: ['ArrowLeft', 'KeyA', 'Pad:Left'],
  right: ['ArrowRight', 'KeyD', 'Pad:Right'],
  up: ['ArrowUp', 'KeyW', 'Pad:Up'],
  down: ['ArrowDown', 'KeyS', 'Pad:Down'],
  pause: ['Escape', 'KeyP', 'Pad:Start'],
};

/** Standard-mapping gamepad button index → code. */
export const PAD_BUTTONS = [
  'Pad:A', 'Pad:B', 'Pad:X', 'Pad:Y', 'Pad:LB', 'Pad:RB', 'Pad:LT', 'Pad:RT', 'Pad:Select', 'Pad:Start',
  'Pad:LS', 'Pad:RS', 'Pad:Up', 'Pad:Down', 'Pad:Left', 'Pad:Right', 'Pad:Home',
] as const;

export const DIRECTIONS = ['left', 'right', 'up', 'down'] as const;

/** Keys that never count as "press any key" (modifiers, OS keys). */
export const NOT_ANY = new Set(['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight', 'Tab', 'CapsLock', 'Fn', 'ContextMenu', 'OSLeft', 'OSRight']);

/** Fallback when KeyboardEvent.code is empty (old Android keyboards report only `key`). */
export function codeFromKey(key: string): string {
  if (!key) return '';
  if (key === ' ' || key === 'Spacebar') return 'Space';
  if (/^[a-z]$/i.test(key)) return 'Key' + key.toUpperCase();
  if (/^[0-9]$/.test(key)) return 'Digit' + key;
  const map: Record<string, string> = { Up: 'ArrowUp', Down: 'ArrowDown', Left: 'ArrowLeft', Right: 'ArrowRight', Esc: 'Escape' };
  return map[key] ?? key;
}
