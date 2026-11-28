// Tiny synthesized sound effects (no audio files needed).

import { loadProfile } from './profile.ts';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let echo: GainNode | null = null; // outdoor echo send (a short reverb)
const lastPlayed = new Map<string, number>();

function ac(): AudioContext | null {
  if (!loadProfile().sound) return null;
  if (!ctx) {
    try {
      ctx = new AudioContext();
      master = ctx.createGain();
      master.gain.value = 0.35;
      master.connect(ctx.destination);
      // outdoor echo: a decaying noise impulse response
      const len = Math.floor(ctx.sampleRate * 1.4);
      const ir = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = ir.getChannelData(ch);
        for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
      }
      const conv = ctx.createConvolver();
      conv.buffer = ir;
      echo = ctx.createGain();
      echo.gain.value = 0.32;
      echo.connect(conv).connect(master);
    } catch {
      return null;
    }
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

export function unlockAudio(): void {
  ac();
}

function tone(freq: number, dur: number, type: OscillatorType, vol: number, slide = 0, delay = 0): void {
  const c = ac();
  if (!c || !master) return;
  const t = c.currentTime + delay;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.02);
}

/**
 * A burst of filtered noise. `sharp` makes the start punchier (a higher power
 * decay); `wet` sends some of it to the outdoor echo.
 */
function noise(dur: number, vol: number, freq: number, delay = 0, type: BiquadFilterType = 'bandpass', sharp = 1, wet = 0): void {
  const c = ac();
  if (!c || !master) return;
  const t = c.currentTime + delay;
  const len = Math.floor(c.sampleRate * dur);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, sharp);
  const src = c.createBufferSource();
  src.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  const g = c.createGain();
  g.gain.value = vol;
  src.connect(f).connect(g).connect(master);
  if (wet > 0 && echo) {
    const sg = c.createGain();
    sg.gain.value = wet;
    g.connect(sg).connect(echo);
  }
  src.start(t);
}

/** One gunshot: a sharp crack, a low thump and some echo. */
function shot(v: number, delay = 0, heavy = 1): void {
  noise(0.05, 0.6 * v, 2600, delay, 'highpass', 4, 0.5);
  noise(0.12 * heavy, 0.5 * v, 160, delay, 'lowpass', 3, 0.3);
}

/** An explosion: a deep thump, a rolling rumble and debris crackle. */
function explosion(v: number, size = 1): void {
  tone(70, 0.5 * size, 'sine', 0.5 * v, -40);
  noise(1.1 * size, 0.9 * v, 140, 0, 'lowpass', 1.6, 0.6);
  noise(0.25, 0.35 * v, 900, 0.02, 'bandpass', 3, 0.3);
  for (let i = 0; i < 4; i++) noise(0.04, 0.12 * v, 3000, 0.08 + Math.random() * 0.35, 'highpass', 3, 0.2);
}

export type Sfx =
  | 'click' | 'select' | 'command' | 'sword' | 'arrow' | 'laser' | 'boom' | 'build' | 'built'
  | 'train' | 'death' | 'levelup' | 'victory' | 'defeat' | 'error' | 'chat' | 'collapse';

const MIN_GAP: Partial<Record<Sfx, number>> = { sword: 70, arrow: 60, boom: 120, death: 90, build: 300 };

export function sfx(name: Sfx, volume = 1): void {
  const now = performance.now();
  const gap = MIN_GAP[name] ?? 30;
  if (now - (lastPlayed.get(name) ?? 0) < gap) return;
  lastPlayed.set(name, now);
  const v = Math.max(0, Math.min(1, volume));
  if (v < 0.05) return;
  switch (name) {
    case 'click': tone(660, 0.06, 'square', 0.15 * v); break;
    case 'select': tone(520, 0.07, 'triangle', 0.3 * v); tone(780, 0.07, 'triangle', 0.25 * v, 0, 0.05); break;
    case 'command': tone(440, 0.08, 'triangle', 0.3 * v, 200); break;
    case 'sword': shot(v * 0.8); shot(v * 0.7, 0.07); shot(v * 0.6, 0.14); break; // short automatic burst
    case 'arrow': shot(v); break; // single rifle shot
    case 'laser': tone(1800, 0.35, 'sawtooth', 0.18 * v, -1500); tone(900, 0.3, 'square', 0.1 * v, -700); break;
    case 'boom': explosion(v); break;
    case 'build': tone(220, 0.07, 'square', 0.12 * v); noise(0.05, 0.3 * v, 900); break;
    case 'built': [523, 659, 784].forEach((f, i) => tone(f, 0.14, 'triangle', 0.25 * v, 0, i * 0.08)); break;
    case 'train': tone(392, 0.1, 'triangle', 0.25 * v); tone(587, 0.12, 'triangle', 0.25 * v, 0, 0.08); break;
    case 'death': noise(0.18, 0.35 * v, 220, 0, 'lowpass', 2, 0.2); break; // a muffled thud
    case 'collapse': explosion(v, 1.8); noise(1.6, 0.5 * v, 300, 0.2, 'lowpass', 1.2, 0.5); break; // rubble falling
    case 'levelup': [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.2, 'triangle', 0.3 * v, 0, i * 0.1)); break;
    case 'victory': [523, 659, 784, 659, 784, 1047].forEach((f, i) => tone(f, 0.25, 'triangle', 0.35 * v, 0, i * 0.14)); break;
    case 'defeat': [392, 349, 311, 262].forEach((f, i) => tone(f, 0.35, 'triangle', 0.3 * v, 0, i * 0.2)); break;
    case 'error': tone(180, 0.15, 'square', 0.15 * v); break;
    case 'chat': tone(880, 0.08, 'sine', 0.25 * v); tone(1175, 0.1, 'sine', 0.2 * v, 0, 0.07); break;
  }
}
