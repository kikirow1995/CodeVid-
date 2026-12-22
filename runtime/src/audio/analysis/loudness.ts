/**
 * Loudness of decoded audio in LUFS (ITU-R BS.1770: K-weighting, 400 ms blocks, gated), used to
 * bring spoken lines to one level: every speech service and voice delivers a different one.
 */

type Biquad = [b0: number, b1: number, b2: number, a1: number, a2: number];

/** The two K-weighting filters: a high shelf for the head, then a high-pass. */
function kWeighting(sampleRate: number): [Biquad, Biquad] {
  let k = Math.tan((Math.PI * 1681.974450955533) / sampleRate);
  let q = 0.7071752369554196;
  const vh = Math.pow(10, 3.999843853973347 / 20);
  const vb = Math.pow(vh, 0.4996667741545416);
  let a0 = 1 + k / q + k * k;
  const shelf: Biquad = [
    (vh + (vb * k) / q + k * k) / a0, (2 * (k * k - vh)) / a0, (vh - (vb * k) / q + k * k) / a0,
    (2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0,
  ];
  k = Math.tan((Math.PI * 38.13547087602444) / sampleRate);
  q = 0.5003270373238773;
  a0 = 1 + k / q + k * k;
  return [shelf, [1, -2, 1, (2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0]];
}

/** Longest stretch that is measured (s): enough for any line, and quick on a phone. */
const MEASURE = 60;
const BLOCK = 0.4;
const HOP = 0.1;

/** Integrated loudness of the audio as it is heard in stereo; −Infinity for silence. */
export function loudness(channels: readonly Float32Array[], sampleRate: number): number {
  const chans = channels.slice(0, 2);
  const length = Math.min(chans[0]?.length ?? 0, Math.round(MEASURE * sampleRate));
  if (!length) return -Infinity;
  const hop = Math.max(1, Math.round(HOP * sampleRate));
  const hops = Math.max(1, Math.floor(length / hop));
  const energy = new Float64Array(hops);
  const [[b0, b1, b2, a1, a2], [, , , c1, c2]] = kWeighting(sampleRate);
  for (const x of chans) {
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0, z1 = 0, z2 = 0;
    for (let i = 0; i < length; i++) {
      const y = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      const z = y - 2 * y1 + y2 - c1 * z1 - c2 * z2;
      x2 = x1; x1 = x[i]; y2 = y1; y1 = y; z2 = z1; z1 = z;
      energy[Math.min(hops - 1, Math.floor(i / hop))] += z * z;
    }
  }
  // A mono file plays from both speakers.
  const scale = (chans.length === 1 ? 2 : 1) / hop;
  const perBlock = Math.min(hops, Math.round(BLOCK / HOP));
  const blocks: number[] = [];
  for (let i = 0; i + perBlock <= hops; i++) {
    let sum = 0;
    for (let j = 0; j < perBlock; j++) sum += energy[i + j];
    blocks.push((sum * scale) / perBlock);
  }
  const mean = (list: number[]): number => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0);
  const lufs = (power: number): number => -0.691 + 10 * Math.log10(power);
  const heard = blocks.filter((p) => lufs(p) > -70);
  const gate = lufs(mean(heard)) - 10;
  return lufs(mean(heard.filter((p) => lufs(p) > gate)));
}

/** Level that spoken lines are brought to: about 10 dB above the music under them. */
export const VOICE_LUFS = -16;
/** Largest correction (dB): a file that is all but silent is not worth its noise. */
const MAX_TRIM = 15;

const trims = new WeakMap<AudioBuffer, number>();

/** Gain that brings a spoken line to VOICE_LUFS. */
export function voiceTrim(buffer: AudioBuffer): number {
  let trim = trims.get(buffer);
  if (trim === undefined) {
    const channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, c) => buffer.getChannelData(c));
    const db = VOICE_LUFS - loudness(channels, buffer.sampleRate);
    trim = Number.isFinite(db) ? Math.pow(10, Math.max(-MAX_TRIM, Math.min(MAX_TRIM, db)) / 20) : 1;
    trims.set(buffer, trim);
  }
  return trim;
}
