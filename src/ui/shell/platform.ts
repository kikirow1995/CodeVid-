/** Device / browser detection used for install hints and keyboard handling. Pure functions take their inputs explicitly so they can be tested. */

export type OsKind = 'ios' | 'android' | 'other';
export type BrowserKind = 'safari' | 'chrome' | 'firefox' | 'edge' | 'samsung' | 'in-app' | 'other';

export interface PlatformInfo {
  os: OsKind;
  browser: BrowserKind;
}

export interface UaInput {
  userAgent: string;
  /** navigator.maxTouchPoints — iPadOS reports a Mac user agent but has touch points. */
  maxTouchPoints?: number;
}

const IN_APP = /FBAN|FBAV|Instagram|Line\/|MicroMessenger|Twitter|TikTok|Snapchat|LinkedInApp|GSA\/|Pinterest/i;

export function detectPlatform({ userAgent: ua, maxTouchPoints = 0 }: UaInput): PlatformInfo {
  const iPadOs = /Macintosh/.test(ua) && maxTouchPoints > 1;
  const os: OsKind = /iPhone|iPad|iPod/.test(ua) || iPadOs ? 'ios' : /Android/i.test(ua) ? 'android' : 'other';
  let browser: BrowserKind = 'other';
  if (IN_APP.test(ua)) browser = 'in-app';
  else if (/EdgiOS|EdgA|Edg\//.test(ua)) browser = 'edge';
  else if (/SamsungBrowser/.test(ua)) browser = 'samsung';
  else if (/FxiOS|Firefox\//.test(ua)) browser = 'firefox';
  else if (/CriOS|Chrome\/|Chromium\//.test(ua)) browser = 'chrome';
  else if (/Safari\//.test(ua) && /Version\//.test(ua)) browser = 'safari';
  return { os, browser };
}

export type InstallHintMode = 'prompt' | 'ios' | null;

/**
 * Which install affordance to offer:
 * - 'prompt': the browser gave us a BeforeInstallPromptEvent (Android / desktop Chromium).
 * - 'ios': iOS has no prompt; show the "Share → Add to Home Screen" steps (Safari, and other iOS
 *   browsers that support it since iOS 16.4; not in-app web views, which cannot install).
 */
export function installHintMode(p: PlatformInfo, env: { standalone: boolean; inClaudeApp: boolean; hasPrompt: boolean }): InstallHintMode {
  if (env.standalone || env.inClaudeApp) return null;
  if (env.hasPrompt) return 'prompt';
  if (p.os === 'ios' && p.browser !== 'in-app') return 'ios';
  return null;
}

/** Current platform (memoised). */
let cached: PlatformInfo | null = null;
export function currentPlatform(): PlatformInfo {
  if (cached) return cached;
  if (typeof navigator === 'undefined') return { os: 'other', browser: 'other' };
  cached = detectPlatform({ userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints });
  return cached;
}

export function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Touch-first device (phones/tablets): the on-screen keyboard appears for text fields. */
export function isCoarsePointer(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
}
