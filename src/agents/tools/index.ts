/**
 * The tool set for one agent session. 'full' (API mode) gives file writing, preview, media,
 * library and project tools; 'light' (Claude-account mode, where files are written with the
 * inline protocol) gives only cheap read tools. Every tool is instrumented so the activity feed
 * shows it running, its progress notes, and errors without secrets.
 */
import type { AgentTool, ToolExecContext } from '../../services';
import { scrubSecrets } from '../secrets';
import type { AgentTracker } from '../tracker';
import { friendlyError, isCancelled, truncate } from '../util';
import type { ToolEnv } from './env';
import { fileTools } from './files';
import { getShortcutTool, saveShortcutTool, searchShortcutsTool } from './library';
import { listAssetsTool, mediaTools } from './media';
import { setProjectMetaTool } from './meta';
import { runPreviewTool } from './preview';

export type { ToolEnv, ToolHooks } from './env';

export interface BuildToolsOptions {
  mode: 'full' | 'light';
  /** Offer set_project_meta (the builder and integrator own the project's details; workers don't). */
  allowMeta?: boolean;
  /** Offer run_preview (default true; team workers can't run the unfinished piece). */
  preview?: boolean;
}

export function buildTools(env: ToolEnv, opts: BuildToolsOptions): AgentTool[] {
  if (opts.mode === 'light') return [...fileTools(env, { write: false }), searchShortcutsTool(env), getShortcutTool(env)];
  const tools: AgentTool[] = [
    ...fileTools(env, { write: true }),
    ...(opts.preview === false ? [] : [runPreviewTool(env)]),
    listAssetsTool(env),
    ...mediaTools(env),
    searchShortcutsTool(env),
    getShortcutTool(env),
    // Saving is learning: only when the user lets CodeVid learn from builds.
    ...(env.learning() ? [saveShortcutTool(env)] : []),
  ];
  if (opts.allowMeta) tools.push(setProjectMetaTool(env));
  return tools;
}

/** Wrap tools so the tracker sees them start and report progress, and errors never carry keys. */
export function instrumentTools(tools: AgentTool[], tracker: AgentTracker, secrets: () => string[]): AgentTool[] {
  return tools.map((tool) => ({
    ...tool,
    async execute(input: Record<string, unknown>, ctx: ToolExecContext) {
      tracker.markToolRunning(ctx.toolUseId, tool.name, input);
      const wrapped: ToolExecContext = {
        ...ctx,
        progress: (message: string) => {
          tracker.progress(ctx.toolUseId, message);
          try {
            ctx.progress(message);
          } catch {
            /* the adapter's progress sink is optional */
          }
        },
      };
      try {
        const out = await tool.execute(input, wrapped);
        if (typeof out === 'string') return scrubSecrets(out, secrets());
        return { ...out, text: scrubSecrets(out.text, secrets()) };
      } catch (e) {
        if (isCancelled(e, ctx.signal)) throw e;
        throw new Error(truncate(scrubSecrets(friendlyError(e), secrets()), 4000));
      }
    },
  }));
}
