/** run_preview: the agent checks its own work with the same headless run QA uses. */
import type { AgentTool, ToolOutput } from '../../services';
import { checkToToolOutput } from '../qa';
import { clamp } from '../util';
import type { ToolEnv } from './env';

function textOf(out: ToolOutput | undefined): string {
  return typeof out === 'string' ? out : out?.text ?? '';
}

export function runPreviewTool(env: ToolEnv): AgentTool {
  return {
    name: 'run_preview',
    description: `Run the project headlessly in the real player: returns runtime and syntax errors, the last log lines, performance numbers${env.vision ? ' and 3–4 frames captured across the timeline so you can see the result' : ''}. Use it after writing the files and after fixes.`,
    inputSchema: {
      type: 'object',
      properties: {
        duration: { type: 'number', description: 'Seconds of virtual time to run (default: the piece length, else 8; max 40).' },
      },
      additionalProperties: false,
    },
    async execute(input, ctx) {
      const duration = typeof input.duration === 'number' && Number.isFinite(input.duration) ? clamp(input.duration, 2, 40) : undefined;
      ctx.progress('Running the preview…');
      const check = await env.hooks.runPreview({ duration, signal: ctx.signal });
      return checkToToolOutput(check, env.vision);
    },
    summarize: (_input, out) => {
      const t = textOf(out);
      if (/^No errors\./.test(t)) return 'Preview ran without errors';
      const m = /^(\d+) problem/.exec(t);
      if (m) return `Preview found ${m[1]} problem${m[1] === '1' ? '' : 's'}`;
      return 'Preview could not run';
    },
  };
}
