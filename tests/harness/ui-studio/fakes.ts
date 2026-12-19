/** Fake services (setServices) and fake actions (Object.assign(actions, …)) for the ui-studio harness. No network. */
import type { AppServices, PreviewController, PreviewProject, PreviewState, ProviderService, ShortcutDraft, ShortcutService, VoiceInfo } from '../../../src/services';
import type { AssetMeta, ID, MediaCapability, Project, ProviderId, ProviderInfo, RunState, Shortcut, ShortcutIndexEntry } from '../../../src/types';
import type { AppActions } from '../../../src/app/actions-types';
import { actions } from '../../../src/app/actions';
import { setServices } from '../../../src/app/container';
import { mergeDeep } from '../../../src/app/defaults';
import { currentProject, exportJobs, route, runs, settings, toasts, type ExportJob, type Route } from '../../../src/app/state';
import { STREAM_CODE, STREAM_WORDS, makeShortcuts } from './fixtures';

export interface HarnessOptions {
  scenario: string;
  providers: 'some' | 'none' | 'all';
  stream: boolean;
}

// ───────────────────────────── media blobs ─────────────────────────────

const blobs = new Map<ID, Blob>();
const urls = new Map<ID, string>();

export function drawSkyline(w: number, h: number, hue = 200, flash = 0): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  const sky = g.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, `hsl(${hue + 60}, 70%, ${8 + flash * 30}%)`);
  sky.addColorStop(0.6, `hsl(${hue}, 80%, ${18 + flash * 30}%)`);
  sky.addColorStop(1, '#05060a');
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  let x = 0;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  while (x < w) {
    const bw = w * (0.06 + rnd() * 0.1);
    const bh = h * (0.25 + rnd() * 0.45);
    g.fillStyle = '#0b0d16';
    g.fillRect(x, h - bh, bw, bh);
    for (let wy = h - bh + 8; wy < h - 6; wy += 12) {
      for (let wx = x + 4; wx < x + bw - 6; wx += 9) {
        if (rnd() < 0.35) {
          g.fillStyle = rnd() < 0.5 ? 'rgba(255,79,63,0.8)' : 'rgba(46,196,182,0.75)';
          g.fillRect(wx, wy, 4, 5);
        }
      }
    }
    x += bw + 2;
  }
  return c;
}

async function canvasBlob(c: HTMLCanvasElement, type = 'image/png'): Promise<Blob> {
  return new Promise((resolve) => c.toBlob((b) => resolve(b ?? new Blob([], { type })), type, 0.85));
}

