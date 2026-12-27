// generate-beat.ts — original 120 BPM bed + frame-synced textures for the CI Perf Lint film.
//
// Synthesized from scratch in TypeScript (no samples, no audio libraries, no plugins,
// no network). 120 BPM: one bar = 2.000 s; cuts at 6 / 10 / 18 / 24 s and the tail at 28 s
// remain on bar heads. Output: 48 kHz stereo 16-bit PCM WAV, 30.000 s.
//
// Visual timing read from video/ci_perf_lint.blood (30 fps, frame = index / 30):
//   Chapter exits: scene_xform window [cut - 130 ms, cut - 10 ms] at 6 / 10 / 18 / 24 s
//     -> frames 176.1–179.7, 296.1–299.7, 536.1–539.7, 716.1–719.7.
//     A short paper swish/intake sits in each 130 ms window; the light groove stays even (no ducking).
//   Ch 2 (6–10 s): command card enters at l=0.18 s; typing ramps l=0.38–1.40 s over 17 chars
//     -> character k appears at global t = 6.38 + 0.06 k, quantised to its first 30 fps frame
//        (frames 194, 195, 197, 199, 201, 203, 204, 206, 208, 210, 212, 213, 215, 217, 219, 221, 222).
//   Ch 3 (10–18 s): slab settles end at l=t0+0.38 s:
//     left COPY . .   t0=0.50 -> frame 327 (10.900 s)
//     left RUN npm ci t0=0.78 -> frame 335 (11.167 s)
//     right COPY package*.json ./ t0=2.12 -> frame 375 (12.500 s)
//     right RUN npm ci t0=2.38 -> frame 383 (12.767 s)
//     right COPY . .  t0=2.64 -> frame 391 (13.033 s)
//   Ch 4 (18–24 s): code card enters l=0.22 s (frame 547); paper turn frames 550–557
//     (18.333–18.567 s) around the before-code reveal at frame 554 (18.467 s);
//     after-code switch at l=2.00 s = frame 600 (20.000 s) -> soft diff click.
//   Ch 5 (24–30 s): logo shapes converge l=0.02–0.62 s -> frames 721–739;
//     overlap completes at frame 739 (24.633 s) -> a small soft landing tap.
//   Tail (28.000–30.000 s): light groove ends; natural master fade only.
//
// Kept: one even light pattern throughout (soft kick/hats/bass, soft bass notes, original progression),
// the paper swishes, opening paper breath, typing ticks, dry wood taps, paper turn, diff click,
// and the tiny continuous room tone. No per-bar dynamics, no cut boost, no pre-cut pull-back,
// no sustained low resolution/tail pad. Removed: risers, snare rolls, crashes, impact, snare,
// loudness swells and reading-mode gain switching.
//
// Run:  bun run video/audio/generate-beat.ts video/audio/ci-perf-lint-beat.wav

import { writeFileSync } from "node:fs";

const SR = 48000;
const FPS = 30;
const DURATION_S = 30;
const N = SR * DURATION_S;
const BPM = 120;
const BEAT = 60 / BPM; // 0.5 s
const BAR = BEAT * 4; // 2.0 s
const STEP = BEAT / 4; // 0.125 s (16th note)
const TAU = Math.PI * 2;

const frameT = (f: number): number => f / FPS;
const frameOf = (sec: number): number => Math.ceil(sec * FPS - 1e-9);
const onFrame = (sec: number): number => frameT(frameOf(sec));

const mulberry32 = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const midiHz = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);

// Stereo master buses.
const L = new Float32Array(N);
const R = new Float32Array(N);
const BL = new Float32Array(N);
const BR = new Float32Array(N);

const MASTER_GAIN = Number(process.env.MASTER_GAIN ?? "0.84");
const LIMIT = Number(process.env.MASTER_CEIL ?? "0.74");

// ── tiny DSP helpers ───────────────────────────────────────────────────────────────────────────

type FilterKind = "lp" | "hp" | "bp";

function biquad(buf: Float32Array, kind: FilterKind, f: number, q: number): Float32Array {
  const w0 = (TAU * Math.min(f, SR * 0.45)) / SR;
  const cw = Math.cos(w0);
  const sw = Math.sin(w0);
  const alpha = sw / (2 * q);
  let b0 = 1, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;
  if (kind === "lp") {
    b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = (1 - cw) / 2;
    a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
  } else if (kind === "hp") {
    b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = (1 + cw) / 2;
    a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
  } else {
    b0 = alpha; b1 = 0; b2 = -alpha;
    a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
  }
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i];
    const y = (b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    buf[i] = y;
  }
  return buf;
}

