/**
 * OWNER: app-core agent (A6). Implements AppActions (see ./actions-types.ts).
 *
 * `actions` is a plain object so dev harnesses and tests can override methods with
 * Object.assign; implementations call each other through it, so overrides take effect.
 * The methods live in per-concern factories:
 *   actions-core.ts      init, navigation, toasts, haptics, reset, install, update
 *   actions-settings.ts  settings, API keys, connection test, models
 *   actions-projects.ts  projects, files, versions, assets, rating, .codevid.json
 *   actions-runs.ts      startRun / cancelRun / runsFor
 *   actions-media.ts     exports, saveFile, manual media generation
 */
import type { AppActions } from './actions-types';
import { coreActions } from './actions-core';
import { mediaActions } from './actions-media';
import { projectActions } from './actions-projects';
import { runActions } from './actions-runs';
import { settingsActions } from './actions-settings';

export const actions = {} as AppActions;

const implementation: AppActions = {
  ...coreActions(actions),
  ...settingsActions(actions),
  ...projectActions(actions),
  ...runActions(actions),
  ...mediaActions(actions),
};

Object.assign(actions, implementation);
