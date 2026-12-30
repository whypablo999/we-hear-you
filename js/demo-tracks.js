/**
 * We Hear You (WHY) — Built-In Demo Tracks (OfflineAudioContext Synthesized)
 * Ensures the game is IMMEDIATELY playable on first open with crisp, musical,
 * BPM-locked 4-key Tap-Note charts matching every kick, snare, lead, and hi-hat!
 */

function midiToHz(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function scheduleKick(ctx, dest, t, gainAmt = 0.72) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(155, t);
  osc.frequency.exponentialRampToValueAtTime(42, t + 0.13);
  gain.gain.setValueAtTime(gainAmt, t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
  osc.connect(gain);
  gain.connect(dest);
  osc.start(t);
  osc.stop(t + 0.26);
}

function scheduleSnare(ctx, dest, noiseBuf, t, gainAmt = 0.42) {
  const noise = ctx.createBufferSource();
  noise.buffer = noiseBuf;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(1850, t);
  filter.Q.setValueAtTime(0.9, t);
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(gainAmt, t);
  ng.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
  noise.connect(filter);
  filter.connect(ng);
  ng.connect(dest);
  noise.start(t);
  noise.stop(t + 0.16);

  const body = ctx.createOscillator();
  const bg = ctx.createGain();
  body.type = 'triangle';
  body.frequency.setValueAtTime(220, t);
  body.frequency.exponentialRampToValueAtTime(95, t + 0.08);
  bg.gain.setValueAtTime(gainAmt * 0.55, t);
  bg.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
  body.connect(bg);
  bg.connect(dest);
  body.start(t);
  body.stop(t + 0.1);
}

function scheduleHat(ctx, dest, noiseBuf, t, gainAmt = 0.18, open = false) {
  const noise = ctx.createBufferSource();
  noise.buffer = noiseBuf;
  const filter = ctx.createBiquadFilter();
  filter.type = 'highpass';
  filter.frequency.setValueAtTime(6800, t);
  const g = ctx.createGain();
  g.gain.setValueAtTime(gainAmt, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + (open ? 0.14 : 0.045));
  noise.connect(filter);
  filter.connect(g);
  g.connect(dest);
  noise.start(t);
  noise.stop(t + (open ? 0.16 : 0.06));
}

function scheduleBass(ctx, dest, t, midi, dur, gainAmt = 0.25) {
  const osc = ctx.createOscillator();
  const filter = ctx.createBiquadFilter();
  const g = ctx.createGain();
  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(midiToHz(midi), t);
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(680, t);
  filter.frequency.exponentialRampToValueAtTime(160, t + dur);
  g.gain.setValueAtTime(gainAmt, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  osc.connect(filter);
  filter.connect(g);
  g.connect(dest);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

function scheduleLead(ctx, dest, t, midi, dur, wave = 'square', gainAmt = 0.18) {
  const osc = ctx.createOscillator();
  const filter = ctx.createBiquadFilter();
  const g = ctx.createGain();
  osc.type = wave;
  osc.frequency.setValueAtTime(midiToHz(midi), t);
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(3400, t);
  filter.frequency.exponentialRampToValueAtTime(1100, t + dur);
  g.gain.setValueAtTime(0.001, t);
  g.gain.linearRampToValueAtTime(gainAmt, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  osc.connect(filter);
  filter.connect(g);
  g.connect(dest);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

function createNoiseBuffer(ctx) {
  const sr = ctx.sampleRate;
  const buf = ctx.createBuffer(1, sr * 0.4, sr);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buf;
}

function makeMasterChain(ctx) {
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.knee.value = 18;
  comp.ratio.value = 4;
  comp.attack.value = 0.005;
  comp.release.value = 0.12;
  const master = ctx.createGain();
  master.gain.value = 0.85;
  comp.connect(master);
  master.connect(ctx.destination);
  return comp;
}

export const DEMO_TRACKS = [
  {
    id: 'demo-curtain-call',
    title: 'Curtain Call',
    artist: 'WHY Stage House (Demo)',
    bpm: 120,
    duration: 36,
    isDemo: true,
    palette: ['#ff3696', '#ffd22b', '#19c9ff'],
    noteCount: 0,
  },
  {
    id: 'demo-ink-brass',
    title: 'Ink & Brass',
    artist: 'WHY Street Crew (Demo)',
    bpm: 136,
    duration: 34,
    isDemo: true,
    palette: ['#9f3dff', '#19c9ff', '#ff3696'],
    noteCount: 0,
  }
];

async function renderCurtainCall() {
  const bpm = 120;
  const beat = 60 / bpm; // 0.5s
  const bars = 18; // 36s
  const totalSec = bars * 4 * beat;
  const sr = 44100;
  const ctx = new OfflineAudioContext(2, Math.ceil((totalSec + 0.8) * sr), sr);
  const master = makeMasterChain(ctx);
  const noise = createNoiseBuffer(ctx);
  const notes = [];

  const bassProg = [48, 48, 53, 53, 55, 55, 50, 52]; // C-F-G-Dm-E
  const melodyA = [72, 75, 79, 75, 74, 77, 79, 82];
  const melodyB = [79, 84, 82, 79, 77, 79, 75, 72];

  const pushNote = (t, lane) => {
    notes.push({ t: Number(t.toFixed(3)), lane });
  };

  for (let bar = 0; bar < bars; bar++) {
    const barStart = bar * 4 * beat;
    const isIntro = bar < 2;
    const isBuild = bar >= 6 && bar < 8;
    const isDrop = (bar >= 8 && bar < 16);
    const isOutro = bar >= 16;
    const root = bassProg[bar % bassProg.length];

    // 4/4 beats
    for (let b = 0; b < 4; b++) {
      const t = barStart + b * beat;

      // Kick (Lane 0 - Pink)
      scheduleKick(ctx, master, t, isDrop ? 0.8 : 0.65);
      if (isBuild && b >= 2) {
        scheduleKick(ctx, master, t + beat * 0.5, 0.58);
      }

      // Snare on 2 & 4 (Lane 1 - Yellow)
      if (!isIntro && (b === 1 || b === 3)) {
        scheduleSnare(ctx, master, noise, t, isDrop ? 0.48 : 0.36);
      }

      // Hi-hats (Lane 3 - Purple)
      if (!isIntro && !isOutro) {
        scheduleHat(ctx, master, noise, t + beat * 0.5, isDrop ? 0.22 : 0.14, isDrop && b === 3);
      }

      // Bass synth
      scheduleBass(ctx, master, t, root - 12, beat * 0.85, isDrop ? 0.28 : 0.18);

      // Lead melody
      if (bar >= 2 && !isOutro) {
        const mel = isDrop ? melodyB : melodyA;
        const idx = (bar * 4 + b) % mel.length;
        scheduleLead(ctx, master, t, mel[idx], beat * 0.45, isDrop ? 'sawtooth' : 'square', isDrop ? 0.19 : 0.13);
        if (isDrop && b % 2 === 0) {
          scheduleLead(ctx, master, t + beat * 0.5, mel[(idx + 1) % mel.length] + 0, beat * 0.32, 'triangle', 0.13);
        }
      }

      // Hand-crafted musical 4-key chart locked strictly to the audio above
      if (isIntro) {
        if (b === 0 || b === 2) pushNote(t, 0);
        if (b === 1 || b === 3) pushNote(t, 2);
      } else if (isOutro) {
        if (bar === 16) pushNote(t, b % 2 === 0 ? 0 : 1);
        else if (b === 0) { pushNote(t, 0); pushNote(t, 3); }
      } else if (isBuild) {
        pushNote(t, b % 2 === 0 ? 0 : 1);
        if (b >= 2) pushNote(t + beat * 0.5, b === 2 ? 2 : 3);
      } else if (isDrop) {
        if (b === 0) {
          pushNote(t, 0);
          pushNote(t, 2); // Clean 2-thumb chord on beat 1 of drop bar
        } else if (b === 1) {
          pushNote(t, 1);
        } else if (b === 2) {
          pushNote(t, 0);
        } else {
          pushNote(t, 1);
          pushNote(t, 3);
        }
        // Energetic eighth-note melody/hat response
        if (b === 0 || b === 2) pushNote(t + beat * 0.5, 3);
        if (b === 1) pushNote(t + beat * 0.5, 2);
      } else {
        // Verse groove (clean alternating flow)
        if (b === 0) pushNote(t, 0);
        if (b === 1) pushNote(t, 1);
        if (b === 2) pushNote(t, 2);
        if (b === 3) pushNote(t, 3);
        if (bar >= 4 && b === 2) pushNote(t + beat * 0.5, 1);
      }
    }
  }

  // Final flourish hit
  const endT = bars * 4 * beat;
  scheduleKick(ctx, master, endT, 0.8);
  scheduleLead(ctx, master, endT, 84, 0.65, 'sawtooth', 0.22);

  notes.sort((a, b) => (a.t !== b.t ? a.t - b.t : a.lane - b.lane));
  const buffer = await ctx.startRendering();
  return { buffer, chart: { id: 'demo-curtain-call', title: 'Curtain Call', bpm, duration: buffer.duration, keyCount: 4, notes } };
}

async function renderInkAndBrass() {
  const bpm = 136;
  const beat = 60 / bpm; // ~0.441s
  const bars = 19; // ~33.5s
  const totalSec = bars * 4 * beat;
  const sr = 44100;
  const ctx = new OfflineAudioContext(2, Math.ceil((totalSec + 0.8) * sr), sr);
  const master = makeMasterChain(ctx);
  const noise = createNoiseBuffer(ctx);
  const notes = [];

  const bassLine = [45, 45, 41, 41, 43, 43, 48, 47]; // Am-F-G-C/B
  const arpA = [69, 72, 76, 81, 79, 76, 72, 71];
  const arpB = [81, 79, 76, 84, 83, 79, 76, 74];

  const pushNote = (t, lane) => {
    notes.push({ t: Number(t.toFixed(3)), lane });
  };

  for (let bar = 0; bar < bars; bar++) {
    const barStart = bar * 4 * beat;
    const isIntro = bar < 2;
    const isVerse = bar >= 2 && bar < 7;
    const isBuild = bar >= 7 && bar < 9;
    const isDrop = bar >= 9 && bar < 17;
    const isOutro = bar >= 17;
    const root = bassLine[bar % bassLine.length];

    for (let b = 0; b < 4; b++) {
      const t = barStart + b * beat;
      scheduleKick(ctx, master, t, isDrop ? 0.85 : 0.68);
      if (!isIntro && (b === 1 || b === 3)) {
        scheduleSnare(ctx, master, noise, t, isDrop ? 0.5 : 0.38);
      }
      if (!isIntro) {
        scheduleHat(ctx, master, noise, t + beat * 0.5, isDrop ? 0.23 : 0.14, isDrop && b === 3);
      }
      scheduleBass(ctx, master, t, root - 12, beat * 0.42, isDrop ? 0.3 : 0.2);
      if (isDrop || isVerse) {
        scheduleBass(ctx, master, t + beat * 0.5, root, beat * 0.42, isDrop ? 0.23 : 0.14);
      }

      const seq = isDrop ? arpB : arpA;
      if (!isOutro) {
        scheduleLead(ctx, master, t, seq[(bar * 4 + b) % seq.length], beat * 0.4, isDrop ? 'sawtooth' : 'square', isDrop ? 0.2 : 0.13);
        if (isDrop || isBuild) {
          scheduleLead(ctx, master, t + beat * 0.5, seq[(bar * 4 + b + 2) % seq.length], beat * 0.35, 'triangle', 0.14);
        }
      }

      // Clean, super fun 4-key Tap-Note pattern (strict max 2-thumb chords)
      if (isIntro) {
        pushNote(t, [0, 2, 1, 3][b]);
      } else if (isVerse) {
        const laneSeq = bar % 2 === 0 ? [0, 1, 2, 3] : [3, 2, 1, 0];
        pushNote(t, laneSeq[b]);
        if (b === 1 || b === 3) pushNote(t + beat * 0.5, laneSeq[(b + 2) % 4]);
      } else if (isBuild) {
        pushNote(t, b % 2 === 0 ? 0 : 3);
        pushNote(t + beat * 0.5, b % 2 === 0 ? 1 : 2);
      } else if (isDrop) {
        if (b === 0) {
          pushNote(t, 0);
          pushNote(t, 3);
        } else if (b === 1) {
          pushNote(t, 2);
        } else if (b === 2) {
          pushNote(t, 1);
          pushNote(t, 3);
        } else {
          pushNote(t, 0);
        }
        // Crisp 8th staircase accent
        if (b === 1) pushNote(t + beat * 0.5, 1);
        if (b === 2) pushNote(t + beat * 0.5, 2);
        if (b === 3) pushNote(t + beat * 0.5, bar % 2 === 0 ? 3 : 2);
      } else if (isOutro) {
        if (bar === 17 && (b === 0 || b === 2)) pushNote(t, b === 0 ? 0 : 3);
        if (bar === 18 && b === 0) { pushNote(t, 1); pushNote(t, 2); }
      }
    }
  }

  const endT = bars * 4 * beat;
  scheduleKick(ctx, master, endT, 0.85);
  scheduleLead(ctx, master, endT, 81, 0.7, 'sawtooth', 0.24);

  notes.sort((a, b) => (a.t !== b.t ? a.t - b.t : a.lane - b.lane));
  const buffer = await ctx.startRendering();
  return { buffer, chart: { id: 'demo-ink-brass', title: 'Ink & Brass', bpm, duration: buffer.duration, keyCount: 4, notes } };
}

const demoCache = new Map();

export async function loadDemoTrack(id) {
  if (demoCache.has(id)) return demoCache.get(id);
  const res = id === 'demo-ink-brass' ? await renderInkAndBrass() : await renderCurtainCall();
  demoCache.set(id, res);
  return res;
}