function noise(n: number, seed: number): Float32Array {
  const rng = mulberry32(seed);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = rng() * 2 - 1;
  return out;
}

function fadeEdges(buf: Float32Array, inS = 0.001, outS = 0.01): Float32Array {
  const ni = Math.min(buf.length, Math.floor(inS * SR));
  const no = Math.min(buf.length, Math.floor(outS * SR));
  for (let i = 0; i < ni; i++) buf[i] *= i / ni;
  for (let i = 0; i < no; i++) buf[buf.length - 1 - i] *= i / no;
  return buf;
}

function panGains(pan: number): [number, number] {
  const p = Math.max(-1, Math.min(1, pan));
  return [Math.cos(((p + 1) * Math.PI) / 4) * Math.SQRT2, Math.sin(((p + 1) * Math.PI) / 4) * Math.SQRT2];
}

function mix(src: Float32Array, tSec: number, gain: number, pan = 0): void {
  const start = Math.round(tSec * SR);
  const [gl, gr] = panGains(pan);
  const n = Math.min(src.length, N - start);
  if (start < 0 || n <= 0) return;
  for (let i = 0; i < n; i++) {
    const s = src[i] * gain;
    L[start + i] += s * gl;
    R[start + i] += s * gr;
  }
}

// ── drum + bass instruments ────────────────────────────────────────────────────────────────────

const kicks: number[] = [];

function kick(tSec: number, gain: number): void {
  const len = Math.floor(0.42 * SR);
  const b = new Float32Array(len);
  let phase = 0;
  const rng = mulberry32(Math.round(tSec * 1000) + 503);
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const f = 46 + 130 * Math.exp(-t / 0.035);
    phase += (TAU * f) / SR;
    const env = Math.exp(-t / 0.17) * (1 - Math.exp(-t / 0.0015));
    const click = Math.exp(-t / 0.004) * 0.5 * (rng() * 2 - 1);
    const body = Math.sin(phase) + 0.28 * Math.sin(phase * 2);
    b[i] = Math.tanh(1.35 * body * env) + click;
  }
  fadeEdges(b, 0.0008, 0.02);
  mix(b, tSec, 0.82 * gain, 0);
  kicks.push(tSec);
}

function hat(tSec: number, gain: number, open: boolean, pan: number, seed: number): void {
  const decay = open ? 0.125 : 0.024;
  const len = Math.floor((open ? 0.36 : 0.10) * SR);
  const nz = noise(len, seed);
  biquad(nz, "hp", 7600, 0.85);
  biquad(nz, "hp", 7600, 0.85);
  const b = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const env = Math.exp(-t / decay) * (1 - Math.exp(-t / 0.0006));
    b[i] = nz[i] * env;
  }
  fadeEdges(b, 0.0005, 0.015);
  mix(b, tSec, 0.24 * gain, pan);
}

function bassNote(tSec: number, midi: number, durS: number, gain: number, glide = 0): void {
  const len = Math.floor((durS + 0.09) * SR);
  const b = new Float32Array(len);
  const f0 = midiHz(midi);
  const drive = 1.9;
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const g = glide > 0 ? Math.exp(-t / glide) : 0;
    const f = f0 * Math.pow(2, (2.0 * g) / 12);
    phase += (TAU * f) / SR;
    const attack = 1 - Math.exp(-t / 0.006);
    const release = t > durS ? Math.exp(-(t - durS) / 0.03) : 1;
    const env = attack * Math.exp(-t / (durS * 1.6 + 0.15)) * release;
    const raw = Math.sin(phase) + 0.22 * Math.sin(phase * 2) + 0.08 * Math.sin(phase * 3);
    b[i] = Math.tanh(raw * drive) * env;
  }
  fadeEdges(b, 0.001, 0.02);
  const start = Math.round(tSec * SR);
  const n = Math.min(len, N - start);
  for (let i = 0; i < n; i++) {
    BL[start + i] += b[i] * 0.5 * gain;
    BR[start + i] += b[i] * 0.5 * gain;
  }
}

// ── quiet tactile textures (all synthesised) ───────────────────────────────────────────────────

