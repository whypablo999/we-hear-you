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
  const sixteenthSec = beatSec / 4;
  const offset = estimateOffset(total, bpm, hopSec);

  const rawE = new Float32Array(Math.floor(samples.length / hop));
  let meanRawE = 0;
  for (let f = 0; f < rawE.length; f++) {
    let sum = 0;
    const s = f * hop;
    for (let i = 0; i < hop; i++) sum += samples[s + i] * samples[s + i];
    rawE[f] = Math.sqrt(sum / hop);
    meanRawE += rawE[f];
  }
  meanRawE /= Math.max(1, rawE.length);

  const localEnergyRatio = (t) => {
    const center = Math.floor(t / hopSec);
    const span = Math.round(beatSec / hopSec);
    const a = Math.max(0, center - span);
    const b = Math.min(rawE.length, center + span);
    let s = 0;
    for (let i = a; i < b; i++) s += rawE[i];
    return (s / Math.max(1, b - a)) / Math.max(meanRawE, 1e-6);
  };

  const slotMap = new Map();
  fluxes.forEach((flux, lane) => {
    const mult = lane === 3 ? 1.85 : lane === 2 ? 1.55 : 1.48;
    const minGap = Math.max(0.085, beatSec * 0.22);
    for (const p of detectPeaks(flux, hopSec, mult, minGap)) {
      if (p.t < 0.75 || p.t > duration - 0.75) continue;
      const slotIdx = Math.round((p.t - offset) / sixteenthSec);
      const qTime = Number((offset + slotIdx * sixteenthSec).toFixed(4));
      if (qTime < 0.75 || qTime > duration - 0.75) continue;
      if (!slotMap.has(slotIdx)) slotMap.set(slotIdx, { slotIdx, time: qTime, bands: new Map() });
      const bMap = slotMap.get(slotIdx).bands;
      if (!bMap.has(lane) || p.strength > bMap.get(lane)) bMap.set(lane, p.strength);
    }
  });

  const rawSlots = [...slotMap.values()]
    .map((s) => {
      const sortedBands = [...s.bands.entries()]
        .map(([lane, strength]) => ({ lane, strength }))
        .sort((a, b) => b.strength - a.strength);
      const mod = ((s.slotIdx % 16) + 16) % 16;
      const isQuarter = mod % 4 === 0;
      const isEighth = mod % 2 === 0;
      const isDownBeat = mod === 0;
      const beatBonus = isDownBeat ? 1.32 : isQuarter ? 1.18 : isEighth ? 1.02 : 0.86;
      const eRatio = localEnergyRatio(s.time);
      const p1 = sortedBands[0]?.strength || 0;
      const p2 = sortedBands[1]?.strength || 0;
      return {
        slotIdx: s.slotIdx,
        time: s.time,
        isDownBeat,
        energyRatio: eRatio,
        bands: sortedBands,
        energy: (p1 + p2 * 0.45) * beatBonus * (0.75 + 0.35 * Math.min(2, eRatio)),
        chordScore: sortedBands.length >= 2 ? (p1 + p2) * beatBonus * Math.min(1.6, eRatio) : 0,
      };
    })
    .sort((a, b) => a.time - b.time);

  const dropRapidGap = Math.max(0.11, beatSec * 0.24);
  const normalGap = Math.max(0.155, beatSec * 0.44);
  const finalSlots = [];
  for (const s of rawSlots) {
    if (!finalSlots.length) {
      finalSlots.push(s);
      continue;
    }
    const prev = finalSlots[finalSlots.length - 1];
    const minGap = (s.energyRatio >= 1.02 || s.energy >= 2.6) ? dropRapidGap : normalGap;
    if (s.time - prev.time < minGap) {
      if (s.energy > prev.energy * 1.1) finalSlots[finalSlots.length - 1] = s;
    } else {
      finalSlots.push(s);
    }
  }

  const maxSlots = Math.round(duration * Math.min(5.2, Math.max(3.4, bpm / 29)));
  let selectedSlots = finalSlots;
  if (finalSlots.length > maxSlots) {
    const keepSet = new Set(
      [...finalSlots].sort((a, b) => b.energy - a.energy).slice(0, maxSlots).map((s) => s.slotIdx)
    );
    selectedSlots = finalSlots.filter((s) => keepSet.has(s.slotIdx));
  }

  const maxChords = Math.floor(selectedSlots.length * 0.10);
  const chordCandidates = selectedSlots
    .map((s, idx) => ({ idx, time: s.time, chordScore: s.chordScore }))
    .filter((c) => c.chordScore > 0)
    .sort((a, b) => b.chordScore - a.chordScore);

  const chordSlotIndices = new Set();
  const chordTimes = [];
  const minChordGap = Math.max(1.25, beatSec * 2.5);
  for (const cand of chordCandidates) {
    if (chordSlotIndices.size >= maxChords) break;
    if (chordSlotIndices.has(cand.idx - 1) || chordSlotIndices.has(cand.idx + 1)) continue;
    if (chordTimes.some((ct) => Math.abs(ct - cand.time) < minChordGap)) continue;
    chordSlotIndices.add(cand.idx);
    chordTimes.push(cand.time);
  }

  const MOTIFS = [
    [0, 1, 2, 3], [3, 2, 1, 0], [0, 2, 1, 3], [3, 1, 2, 0],
    [1, 3, 0, 2], [0, 1, 3, 2], [1, 2, 0, 3], [2, 1, 3, 0],
  ];
  const laneCounts = [0, 0, 0, 0];
  const lastLaneTime = [-99, -99, -99, -99];
  const sameLaneCooldown = Math.max(0.18, beatSec * 0.36);
  const recentLanes = [];
  let motifStep = 0;
  const notes = [];
  const getBandScore = (slot, lane) => slot.bands.find((b) => b.lane === lane)?.strength || 0;

  for (let i = 0; i < selectedSlots.length; i++) {
    const slot = selectedSlots[i];
    const prevSlot = i > 0 ? selectedSlots[i - 1] : null;
    const isRapid = prevSlot ? (slot.time - prevSlot.time) <= Math.max(0.24, beatSec * 0.56) : false;
    const motifIdx = (Math.floor(i / 8) + (slot.isDownBeat ? 1 : 0)) % MOTIFS.length;
    const motifLane = MOTIFS[motifIdx][motifStep % 4];
    motifStep++;

    const avgCount = (laneCounts[0] + laneCounts[1] + laneCounts[2] + laneCounts[3]) / 4;
    const maxStr = slot.bands[0]?.strength || 1;
    const last1 = recentLanes[recentLanes.length - 1];
    const last2 = recentLanes[recentLanes.length - 2];
    const last3 = recentLanes[recentLanes.length - 3];

    const scoreLane = (lane) =>
      (getBandScore(slot, lane) / maxStr) * (isRapid ? 0.72 : 1.15) +
      (lane === motifLane ? (isRapid ? 1.45 : 0.75) : 0) +
      (avgCount - laneCounts[lane]) * 0.16 +
      (slot.time - lastLaneTime[lane] < sameLaneCooldown ? -7.5 : 0) +
      (lane === last1 ? (isRapid ? -2.8 : -0.85) : 0) +
      (lane === last2 && last1 === last3 ? -1.35 : 0) +
      (last1 !== undefined && ((last1 <= 1 && lane >= 2) || (last1 >= 2 && lane <= 1)) ? (isRapid ? 0.65 : 0.28) : 0);

    if (chordSlotIndices.has(i)) {
      const pairs = [[0, 2], [0, 3], [1, 3], [1, 2], [0, 1], [2, 3]];
      let bestPair = pairs[0];
      let bestScore = -Infinity;
      for (const [a, b] of pairs) {
        const ps = scoreLane(a) + scoreLane(b) + (a <= 1 && b >= 2 ? 1.2 : -0.75);
        if (ps > bestScore) { bestScore = ps; bestPair = [a, b]; }
      }
      for (const lane of bestPair) {
        notes.push({ t: Number(slot.time.toFixed(3)), lane });
        laneCounts[lane]++;
        lastLaneTime[lane] = slot.time;
      }
      recentLanes.push(bestPair[1]);
      if (recentLanes.length > 6) recentLanes.shift();
    } else {
      let bestLane = 0;
      let bestScore = -Infinity;
      for (let lane = 0; lane < 4; lane++) {
        const s = scoreLane(lane);
        if (s > bestScore) { bestScore = s; bestLane = lane; }
      }
      notes.push({ t: Number(slot.time.toFixed(3)), lane: bestLane });
      laneCounts[bestLane]++;
      lastLaneTime[bestLane] = slot.time;
      recentLanes.push(bestLane);
      if (recentLanes.length > 6) recentLanes.shift();
    }
  }

  notes.sort((a, b) => (a.t !== b.t ? a.t - b.t : a.lane - b.lane));
  return {
    bpm,
    offset: Number(offset.toFixed(3)),
    duration,
    keyCount: 4,
    analyzer: 'why-4band-client-v3',
    notes,
  };
}
