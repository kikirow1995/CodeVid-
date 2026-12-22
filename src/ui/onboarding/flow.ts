/** Onboarding steps and what the footer offers on each (pure; tested). */
import type { Settings } from '../../types';

export const STEPS = ['welcome', 'connect', 'media', 'finish'] as const;
export type StepId = (typeof STEPS)[number];

/** Inside Claude the app reaches nothing but Claude: there are no media providers to set up. */
export function stepsFor(inClaudeApp: boolean): readonly StepId[] {
  return inClaudeApp ? STEPS.filter((step) => step !== 'media') : STEPS;
}

export interface StepContext {
  connected: boolean;
  /** Media provider keys saved. */
  providerKeys: number;
}

export interface FooterSpec {
  primary: string;
  /** Visual weight of the primary button: a skip reads quieter than a real "Continue". */
  emphasis: 'primary' | 'secondary';
  back: boolean;
}

export function footerFor(step: StepId, ctx: StepContext): FooterSpec {
  switch (step) {
    case 'welcome':
      return { primary: 'Get started', emphasis: 'primary', back: false };
    case 'connect':
      return ctx.connected ? { primary: 'Continue', emphasis: 'primary', back: true } : { primary: 'Set up later', emphasis: 'secondary', back: true };
    case 'media':
      return ctx.providerKeys > 0 ? { primary: 'Continue', emphasis: 'primary', back: true } : { primary: 'Skip for now', emphasis: 'secondary', back: true };
    case 'finish':
      return { primary: 'Start creating', emphasis: 'primary', back: true };
  }
}

export type ConnectionStatus = 'missing' | 'checking' | 'ok' | 'error';

/**
 * Whether Claude is usable: an API key that tested fine, or the Claude-account mode (which asks
 * for permission on first use, so it counts as connected unless a check failed).
 */
export function isConnected(s: Settings, status: ConnectionStatus, inClaudeApp: boolean): boolean {
  if (s.connection.mode === 'claude-app') return inClaudeApp && status !== 'error';
  return !!s.connection.apiKey && status === 'ok';
}

export function clampStep(i: number, count: number = STEPS.length): number {
  return Math.max(0, Math.min(count - 1, Math.floor(i)));
}