// Short paper swish / intake across a cut fade window: gentle noise sweep, low gain.
function paperSwish(endSec: number, durS: number, gain: number, seed: number, pan0: number, pan1: number): void {
  const len = Math.floor(durS * SR);
  const nz = noise(len, seed);
  const b = new Float32Array(len);
  // State-variable band-pass sweeping downward (an intake / paper slide).
  let low = 0, band = 0;
  for (let i = 0; i < len; i++) {
    const u = i / len;
    const fc = 2300 - 1250 * u;
    const f = 2 * Math.sin((Math.PI * fc) / SR);
    const q = 0.8;
    low += f * band;
    const high = nz[i] - low - q * band;
    band += f * high;
    const env = Math.pow(Math.sin(Math.PI * u), 1.45) * (0.55 + 0.45 * u);
    b[i] = band * env;
  }
  fadeEdges(b, 0.004, 0.004);
  const startSec = endSec - durS + 0.008;
  const start = Math.round(startSec * SR);
  const n = Math.min(len, N - start);
  for (let i = 0; i < n; i++) {
    const u = i / len;
    const [gl, gr] = panGains(pan0 + (pan1 - pan0) * u);
    L[start + i] += b[i] * gain * gl;
    R[start + i] += b[i] * gain * gr;
  }
}

// Soft typing tick for one command character.
function typeTick(tSec: number, gain: number, pan: number, pitch: number, seed: number): void {
  const len = Math.floor(0.045 * SR);
  const b = new Float32Array(len);
  const nz = noise(len, seed);
  biquad(nz, "bp", 1900 + pitch, 1.2);
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const click = nz[i] * Math.exp(-t / 0.004) * 0.8;
    const body = Math.sin(TAU * (1150 + pitch) * t) * Math.exp(-t / 0.010) * 0.5;
    b[i] = click + body;
  }
  fadeEdges(b, 0.0005, 0.008);
  mix(b, tSec, gain, pan);
}

// Dry small wood tap for a slab landing.
function woodTap(tSec: number, gain: number, pan: number, fBody: number, seed: number): void {
  const len = Math.floor(0.16 * SR);
  const b = new Float32Array(len);
  const nz = noise(len, seed);
  biquad(nz, "bp", 2100, 1.1);
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const body = Math.sin(TAU * fBody * t) * Math.exp(-t / 0.042) * 0.8
      + Math.sin(TAU * fBody * 2.37 * t) * Math.exp(-t / 0.020) * 0.22;
    const tick = nz[i] * Math.exp(-t / 0.006) * 0.55;
    b[i] = (body + tick) * (1 - Math.exp(-t / 0.001));
  }
  fadeEdges(b, 0.0008, 0.02);
  mix(b, tSec, gain, pan);
}

// Short paper page-turn cue for the code card.
function paperTurn(tSec: number, durS: number, gain: number, seed: number): void {
  const len = Math.floor(durS * SR);
  const nz = noise(len, seed);
  const b = new Float32Array(len);
  let low = 0, band = 0;
  for (let i = 0; i < len; i++) {
    const u = i / len;
    const fc = 900 + 1500 * Math.sin(Math.PI * u);
    const f = 2 * Math.sin((Math.PI * fc) / SR);
    const q = 0.9;
    low += f * band;
    const high = nz[i] - low - q * band;
    band += f * high;
    const flutter = 1 + 0.22 * Math.sin(TAU * 23 * (i / SR));
    const env = Math.pow(Math.sin(Math.PI * u), 1.2) * flutter;
    b[i] = band * env;
  }
  fadeEdges(b, 0.01, 0.02);
  const start = Math.round(tSec * SR);
  const n = Math.min(len, N - start);
  for (let i = 0; i < n; i++) {
    const u = i / len;
    const [gl, gr] = panGains(-0.18 + 0.36 * u);
    L[start + i] += b[i] * gain * gl;
    R[start + i] += b[i] * gain * gr;
  }
}

// Soft diff click for the after-code switch.
function diffClick(tSec: number, gain: number): void {
  const len = Math.floor(0.06 * SR);
  const b = new Float32Array(len);
  const nz = noise(len, 8821);
  biquad(nz, "hp", 2600, 0.8);
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const click = nz[i] * Math.exp(-t / 0.0035) * 0.7;
    const tick = Math.sin(TAU * 1650 * t) * Math.exp(-t / 0.008) * 0.45;
    b[i] = (click + tick) * (1 - Math.exp(-t / 0.0005));
  }
  fadeEdges(b, 0.0004, 0.01);
  mix(b, tSec, gain, 0.12);
}

