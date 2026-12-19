/** Media tools: generate_* (background jobs), check_media_jobs, list_assets. */
import type { AgentTool, ToolInputSchema } from '../../services';
import type { MediaCapability } from '../../types';
import type { MediaJobView } from '../media';
import { truncate } from '../util';
import type { ToolEnv } from './env';

const ASPECT = { type: 'string', enum: ['16:9', '9:16', '1:1', '4:5', '21:9'], description: "Defaults to the project's aspect." };

const SPECS: Record<MediaCapability, { name: string; description: string; schema: ToolInputSchema; use: (n: string) => string }> = {
  image: {
    name: 'generate_image',
    description:
      'Start generating a photoreal or illustrated image with a media provider. Returns the final asset name immediately while it renders in the background (about 10–60 s) — keep working and reference it by name. Write the prompt like a director of photography: subject, setting, framing, lens, lighting, mood, palette, and where to leave room for text.',
    schema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Asset file name, e.g. "city-dawn.png".' },
        prompt: { type: 'string', description: 'Detailed visual description.' },
        aspect: ASPECT,
        style: { type: 'string', description: 'Optional style id, e.g. "photoreal", "anime".' },
        references: { type: 'array', items: { type: 'string' }, description: 'Names of existing image assets to condition on (when supported).' },
        transparent: { type: 'boolean', description: 'Transparent background (cut-out subjects, when supported).' },
      },
      required: ['name', 'prompt'],
      additionalProperties: false,
    },
    use: (n) => `CV.draw.image('${n}', …), CV.sprite('${n}'), or { type: 'image', asset: '${n}' } in a movie`,
  },
  video: {
    name: 'generate_video',
    description:
      'Start generating a short video clip (typically 4–8 s) with a media provider. Returns the asset name immediately; rendering takes minutes and costs the most, so use it for one or two hero shots. Describe the shot: subject and action, camera move, lens, lighting, mood. Optionally animate an existing image asset.',
    schema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Asset file name, e.g. "waves.mp4".' },
        prompt: { type: 'string', description: 'Shot description: subject, action, camera, lighting, mood.' },
        aspect: ASPECT,
        durationSec: { type: 'number', description: 'Clip length in seconds.' },
        image: { type: 'string', description: 'Existing image asset to animate (image-to-video).' },
        withAudio: { type: 'boolean', description: 'Ask for native audio where supported.' },
        negativePrompt: { type: 'string', description: 'What to avoid.' },
      },
      required: ['name', 'prompt'],
      additionalProperties: false,
    },
    use: (n) => `CV.load.video('${n}') or { type: 'video', asset: '${n}' } in a movie`,
  },
  speech: {
    name: 'generate_speech',
    description:
      'Start generating a natural voice line with a media provider. Put the exact words in `text` and the delivery in `prompt` (e.g. "warm, curious, unhurried"). Returns the asset name immediately. One asset per line keeps timing flexible; play it with CV.voice.say(text, { asset }) for captions and lip sync.',
    schema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Asset file name, e.g. "line-1.mp3".' },
        text: { type: 'string', description: 'The exact words to speak.' },
        prompt: { type: 'string', description: 'Delivery direction: emotion, pace, character.' },
        voice: { type: 'string', description: 'Provider voice id or a description such as "deep male narrator".' },
        speed: { type: 'number', description: '0.5–2, default 1.' },
      },
      required: ['name', 'text'],
      additionalProperties: false,
    },
    use: (n) => `CV.voice.say(text, { asset: '${n}' }) or CV.audio.play('${n}')`,
  },
  sound: {
    name: 'generate_sound',
    description: 'Start generating a realistic sound effect or ambience. Name the source, the action and the space ("heavy wooden door slams in a stone hall, short reverb"). Returns the asset name immediately.',
    schema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Asset file name, e.g. "door-slam.mp3".' },
        prompt: { type: 'string', description: 'Source, action and acoustic space.' },
        durationSec: { type: 'number', description: 'Length in seconds.' },
        loop: { type: 'boolean', description: 'Seamless loop (ambience beds).' },
      },
      required: ['name', 'prompt'],
      additionalProperties: false,
    },
    use: (n) => `CV.audio.play('${n}', { at, volume })`,
  },
  music: {
    name: 'generate_music',
    description: 'Start generating a music track. Give genre, mood, tempo, instrumentation and arc ("builds to a lift at 0:08, clean ending at 0:15") and match the piece length. Returns the asset name immediately.',
    schema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Asset file name, e.g. "score.mp3".' },
        prompt: { type: 'string', description: 'Genre, mood, tempo, instruments, arc.' },
        durationSec: { type: 'number', description: 'Length in seconds (match the piece).' },
        instrumental: { type: 'boolean', description: 'No vocals (default for beds under narration).' },
      },
      required: ['name', 'prompt'],
      additionalProperties: false,
    },
    use: (n) => `CV.audio.play('${n}', { bus: 'music', volume: 0.7 }) or music: { asset: '${n}' } in a movie`,
  },
};

