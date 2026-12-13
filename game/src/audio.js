// Sunbanner Vale — WebAudio synth: every sound is made here, no files.
// Browsers need a user gesture before audio, so the context is created
// lazily on the first interaction; shot/bot presets stay silent.

let ctx = null;
let master = null;
let muted = false;

export function setMuted(m) { muted = m; if (master) master.gain.value = m ? 0 : 0.5; }
export function isMuted() { return muted; }

function ensure() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return ctx; }
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.5;
    master.connect(ctx.destination);
  } catch { ctx = null; }
  return ctx;
}

function tone(freq, dur, { type = 'sine', vol = 0.25, slide = 0, delay = 0 } = {}) {
  if (!ensure()) return;
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(master);
  o.start(t); o.stop(t + dur + 0.02);
}

function noise(dur, { vol = 0.2, freq = 1200, delay = 0, q = 0.8 } = {}) {
  if (!ensure()) return;
  const t = ctx.currentTime + delay;
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource(); src.buffer = buf;
  const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
  const g = ctx.createGain(); g.gain.value = vol;
  src.connect(f).connect(g).connect(master);
  src.start(t);
}

export const sfx = {
  select() { tone(660, 0.07, { type: 'triangle', vol: 0.15 }); },
  move() { noise(0.09, { vol: 0.10, freq: 500 }); tone(220, 0.08, { type: 'triangle', vol: 0.06 }); },
  step() { noise(0.05, { vol: 0.06, freq: 380 }); },
  sword() { noise(0.14, { vol: 0.28, freq: 2600, q: 2 }); tone(180, 0.12, { type: 'square', vol: 0.08, slide: -90 }); },
  bow() { noise(0.16, { vol: 0.18, freq: 1800, q: 3 }); tone(900, 0.14, { type: 'sine', vol: 0.08, slide: -500 }); },
  fire() { noise(0.4, { vol: 0.3, freq: 700, q: 0.5 }); tone(140, 0.35, { type: 'sawtooth', vol: 0.10, slide: -70 }); },
  heal() { [523, 659, 784].forEach((f, i) => tone(f, 0.22, { type: 'sine', vol: 0.14, delay: i * 0.09 })); },
  hurt() { tone(160, 0.15, { type: 'square', vol: 0.12, slide: -60 }); },
  miss() { noise(0.12, { vol: 0.12, freq: 3000, q: 2 }); },
  crit() { tone(1180, 0.18, { type: 'square', vol: 0.14 }); noise(0.2, { vol: 0.3, freq: 3200, q: 2 }); },
  death() { tone(392, 0.5, { type: 'triangle', vol: 0.18, slide: -240 }); },
  levelup() { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.3, { type: 'triangle', vol: 0.16, delay: i * 0.11 })); },
  turn() { tone(440, 0.12, { type: 'triangle', vol: 0.12 }); tone(587, 0.16, { type: 'triangle', vol: 0.12, delay: 0.1 }); },
  enemyTurn() { tone(330, 0.14, { type: 'triangle', vol: 0.12 }); tone(262, 0.18, { type: 'triangle', vol: 0.12, delay: 0.1 }); },
  victory() { [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(f, 0.42, { type: 'triangle', vol: 0.2, delay: i * 0.16 })); },
  defeat() { [392, 370, 349, 311].forEach((f, i) => tone(f, 0.5, { type: 'triangle', vol: 0.18, delay: i * 0.22 })); },
  denied() { tone(196, 0.12, { type: 'square', vol: 0.08 }); },
};