/** A short WAV (rain-like noise or a tone) so audio tiles can play. */
function wavBlob(seconds: number, kind: 'noise' | 'tone'): Blob {
  const rate = 8000;
  const n = Math.floor(seconds * rate);
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + n * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const s = kind === 'noise' ? (Math.random() * 2 - 1) * 0.2 : Math.sin((i / rate) * 2 * Math.PI * 220) * 0.2;
    v.setInt16(44 + i * 2, s * 32767, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

export async function seedAssetBlobs(assets: AssetMeta[]): Promise<void> {
  for (const a of assets) {
    if (a.status !== 'ready') continue;
    if (a.kind === 'image') {
      const portrait = (a.height ?? 1) > (a.width ?? 1);
      blobs.set(a.id, await canvasBlob(drawSkyline(portrait ? 360 : 640, portrait ? 640 : 360, a.name.includes('ref') ? 300 : 200), 'image/png'));
    } else if (a.kind === 'audio') {
      blobs.set(a.id, wavBlob(Math.min(a.duration ?? 2, 3), a.name.includes('narr') ? 'tone' : 'noise'));
    }
  }
}

export function screenshotUrls(count: number): string[] {
  return Array.from({ length: count }, (_, i) => drawSkyline(180, 320, 180 + i * 25, i === 2 ? 0.6 : 0).toDataURL('image/jpeg', 0.7));
}

/** A short real WebM (when MediaRecorder works here), else an empty blob. */
export async function makeTestVideo(): Promise<Blob> {
  try {
    const c = drawSkyline(270, 480);
    const g = c.getContext('2d')!;
    const stream = (c as HTMLCanvasElement & { captureStream(fps: number): MediaStream }).captureStream(30);
    const rec = new MediaRecorder(stream, { mimeType: 'video/webm' });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const done = new Promise<void>((r) => (rec.onstop = () => r()));
    rec.start(100);
    const t0 = performance.now();
    await new Promise<void>((resolve) => {
      const step = () => {
        const t = (performance.now() - t0) / 1000;
        g.drawImage(drawSkyline(270, 480, 200 + t * 40, t % 1 < 0.1 ? 0.5 : 0), 0, 0);
        if (t < 1.2) requestAnimationFrame(step);
        else resolve();
      };
      step();
    });
    rec.stop();
    await done;
    return new Blob(chunks, { type: 'video/webm' });
  } catch {
    return new Blob([], { type: 'video/webm' });
  }
}

// ───────────────────────────── fake preview ─────────────────────────────

function sceneDoc(aspect: string, broken: boolean): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%;background:#05060a;overflow:hidden}canvas{display:block;width:100%;height:100%}</style></head>
<body><canvas id="c"></canvas><script>
const c=document.getElementById('c'),g=c.getContext('2d');let playing=true,t=0,last=performance.now(),flash=0;
function size(){c.width=innerWidth*devicePixelRatio;c.height=innerHeight*devicePixelRatio}size();addEventListener('resize',size);
const drops=Array.from({length:240},()=>({x:Math.random(),y:Math.random(),v:.6+Math.random()*.9}));
const bld=[];let x=0;while(x<1){const w=.06+Math.random()*.1;bld.push({x,w,h:.25+Math.random()*.45,win:Array.from({length:40},()=>Math.random())});x+=w+.004}
addEventListener('message',e=>{if(e.data&&e.data.type==='play')playing=true;if(e.data&&e.data.type==='pause')playing=false;if(e.data&&e.data.type==='restart')t=0});
function frame(now){const dt=Math.min(.05,(now-last)/1000);last=now;if(playing){t+=dt;if(Math.random()<.006)flash=1;flash*=Math.exp(-dt/.18)}
const W=c.width,H=c.height,s=g.createLinearGradient(0,0,0,H);s.addColorStop(0,'hsl(260,70%,'+(8+flash*35)+'%)');s.addColorStop(.6,'hsl(200,80%,'+(16+flash*30)+'%)');s.addColorStop(1,'#05060a');g.fillStyle=s;g.fillRect(0,0,W,H);
for(const b of bld){g.fillStyle='#0b0d16';g.fillRect(b.x*W,H-b.h*H,b.w*W,b.h*H);let i=0;for(let wy=H-b.h*H+10;wy<H-8;wy+=16*devicePixelRatio)for(let wx=b.x*W+5;wx<(b.x+b.w)*W-8;wx+=11*devicePixelRatio){const on=b.win[i++%40];if(on<.35){g.fillStyle=on<.17?'rgba(255,79,63,.85)':'rgba(46,196,182,.8)';g.fillRect(wx,wy,4*devicePixelRatio,5*devicePixelRatio)}}}
g.strokeStyle='rgba(140,210,255,.55)';g.lineWidth=1.4*devicePixelRatio;g.beginPath();for(const d of drops){if(playing)d.y=(d.y+d.v*dt)%1;const px=d.x*W,py=d.y*H;g.moveTo(px,py);g.lineTo(px-4,py+18*devicePixelRatio)}g.stroke();
const a=Math.min(1,Math.max(0,(t%12-1.2)*1.5));g.globalAlpha=a;g.fillStyle='#fff';g.shadowColor='#ff4f3f';g.shadowBlur=24*devicePixelRatio;g.font='700 '+Math.round(W*.11)+'px system-ui';g.textAlign='center';g.fillText('NEON RAIN',W/2,H*.3);g.shadowBlur=0;g.globalAlpha=1;
${broken ? "g.fillStyle='rgba(255,90,106,.12)';g.fillRect(0,0,W,H);" : ''}
requestAnimationFrame(frame)}requestAnimationFrame(frame);
</script></body></html>`;
}

function fakePreviewService(opts: HarnessOptions): AppServices['preview'] {
  return {
    async buildDocument() {
      throw new Error('not in harness');
    },
    async runHeadless() {
      throw new Error('not in harness');
    },
    async record() {
      throw new Error('not in harness');
    },
    async exportStandaloneHtml() {
      return new Blob(['<!doctype html>'], { type: 'text/html' });
    },
    mount(container: HTMLElement, project: PreviewProject, mo = {}): PreviewController {
      const broken = opts.scenario === 'error';
      const iframe = document.createElement('iframe');
      iframe.setAttribute('sandbox', 'allow-scripts');
      iframe.title = `Preview of ${project.title}`;
      iframe.srcdoc = sceneDoc(project.aspect, broken);
      container.appendChild(iframe);
      const duration = project.durationSec ?? 12;
      const state: PreviewState = {
        status: 'loading',
        time: 0,
        duration,
        playing: mo.autoplay !== false,
        fps: 60,
        muted: mo.muted !== false,
        audioLocked: opts.scenario === 'locked',
        info: {
          version: '1.0.0',
          mode: 'interactive',
          stage: { width: 1080, height: 1920, aspect: 9 / 16 },
          duration,
          uses: { three: false, audio: true, game: false, movie: false, fx: ['glow'], stage: true, extraCanvases: 0 },
          assetsMissing: [],
          fontsFailed: [],
        },
        errors: broken
          ? [
              { message: "TypeError: Cannot read properties of undefined (reading 'width')", source: 'scene.js', line: 14, column: 22, kind: 'error', t: 0.4, count: 3, stack: "TypeError: Cannot read properties of undefined (reading 'width')\n    at scene.js:14:22\n    at CV.scene (runtime.js:812:9)" },
              { message: "Asset 'thunder.mp3' is not ready yet", source: 'main.js', line: 2, column: 30, kind: 'runtime', t: 1.1 },
            ]
          : [],
        logs: [
          { level: 'info', text: 'CV runtime 1.0.0 · 1080×1920 · 60 fps', t: 0 },
          { level: 'log', text: 'scene "skyline" ready', t: 0.02 },
          { level: 'warn', text: 'Font "Space Grotesk" loaded from cache', t: 0.05 },
        ],
        loadCount: 1,
      };
      const emit = () => mo.onState?.({ ...state, errors: [...state.errors], logs: [...state.logs] });
      const post = (type: string) => iframe.contentWindow?.postMessage({ type }, '*');
      const timers = [
        setTimeout(() => {
          state.status = broken ? 'error' : 'running';
          emit();
        }, 350),
        setInterval(() => {
          if (state.playing && state.status === 'running') {
            state.time = (state.time + 0.5) % duration;
            emit();
          }
        }, 500),
      ];
      const ctrl: PreviewController = {
        iframe,
        get state() {
          return state;
        },
        update() {
          state.loadCount++;
          emit();
        },
        reload() {
          state.loadCount++;
          state.time = 0;
          emit();
        },
        play() {
          state.playing = true;
          post('play');
          emit();
        },
        pause() {
          state.playing = false;
          post('pause');
          emit();
        },
        toggle() {
          if (state.playing) this.pause();
          else this.play();
        },
        restart() {
          state.time = 0;
          post('restart');
          emit();
        },
        seek(t: number) {
          state.time = Math.max(0, Math.min(duration, t));
          emit();
        },
        setMuted(m: boolean) {
          state.muted = m;
          if (!m) state.audioLocked = false;
          emit();
        },
        setVolume() {},
        setRate() {},
        async capture() {
          throw new Error('not in harness');
        },
        async recordRealtime() {
          throw new Error('not in harness');
        },
        stopRecording() {},
        destroy() {
          timers.forEach((t) => clearInterval(t as unknown as number));
          iframe.remove();
        },
      };
      return ctrl;
    },
  } as AppServices['preview'];
}

// ───────────────────────────── fake providers ─────────────────────────────

const PROVIDERS: ProviderInfo[] = [
  { id: 'openai', name: 'OpenAI', capabilities: ['image', 'speech'], defaultModels: { image: 'gpt-image-1', speech: 'gpt-4o-mini-tts' }, models: {}, keyUrl: 'https://platform.openai.com/api-keys', needsProxy: false },
  { id: 'elevenlabs', name: 'ElevenLabs', capabilities: ['speech', 'sound', 'music'], defaultModels: { speech: 'eleven_multilingual_v2', sound: 'sound-generation', music: 'music_v1' }, models: {}, keyUrl: 'https://elevenlabs.io', needsProxy: false },
  { id: 'gemini', name: 'Gemini', capabilities: ['image', 'video', 'music'], defaultModels: { image: 'imagen-4', video: 'veo-3.1-generate-preview', music: 'lyria-2' }, models: {}, keyUrl: 'https://aistudio.google.com', needsProxy: true },
  { id: 'fal', name: 'fal', capabilities: ['image', 'video'], defaultModels: { image: 'flux-pro', video: 'kling-2' }, models: {}, keyUrl: 'https://fal.ai', needsProxy: false },
];

function fakeProviders(opts: HarnessOptions): ProviderService {
  const configured: ProviderId[] = opts.providers === 'none' ? [] : opts.providers === 'all' ? ['openai', 'elevenlabs', 'gemini', 'fal'] : ['openai', 'elevenlabs'];
  const pick = (cap: MediaCapability) => {
    const p = PROVIDERS.find((x) => configured.includes(x.id) && x.capabilities.includes(cap));
    return p ? { provider: p.id, model: p.defaultModels[cap] ?? 'default' } : null;
  };
  const voices: VoiceInfo[] = [
    { id: 'v-aria', name: 'Aria', gender: 'female', accent: 'American', description: 'Warm, expressive narrator' },
    { id: 'v-roger', name: 'Roger', gender: 'male', accent: 'British', description: 'Deep, calm, documentary' },
    { id: 'v-kai', name: 'Kai', gender: 'male', accent: 'Australian', description: 'Energetic and young' },
  ];
  const fail = async () => {
    throw new Error('not in harness');
  };
  return {
    providers: PROVIDERS,
    configured: () => configured,
    isAvailable: (cap) => !!pick(cap),
    pick: (cap) => pick(cap),
    generateImage: fail,
    generateVideo: fail,
    generateSpeech: fail,
    generateSound: fail,
    generateMusic: fail,
    listVoices: (provider) => new Promise((resolve) => setTimeout(() => resolve(provider === 'elevenlabs' ? voices : voices.slice(0, 2)), 300)),
    testKey: async () => ({ ok: true, message: 'ok' }),
  } as ProviderService;
}

// ───────────────────────────── fake shortcuts ─────────────────────────────

export function fakeShortcuts(): ShortcutService & { all(): Shortcut[] } {
  const items = new Map<ID, Shortcut>(makeShortcuts().map((s) => [s.id, s]));
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((fn) => fn());
  const all = () => [...items.values()];
  const byName = (n: string) => all().find((s) => s.name === n);
  const entry = (s: Shortcut, score = 1): ShortcutIndexEntry => ({ name: s.name, kind: s.kind, title: s.title, whenToUse: s.whenToUse, tags: s.tags, score });
  const svc: ShortcutService & { all(): Shortcut[] } = {
    all,
    async ensureSeeded() {},
    async list(f = {}) {
      return all()
        .filter((s) => (!f.status || s.status === f.status) && (!f.kind || s.kind === f.kind) && (!f.createdBy || s.createdBy === f.createdBy))
        .sort((a, b) => b.updatedAt - a.updatedAt);
    },
    async get(idOrName) {
      return items.get(idOrName) ?? byName(idOrName);
    },
    async search(query, o = {}) {
      const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
      return all()
        .filter((s) => s.status === 'active' || (o.includePending && s.status === 'pending'))
        .map((s) => {
          const hay = `${s.name} ${s.title} ${s.description} ${s.tags.join(' ')}`.toLowerCase();
          return { s, score: terms.reduce((n, t) => n + (hay.includes(t) ? 1 : 0), 0) };
        })
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, o.limit ?? 20)
        .map((x) => entry(x.s, x.score));
    },
    async index() {
      return all().map((s) => entry(s));
    },
    async save(draft: ShortcutDraft, origin) {
      if (all().some((s) => s.name === draft.name)) return { action: 'rejected', reason: `The name "${draft.name}" is already taken.` };
      const t = Date.now();
      const s: Shortcut = {
        ...draft,
        id: `s-${t.toString(36)}`,
        createdBy: origin.createdBy,
        status: origin.status ?? 'active',
        version: 1,
        history: [{ version: 1, content: draft.content, updatedAt: t, note: 'Created' }],
        stats: { uses: 0, wins: 0, losses: 0 },
        createdAt: t,
        updatedAt: t,
      };
      items.set(s.id, s);
      emit();
      return { action: 'created', shortcut: s };
    },
    async update(id, patch) {
      const cur = items.get(id);
      if (!cur) throw new Error('This shortcut no longer exists.');
      const t = Date.now();
      const target = /^Proposed update of "([^"]+)"/.exec(cur.history?.[0]?.note ?? '')?.[1];
      if (cur.status === 'pending' && patch.status === 'active' && target && byName(target)) {
        const tgt = byName(target)!;
        const next: Shortcut = { ...tgt, content: cur.content, version: tgt.version + 1, updatedAt: t, history: [...(tgt.history ?? []), { version: tgt.version + 1, content: cur.content, updatedAt: t, note: 'Approved update: flicker intro' }] };
        items.set(tgt.id, next);
        items.delete(cur.id);
        emit();
        return next;
      }
      const { note, status, ...draft } = patch;
      const contentChanged = draft.content !== undefined && draft.content !== cur.content;
      const next: Shortcut = { ...cur, ...(draft as Partial<Shortcut>), status: status ?? cur.status, updatedAt: t };
      if (contentChanged) {
        next.version = cur.version + 1;
        next.history = [...(cur.history ?? []), { version: next.version, content: next.content, updatedAt: t, note: note || 'Edited' }];
      }
      items.set(id, next);
      emit();
      return next;
    },
    async remove(id) {
      items.delete(id);
      emit();
    },
    async recordUse() {},
    referencedIn: () => [],
    async codeFor() {
      return [];
    },
    async exportJson() {
      return JSON.stringify({ format: 'codevid-shortcuts', version: 1, shortcuts: all() });
    },
    async importJson(json) {
      const data = JSON.parse(json) as { shortcuts?: Shortcut[] };
      let added = 0;
      let skipped = 0;
      for (const s of data.shortcuts ?? []) {
        if (items.has(s.id)) skipped++;
        else {
          items.set(s.id, s);
          added++;
        }
      }
      emit();
      return { added, updated: 0, skipped };
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  return svc;
}

export function installServices(opts: HarnessOptions): void {
  const shortcuts = fakeShortcuts();
  const services = {
    storage: {} as AppServices['storage'],
    connection: () => null,
    preview: fakePreviewService(opts),
    providers: fakeProviders(opts),
    shortcuts,
    orchestrator: { start: () => ({ id: 'x', cancel() {}, done: new Promise<RunState>(() => {}) }), active: () => [] },
    projects: {
      async getAssetBlob(_p: ID, assetId: ID) {
        return blobs.get(assetId);
      },
    } as unknown as AppServices['projects'],
  } as AppServices;
  setServices(services);
}

// ───────────────────────────── fake actions ─────────────────────────────

const history: Route[] = [];
let toastSeq = 0;

function patchProject(fn: (p: Project) => Project): void {
  const p = currentProject.peek();
  if (p) currentProject.value = { ...fn(p), updatedAt: Date.now() };
}

export function installActions(opts: HarnessOptions, fixtures: { project: Project | null }): void {
  const fakes: Partial<AppActions> = {
    navigate(r: Route, o?: { replace?: boolean }) {
      if (!o?.replace) history.push(route.peek());
      route.value = r;
    },
    back() {
      route.value = history.pop() ?? { name: 'projects' };
    },
    toast(message, kind = 'info', o) {
      const t = { id: `t${++toastSeq}`, message, kind, action: o?.action, timeoutMs: o?.timeoutMs ?? 4000 };
      toasts.value = [...toasts.peek(), t];
      setTimeout(() => (toasts.value = toasts.peek().filter((x) => x.id !== t.id)), t.timeoutMs);
    },
    haptic() {},
    async updateSettings(patch) {
      settings.value = mergeDeep(settings.peek(), patch);
    },
    async openProject(id) {
      await new Promise((r) => setTimeout(r, 250));
      if (fixtures.project && fixtures.project.id === id) currentProject.value = fixtures.project;
    },
    async updateProject(id, patch) {
      patchProject((p) => ({ ...p, ...patch }));
    },
    async duplicateProject() {
      actions.toast('Duplicated (harness).', 'success');
      return null;
    },
    async deleteProject() {
      actions.toast('Deleted (harness).', 'info');
    },
    async writeFile(_id, path, content) {
      patchProject((p) => ({ ...p, files: { ...p.files, [path]: { path, content, updatedAt: Date.now() } } }));
    },
    async deleteFile(_id, path) {
      patchProject((p) => {
        const files = { ...p.files };
        delete files[path];
        return { ...p, files };
      });
    },
    async restoreVersion(_id, versionId) {
      patchProject((p) => ({ ...p, files: { ...(p.versions.find((v) => v.id === versionId)?.files ?? p.files) } }));
      actions.toast('Version restored.', 'success');
    },
    async addAssetFromFile(_id, file) {
      const kind = file.type.startsWith('image/') ? 'image' : file.type.startsWith('audio/') ? 'audio' : file.type.startsWith('video/') ? 'video' : 'other';
      const a: AssetMeta = { id: `a-${Date.now().toString(36)}`, name: file.name, kind, mime: file.type, size: file.size, source: 'upload', status: 'ready', createdAt: Date.now() };
      blobs.set(a.id, file);
      patchProject((p) => ({ ...p, assets: [...p.assets, a] }));
      return a;
    },
    async deleteAsset(_id, assetId) {
      patchProject((p) => ({ ...p, assets: p.assets.filter((a) => a.id !== assetId) }));
    },
    async renameAsset(_id, assetId, name) {
      patchProject((p) => ({ ...p, assets: p.assets.map((a) => (a.id === assetId ? { ...a, name } : a)) }));
    },
    async getAssetUrl(_id, assetId) {
      const b = blobs.get(assetId);
      if (!b) return undefined;
      let u = urls.get(assetId);
      if (!u) urls.set(assetId, (u = URL.createObjectURL(b)));
      return u;
    },
    async rateResult(_id, rating) {
      patchProject((p) => ({ ...p, rating }));
      actions.toast(rating === 1 ? 'Thanks! Claude will do more like this.' : rating === -1 ? 'Thanks, noted.' : 'Rating cleared.', 'success');
    },
    async exportProjectFile() {
      actions.toast('Project file saved (harness).', 'success');
    },
    async startRun(input) {
      const id = `run-${Date.now().toString(36)}`;
      const r: RunState = {
        id,
        projectId: currentProject.peek()!.id,
        request: { projectId: currentProject.peek()!.id, prompt: input.prompt, kind: 'video', style: 'cyberpunk', aspect: '9:16', prefs: { model: 'auto', effort: 'auto', agents: 'auto', allowPremium: false, refusalFallback: true } },
        status: 'routing',
        agents: [],
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        learnedShortcuts: [],
        pendingMedia: 0,
        log: [],
        startedAt: Date.now(),
      };
      runs.value = { ...runs.peek(), [id]: r };
      patchProject((p) => ({ ...p, messages: [...p.messages, { id: `m-${id}`, role: 'user', text: input.prompt, createdAt: Date.now(), runId: id, attachments: input.attachments }] }));
      return id;
    },
    cancelRun(runId) {
      const r = runs.peek()[runId];
      if (r) runs.value = { ...runs.peek(), [runId]: { ...r, status: 'cancelled', endedAt: Date.now(), agents: r.agents.map((a) => (a.status === 'running' ? { ...a, status: 'cancelled' } : a)) } };
    },
    runsFor(projectId) {
      return Object.values(runs.value).filter((r) => r.projectId === projectId);
    },
    async exportVideo(projectId, o) {
      const job: ExportJob = { id: `job-${Date.now().toString(36)}`, projectId, kind: 'video', label: `Neon Rain City · ${o.height}p`, status: 'running', progress: 0, stage: 'Preparing…', startedAt: Date.now() };
      exportJobs.value = [...exportJobs.peek(), job];
      for (let i = 1; i <= 20; i++) {
        await new Promise((r) => setTimeout(r, 200));
        const cur = exportJobs.peek().find((j) => j.id === job.id);
        if (!cur || cur.status !== 'running') return;
        exportJobs.value = exportJobs.peek().map((j) => (j.id === job.id ? { ...j, progress: i / 20, stage: i < 18 ? 'Rendering frames…' : 'Encoding…' } : j));
      }
      const blob = await makeTestVideo();
      exportJobs.value = exportJobs.peek().map((j) =>
        j.id === job.id ? { ...j, status: 'done', progress: 1, stage: 'Done', result: { blob, mime: 'video/webm', duration: 12, width: 1080, height: 1920, url: URL.createObjectURL(blob), filename: 'neon-rain-city.webm' } } : j,
      );
    },
    cancelExport(jobId) {
      exportJobs.value = exportJobs.peek().map((j) => (j.id === jobId ? { ...j, status: 'cancelled', stage: 'Cancelled' } : j));
    },
    async exportHtml() {
      actions.toast('neon-rain-city.html is ready (harness).', 'success');
    },
    async saveFile(blob, filename) {
      actions.toast(`Saved ${filename} (${Math.round(blob.size / 1024)} KB).`, 'success');
    },
    async generateMedia(_projectId, cap, req) {
      const a: AssetMeta = {
        id: `a-gen-${Date.now().toString(36)}`,
        name: req.name,
        kind: cap === 'image' ? 'image' : cap === 'video' ? 'video' : 'audio',
        mime: cap === 'image' ? 'image/png' : cap === 'video' ? 'video/mp4' : 'audio/mpeg',
        size: 0,
        source: 'generated',
        provider: cap === 'image' ? 'openai:gpt-image-1' : 'elevenlabs:sound-generation',
        prompt: req.prompt || req.text,
        status: 'pending',
        createdAt: Date.now(),
      };
      patchProject((p) => ({ ...p, assets: [...p.assets, a] }));
      await new Promise((r) => setTimeout(r, 3500));
      if (a.kind === 'image') blobs.set(a.id, await canvasBlob(drawSkyline(360, 640, 320), 'image/png'));
      else blobs.set(a.id, wavBlob(2, 'tone'));
      patchProject((p) => ({ ...p, assets: p.assets.map((x) => (x.id === a.id ? { ...x, status: 'ready', size: blobs.get(a.id)!.size, duration: a.kind === 'audio' ? 2 : undefined } : x)) }));
      actions.toast(`${req.name} is ready.`, 'success');
      return a;
    },
  };
  Object.assign(actions, fakes);
}

// ───────────────────────────── streaming simulation ─────────────────────────────

/** Streams words into the running agent and code into its write_file call, like the orchestrator would (~10 updates/s). */
export function simulateStreaming(runId: ID, intervalMs = 100): () => void {
  let w = 0;
  let c = 0;
  const codeEsc = JSON.stringify(STREAM_CODE).slice(1, -1);
  const timer = setInterval(() => {
    const r = runs.peek()[runId];
    if (!r || r.status === 'done' || r.status === 'cancelled') return;
    const agents = r.agents.map((a) => {
      if (a.id !== 'b-v') return a;
      const text = w < STREAM_WORDS.length ? a.text + STREAM_WORDS[w++] : a.text;
      const toolCalls = a.toolCalls.map((t) => {
        if (t.id !== 'c3' || c >= codeEsc.length) return t;
        const step = 18;
        let next = codeEsc.slice(c, c + step);
        // never split an escape sequence
        if (next.endsWith('\\')) next = codeEsc.slice(c, c + step + 1);
        c += next.length;
        return { ...t, inputPreview: t.inputPreview + next };
      });
      return { ...a, text, toolCalls, usage: { ...a.usage, output: a.usage.output + 12 } };
    });
    runs.value = { ...runs.peek(), [runId]: { ...r, agents, usage: { ...r.usage, output: r.usage.output + 12 } } };
  }, intervalMs);
  return () => clearInterval(timer);
}
