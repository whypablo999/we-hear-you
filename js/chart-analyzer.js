/**
 * We Hear You (WHY) — Client-Side Fallback 4-Band Frequency Analyzer
 * Used when a user tests a local MP3/WAV from their phone or plays a newly pushed
 * song before GitHub Actions finishes writing its pre-baked JSON chart.
 */
function bandpass(samples, sr, lowHz, highHz) {
  const out = new Float32Array(samples.length);
  const f0 = Math.sqrt(lowHz * highHz);
  const bw = Math.max(40, highHz - lowHz);
  const w0 = (2 * Math.PI * f0) / sr;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const Q = f0 / bw;
  const alpha = sinW0 / (2 * Q);

  const b0 = alpha / (1 + alpha);
  const b2 = -alpha / (1 + alpha);
  const a1 = (-2 * cosW0) / (1 + alpha);
  const a2 = (1 - alpha) / (1 + alpha);

  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i];
    const y = b0 * x + z1;
    z1 = -a1 * y + z2;
    z2 = b2 * x - a2 * y;
    out[i] = y;
  }
  return out;
}

function downsampleMono(audioBuffer, targetSr = 22050) {
  const ch0 = audioBuffer.getChannelData(0);
  const ch1 = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : null;
  const ratio = audioBuffer.sampleRate / targetSr;
  const outLen = Math.floor(ch0.length / ratio);
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const idx = Math.min(ch0.length - 1, Math.floor(i * ratio));
    out[i] = ch1 ? (ch0[idx] + ch1[idx]) * 0.5 : ch0[idx];
  }
  return { samples: out, sr: targetSr };
}

function energyFlux(samples, hop) {
  const frames = Math.floor(samples.length / hop);
  const e = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    const s = f * hop;
    let sum = 0;
    for (let i = 0; i < hop; i++) {
      const v = samples[s + i];
      sum += v * v;
    }
    e[f] = Math.sqrt(sum / hop);
  }
  const flux = new Float32Array(frames);
  let max = 1e-6;
  for (let i = 1; i < frames; i++) {
    const d = e[i] - e[i - 1];
    const v = d > 0 ? d : 0;
    flux[i] = v;
    if (v > max) max = v;
  }
  for (let i = 0; i < frames; i++) flux[i] /= max;
  return flux;
}

function estimateBpm(flux, hopSec) {
  const minLag = Math.max(1, Math.round(60 / 180 / hopSec));
  const maxLag = Math.min(flux.length - 1, Math.round(60 / 80 / hopSec));
  const win = Math.min(flux.length, Math.round(40 / hopSec));
  let best = 120;
  let bestScore = -1;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let score = 0;
    for (let i = lag; i < win; i++) score += flux[i] * flux[i - lag];
    const bpm = 60 / (lag * hopSec);
    const pref = Math.exp(-Math.pow((bpm - 126) / 55, 2));
    const weighted = score * (0.85 + 0.15 * pref);
    if (weighted > bestScore) {
      bestScore = weighted;
      best = bpm;
    }
  }
  return Math.round(best);
}

function estimateOffset(flux, bpm, hopSec) {
  const beatSec = 60 / bpm;
  let bestOff = 0;
  let bestScore = -1;
  const maxSec = Math.min(flux.length * hopSec, 50);
  for (let s = 0; s < 36; s++) {
    const off = (s / 36) * beatSec;
    let score = 0;
    for (let t = off; t < maxSec; t += beatSec) {
      const idx = Math.round(t / hopSec);
      if (idx >= 0 && idx < flux.length) score += flux[idx];
    }
    if (score > bestScore) {
      bestScore = score;
      bestOff = off;
    }
  }
  return bestOff;
}