// Small soft landing tap for the logo overlap (short, low gain; no sustained pad).
function softLanding(tSec: number, gain: number): void {
  const len = Math.floor(0.16 * SR);
  const b = new Float32Array(len);
  const nz = noise(len, 6421);
  biquad(nz, "lp", 1200, 0.7);
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const body = Math.sin(TAU * 165 * t) * Math.exp(-t / 0.045) * 0.75
      + Math.sin(TAU * 330 * t) * Math.exp(-t / 0.028) * 0.22;
    const air = nz[i] * Math.exp(-t / 0.018) * 0.25;
    b[i] = (body + air) * (1 - Math.exp(-t / 0.003));
  }
  fadeEdges(b, 0.001, 0.03);
  mix(b, tSec, gain, 0);
}

// Very quiet continuous HF room tone (keeps quiet reading frames from dropping to digital silence).
function airBed(gain: number, seed: number): void {
  const nzL = noise(N, seed);
  const nzR = noise(N, seed + 19);
  biquad(nzL, "hp", 4200, 0.7);
  biquad(nzL, "lp", 10000, 0.7);
  biquad(nzR, "hp", 4200, 0.7);
  biquad(nzR, "lp", 10000, 0.7);
  for (let i = 0; i < N; i++) {
    L[i] += nzL[i] * gain;
    R[i] += nzR[i] * gain;
  }
}

// ── arrangement (14 bars, 2 s each; 0–28 s): one even light pattern ─────────────────────────────

const ROOT: Record<string, number> = { E: 40, G: 43, A: 45, B: 47, D: 38, C: 36 };
const PROG = ["E", "E", "G", "E", "E", "A", "B", "E", "E", "G", "A", "D", "E", "E"];

for (let bar = 0; bar < 14; bar++) {
  const t0 = bar * BAR;
  const seedBase = 1000 + bar * 97;
  const root = ROOT[PROG[bar]];
  // Even light accompaniment: soft half-time kick, quarter hats + soft open hat, soft bass root/fifth.
  kick(t0, 0.52);
  kick(t0 + 8 * STEP, 0.30);
  for (let st = 0; st < 16; st += 4) {
    hat(t0 + st * STEP, st === 0 ? 0.26 : 0.20, false, st % 8 === 0 ? -0.16 : 0.16, seedBase + 20 + st);
  }
  hat(t0 + 14 * STEP, 0.34, true, 0.2, seedBase + 34);
  bassNote(t0, root, 0.55, 0.46, 0);
  bassNote(t0 + 8 * STEP, root + 7, 0.24, 0.30, 0.018);
}

// ── fold bass with kick sidechain ───────────────────────────────────────────────────────────────

{
  const duck = new Float32Array(N).fill(1);
  for (const tk of kicks) {
    const start = Math.round(tk * SR);
    const len = Math.floor(0.55 * SR);
    for (let i = 0; i < len; i++) {
      const j = start + i;
      if (j >= N) break;
      const t = i / SR;
      const shape = Math.min(1, t / 0.003) * Math.exp(-t / 0.11);
      const g = 1 - 0.42 * shape;
      if (g < duck[j]) duck[j] = g;
    }
  }
  for (let i = 0; i < N; i++) {
    L[i] += BL[i] * duck[i];
    R[i] += BR[i] * duck[i];
  }
}

// ── frame-synced textures ───────────────────────────────────────────────────────────────────────

const CUTS = [6, 10, 18, 24];
const FADE_S = 0.13;

// 1) Each cut: short paper swish/intake across [cut - 130 ms, cut].
for (const [cut, seed, pan0, pan1, gain] of [
  [6, 6101, -0.14, 0.10, 0.11],
  [10, 6102, 0.12, -0.10, 0.11],
  [18, 6103, -0.10, 0.14, 0.12],
  [24, 6104, 0.08, -0.06, 0.12],
] as const) {
  paperSwish(cut, FADE_S, gain, seed, pan0, pan1);
}

// 0 s opening texture: soft paper breath.
paperSwish(0.24, 0.20, 0.07, 6100, -0.06, 0.08);

// 2) 6 s chapter: typing clicks for the 17 command characters (scene l=0.38–1.40 s).
for (let k = 1; k <= 17; k++) {
  const t = onFrame(6.38 + 0.06 * k);
  const pan = -0.22 + 0.44 * ((k - 1) / 16);
  const pitch = ((k * 37) % 7) * 55;
  typeTick(t, k === 17 ? 0.13 : 0.105, pan, pitch, 6200 + k);
}