const ETA: Record<MediaCapability, string> = { image: '10–60 s', video: '1–6 min', speech: '5–20 s', sound: '5–30 s', music: '20–90 s' };

export function mediaTools(env: ToolEnv): AgentTool[] {
  const tools: AgentTool[] = [];
  for (const cap of Object.keys(SPECS) as MediaCapability[]) {
    if (!env.media.available(cap)) continue;
    const spec = SPECS[cap];
    tools.push({
      name: spec.name,
      description: spec.description,
      inputSchema: spec.schema,
      parallelSafe: true,
      async execute(input) {
        const r = await env.media.start(cap, input);
        if (!r.ok) throw new Error(r.error);
        const n = r.job.assetName;
        return `Started generating ${cap} "${n}" (usually ${ETA[cap]}). Use it now by that exact name — ${spec.use(n)} — and keep a drawn fallback while it renders (CV.assets.has('${n}')). check_media_jobs shows progress.`;
      },
      summarize: (input, out) => {
        const text = typeof out === 'string' ? out : out?.text ?? '';
        const m = /"([^"]+)"/.exec(text);
        return `Generating ${cap} ${m ? m[1] : typeof input.name === 'string' ? input.name : ''}`.trim();
      },
    });
  }
  if (tools.length) tools.push(checkJobsTool(env));
  return tools;
}

function checkJobsTool(env: ToolEnv): AgentTool {
  return {
    name: 'check_media_jobs',
    description: 'Show the status of the media generations started in this run (running, ready or failed, with errors).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    parallelSafe: true,
    async execute() {
      const jobs = env.media.jobs();
      if (!jobs.length) return 'No generations started in this run.';
      return jobs.map(describeJob).join('\n');
    },
    summarize: () => {
      const jobs = env.media.jobs();
      const running = jobs.filter((j) => j.status === 'running').length;
      return running ? `${running} generation${running === 1 ? '' : 's'} still running` : `${jobs.length} generation${jobs.length === 1 ? '' : 's'} finished`;
    },
  };
}

function describeJob(j: MediaJobView): string {
  const secs = Math.round(((j.endedAt ?? Date.now()) - j.startedAt) / 1000);
  if (j.status === 'running') return `${j.assetName} — ${j.capability}, generating for ${secs} s${typeof j.progress === 'number' ? ` (${Math.round(j.progress * 100)}%)` : ''}${j.message ? ` — ${j.message}` : ''}`;
  if (j.status === 'done') return `${j.assetName} — ${j.capability}, ready (${secs} s)`;
  return `${j.assetName} — ${j.capability}, failed: ${truncate(j.error ?? 'unknown error', 200)}`;
}

export function listAssetsTool(env: ToolEnv): AgentTool {
  return {
    name: 'list_assets',
    description: 'List the project assets (images, video, audio) with kind, size or duration and status. Reference assets in code by their exact name.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    parallelSafe: true,
    async execute() {
      const p = env.projects.get(env.projectId);
      if (!p) throw new Error('The project is no longer available.');
      if (!p.assets.length) return 'No assets yet.';
      return p.assets
        .map((a) => {
          const dims = a.width && a.height ? ` ${a.width}×${a.height}` : '';
          const dur = a.duration ? ` ${a.duration.toFixed(1)} s` : '';
          const st = a.status === 'ready' ? 'ready' : a.status === 'pending' ? 'generating' : `failed${a.error ? `: ${truncate(a.error, 100)}` : ''}`;
          return `${a.name} — ${a.kind}${dims}${dur}, ${st}${a.source === 'upload' ? ', uploaded by the user' : ''}`;
        })
        .join('\n');
    },
    summarize: () => {
      const n = env.projects.get(env.projectId)?.assets.length ?? 0;
      return `Listed ${n} asset${n === 1 ? '' : 's'}`;
    },
  };
}
