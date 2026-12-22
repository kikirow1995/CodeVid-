import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../../app/defaults';
import type { Settings } from '../../types';
import { clampStep, footerFor, isConnected, STEPS, stepsFor } from './flow';

const withConnection = (connection: Settings['connection']): Settings => ({ ...DEFAULT_SETTINGS, connection });

describe('onboarding flow', () => {
  it('has four steps and clamps indexes', () => {
    expect(STEPS).toEqual(['welcome', 'connect', 'media', 'finish']);
    expect(clampStep(-3)).toBe(0);
    expect(clampStep(1.7)).toBe(1);
    expect(clampStep(99)).toBe(3);
  });

  it('leaves media providers out inside Claude, where they cannot be reached', () => {
    expect(stepsFor(false)).toEqual(STEPS);
    expect(stepsFor(true)).toEqual(['welcome', 'connect', 'finish']);
    expect(clampStep(99, stepsFor(true).length)).toBe(2);
  });

  it('makes skipping visibly quieter than continuing', () => {
    expect(footerFor('welcome', { connected: false, providerKeys: 0 })).toEqual({ primary: 'Get started', emphasis: 'primary', back: false });
    expect(footerFor('connect', { connected: false, providerKeys: 0 })).toMatchObject({ primary: 'Set up later', emphasis: 'secondary' });
    expect(footerFor('connect', { connected: true, providerKeys: 0 })).toMatchObject({ primary: 'Continue', emphasis: 'primary' });
    expect(footerFor('media', { connected: true, providerKeys: 0 })).toMatchObject({ primary: 'Skip for now', emphasis: 'secondary' });
    expect(footerFor('media', { connected: true, providerKeys: 2 })).toMatchObject({ primary: 'Continue', emphasis: 'primary' });
    expect(footerFor('finish', { connected: true, providerKeys: 0 })).toMatchObject({ primary: 'Start creating', back: true });
  });

  it('counts a tested API key or the Claude account as connected', () => {
    expect(isConnected(withConnection({ mode: 'api', apiKey: 'sk-ant-x' }), 'ok', false)).toBe(true);
    expect(isConnected(withConnection({ mode: 'api', apiKey: 'sk-ant-x' }), 'error', false)).toBe(false);
    expect(isConnected(withConnection({ mode: 'api' }), 'ok', false)).toBe(false);
    expect(isConnected(withConnection({ mode: 'claude-app' }), 'checking', true)).toBe(true);
    expect(isConnected(withConnection({ mode: 'claude-app' }), 'error', true)).toBe(false);
    expect(isConnected(withConnection({ mode: 'claude-app' }), 'ok', false)).toBe(false);
  });
});