// 3) 10 s chapter: dry wood taps when each slab settles (scene l=t0+0.38 s).
const LAYER_TAPS: Array<[number, number, number, number]> = [
  [onFrame(10.50 + 0.38), 0.26, -0.18, 410], // left 1 COPY . .
  [onFrame(10.78 + 0.38), 0.28, -0.20, 470], // left 2 RUN npm ci
  [onFrame(12.12 + 0.38), 0.27, 0.18, 560],  // right 1 COPY package*.json ./
  [onFrame(12.38 + 0.38), 0.29, 0.20, 610],  // right 2 RUN npm ci
  [onFrame(12.64 + 0.38), 0.26, 0.18, 680],  // right 3 COPY . .
];
for (let i = 0; i < LAYER_TAPS.length; i++) {
  const [t, gain, pan, fBody] = LAYER_TAPS[i];
  woodTap(t, gain, pan, fBody, 6300 + i * 13);
}

// 4) 18 s chapter: short paper turn as the code card enters (around frame 554 = 18.467 s),
//    then a soft diff click when the after-code appears at l=2.00 s = frame 600 (20.000 s).
paperTurn(frameT(550), 0.22, 0.105, 6401);
diffClick(frameT(600), 0.19);

// 5) 24 s chapter: logo shapes finish overlapping at frame 739 (24.633 s) -> small soft landing.
softLanding(frameT(739), 0.12);

// ── mix and master ──────────────────────────────────────────────────────────────────────────────

airBed(0.008, 6601);

// High-pass at 28 Hz.
biquad(L, "hp", 28, 0.707);
biquad(R, "hp", 28, 0.707);

// Master gain, then a clean look-ahead peak limiter (no waveshaping).
for (let i = 0; i < N; i++) {
  L[i] *= MASTER_GAIN;
  R[i] *= MASTER_GAIN;
}
{
  const look = Math.floor(0.004 * SR);
  const releaseCoef = Math.exp(-1 / (0.12 * SR));
  const need = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const p = Math.max(Math.abs(L[i]), Math.abs(R[i]));
    need[i] = p > LIMIT ? LIMIT / p : 1;
  }
  const gain = new Float32Array(N);
  const dq: number[] = [];
  let head = 0;
  for (let i = 0; i < N; i++) {
    while (dq.length > head && need[dq[dq.length - 1]] >= need[i]) dq.pop();
    dq.push(i);
    const j = i - look;
    while (dq.length > head && dq[head] < j) head++;
    gain[i] = need[dq[head]];
  }
  let cur = 1;
  for (let i = 0; i < N; i++) {
    const target = gain[i];
    if (target < cur) cur = target;
    else cur = target + (cur - target) * releaseCoef;
    L[i] *= cur;
    R[i] *= cur;
  }
}

// Edge fades: 20 ms silence lead, 25 ms fade-in; 250 ms fade-out at the tail.
{
  const lead = Math.floor(0.02 * SR);
  const fin = Math.floor(0.025 * SR);
  const fout = Math.floor(0.25 * SR);
  for (let i = 0; i < lead; i++) { L[i] = 0; R[i] = 0; }
  for (let i = 0; i < fin; i++) { const g = i / fin; L[lead + i] *= g; R[lead + i] *= g; }
  for (let i = 0; i < fout; i++) {
    const g = i / fout;
    L[N - 1 - i] *= g;
    R[N - 1 - i] *= g;
  }
  L[N - 1] = 0; R[N - 1] = 0;
}

// ── write 16-bit stereo WAV ────────────────────────────────────────────────────────────────────

let peak = 0;
for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
const data = Buffer.alloc(N * 4);
for (let i = 0; i < N; i++) {
  const l = Math.max(-1, Math.min(1, L[i]));
  const r = Math.max(-1, Math.min(1, R[i]));
  data.writeInt16LE(Math.round(l * 32767), i * 4);
  data.writeInt16LE(Math.round(r * 32767), i * 4 + 2);
}
const header = Buffer.alloc(44);
header.write("RIFF", 0);
header.writeUInt32LE(36 + data.length, 4);
header.write("WAVE", 8);
header.write("fmt ", 12);
header.writeUInt32LE(16, 16);
header.writeUInt16LE(1, 20);
header.writeUInt16LE(2, 22);
header.writeUInt32LE(SR, 24);
header.writeUInt32LE(SR * 4, 28);
header.writeUInt16LE(4, 32);
header.writeUInt16LE(16, 34);
header.write("data", 36);
header.writeUInt32LE(data.length, 40);

const outPath = process.argv[2] ?? "video/audio/ci-perf-lint-beat.wav";
writeFileSync(outPath, Buffer.concat([header, data]));
console.error(`wrote ${outPath}: ${DURATION_S}s ${SR}Hz stereo, peak=${peak.toFixed(3)} (${(20 * Math.log10(Math.max(peak, 1e-9))).toFixed(2)} dBFS), kicks=${kicks.length}`);