function detectPeaks(flux, hopSec, mult, minGapSec) {
  const peaks = [];
  const win = Math.round(0.45 / hopSec);
  const gap = Math.round(minGapSec / hopSec);
  let mean = 0;
  for (let i = 0; i < flux.length; i++) mean += flux[i];
  mean /= Math.max(1, flux.length);
  const floor = mean * 0.9;
  let last = -gap;

  for (let i = 2; i < flux.length - 2; i++) {
    const v = flux[i];
    if (v < floor || v < flux[i - 1] || v < flux[i + 1]) continue;
    const a = Math.max(0, i - win);
    const b = Math.min(flux.length, i + win);
    let local = 0;
    for (let j = a; j < b; j++) local += flux[j];
    local /= Math.max(1, b - a);
    if (v > local * mult && i - last >= gap) {
      peaks.push({ t: i * hopSec, strength: v / Math.max(local, 1e-6) });
      last = i;
    }
  }
  return peaks;
}

export function analyzeAudioBuffer(audioBuffer, lockedBpm = null) {
  const { samples, sr } = downsampleMono(audioBuffer, 22050);
  const hop = 256;
  const hopSec = hop / sr;
  const duration = Number(audioBuffer.duration.toFixed(3));

  const bands = [
    [60, 180],     // Kick / Bass -> Lane 0
    [180, 600],    // Snare / Clap -> Lane 1
    [600, 2500],   // Lead / Melody -> Lane 2
    [2500, 8000],  // Hi-hat / High -> Lane 3
  ];

  const fluxes = bands.map(([lo, hi]) => energyFlux(bandpass(samples, sr, lo, hi), hop));
  const total = new Float32Array(fluxes[0].length);
  const w = [1.4, 1.2, 1.0, 0.75];
  for (let i = 0; i < total.length; i++) {
    total[i] = fluxes[0][i] * w[0] + fluxes[1][i] * w[1] + fluxes[2][i] * w[2] + fluxes[3][i] * w[3];
  }

  const bpm = lockedBpm || estimateBpm(total, hopSec);
  const beatSec = 60 / bpm;
  const eighthSec = beatSec / 2;
  const offset = estimateOffset(total, bpm, hopSec);

  const slotMap = new Map();
  fluxes.forEach((flux, lane) => {
    const mult = lane === 3 ? 1.8 : lane === 2 ? 1.55 : 1.45;
    const minGap = Math.max(0.18, beatSec * 0.42);
    for (const p of detectPeaks(flux, hopSec, mult, minGap)) {
      if (p.t < 0.8 || p.t > duration - 0.8) continue;
      const idx = Math.round((p.t - offset) / eighthSec);
      const qTime = Number((offset + idx * eighthSec).toFixed(4));
      if (qTime < 0.8 || qTime > duration - 0.8) continue;
      if (!slotMap.has(idx)) slotMap.set(idx, { time: qTime, items: [] });
      slotMap.get(idx).items.push({ lane, strength: p.strength });
    }
  });

  const sorted = [...slotMap.values()].sort((a, b) => a.time - b.time);
  const lastLane = [-99, -99, -99, -99];
  const cooldown = Math.max(0.19, beatSec * 0.44);
  const globalGap = Math.max(0.11, beatSec * 0.24);
  let lastGlobal = -99;
  const notes = [];

  for (const slot of sorted) {
    if (slot.time - lastGlobal < globalGap) continue;
    const perLane = new Map();
    for (const it of slot.items) {
      if (!perLane.has(it.lane) || it.strength > perLane.get(it.lane).strength) {
        perLane.set(it.lane, it);
      }
    }
    const valid = [...perLane.values()]
      .filter((it) => slot.time - lastLane[it.lane] >= cooldown)
      .sort((a, b) => b.strength - a.strength);
    if (!valid.length) continue;

    const chosen = [valid[0]];
    if (valid.length >= 2 && valid[1].strength > 2.35 && valid[0].strength > 2.45) {
      const opp = valid.slice(1).find((it) => Math.abs(it.lane - valid[0].lane) >= 2) || valid[1];
      chosen.push(opp);
    }

    for (const c of chosen) {
      notes.push({ t: Number(slot.time.toFixed(3)), lane: c.lane });
      lastLane[c.lane] = slot.time;
    }
    lastGlobal = slot.time;
  }

  notes.sort((a, b) => (a.t !== b.t ? a.t - b.t : a.lane - b.lane));
  return {
    bpm,
    offset: Number(offset.toFixed(3)),
    duration,
    keyCount: 4,
    analyzer: 'why-4band-client',
    notes,
  };
}
