#!/usr/bin/env node
/**
 * We Hear You (WHY) — Automated 4-Key Beatmap & Manifest Generator
 *
 * Maps audio into 4 distinct frequency bands matching the 4 arcade keys:
 *   Lane 0 (← Pink)   : 60–180 Hz   (Kick / Sub-Bass)
 *   Lane 1 (↓ Yellow) : 180–600 Hz  (Snare / Clap / Low-Mid)
 *   Lane 2 (↑ Cyan)   : 600–2500 Hz (Main Lead / Melody / Vocal)
 *   Lane 3 (→ Purple) : 2500–8000 Hz (Hi-hat / High Synth / Sparkle)
 *
 * Guarantees anti-overlap (min lane cooldown), BPM grid quantization,
 * hand balance, and max 2-note chords for comfortable mobile thumb play.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();
const SONGS_DIR = path.join(ROOT, 'songs');
const COVERS_DIR = path.join(SONGS_DIR, 'covers');
const CHARTS_DIR = path.join(SONGS_DIR, 'charts');
const MANIFEST_PATH = path.join(SONGS_DIR, 'manifest.json');

const AUDIO_EXTS = new Set(['.mp3', '.ogg', '.wav', '.m4a', '.flac']);
const COVER_EXTS = ['.webp', '.png', '.jpg', '.jpeg'];
const SAMPLE_RATE = 22050;
const HOP = 256; // ~11.6 ms resolution

fs.mkdirSync(CHARTS_DIR, { recursive: true });
fs.mkdirSync(COVERS_DIR, { recursive: true });

function slugify(name) {
  return name
    .toLowerCase()
    .replace(/_\d{2,3}\s*bpm/gi, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'track';
}

function parseMetaFromFilename(filename) {
  const base = path.basename(filename, path.extname(filename));
  const bpmMatch = base.match(/(?:_|-\s*|\s)(\d{2,3})\s*bpm/i);
  const lockedBpm = bpmMatch ? Math.min(220, Math.max(60, Number(bpmMatch[1]))) : null;
  const cleaned = base
    .replace(/(?:_|-\s*|\s)\d{2,3}\s*bpm/gi, '')
    .replace(/[_-]+/g, ' ')
    .trim();
  const title = cleaned
    ? cleaned.replace(/(^|\s)([a-z])/g, (_, sep, ch) => `${sep}${ch.toUpperCase()}`)
    : 'Untitled Track';
  return { id: slugify(base), title, lockedBpm };
}

function findCover(id, rawBase) {
  for (const name of [id, rawBase]) {
    for (const ext of COVER_EXTS) {
      const candidate = path.join(COVERS_DIR, `${name}${ext}`);
      if (fs.existsSync(candidate)) {
        return `songs/covers/${name}${ext}`;
      }
    }
  }
  return null;
}

function hasFfmpeg() {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function decodeAudioToPCM(filePath) {
  const raw = execFileSync(
    'ffmpeg',
    [
      '-v', 'error',
      '-i', filePath,
      '-ac', '1',
      '-ar', String(SAMPLE_RATE),
      '-f', 'f32le',
      '-'
    ],
    { maxBuffer: 1024 * 1024 * 128 }
  );
  return new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.byteLength / 4));
}

/** 2nd-order Butterworth bandpass biquad filter (direct form II transposed) */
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
  const b1 = 0;
  const b2 = -alpha / (1 + alpha);
  const a1 = (-2 * cosW0) / (1 + alpha);
  const a2 = (1 - alpha) / (1 + alpha);

  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i];
    const y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b2 * x - a2 * y;
    out[i] = y;
  }
  return out;
}

function computeBandEnergy(samples) {
  const frames = Math.floor(samples.length / HOP);
  const energy = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    const start = f * HOP;
    let sum = 0;
    for (let i = 0; i < HOP; i++) {
      const v = samples[start + i];
      sum += v * v;
    }
    energy[f] = Math.sqrt(sum / HOP);
  }
  return energy;
}

function computeFlux(energy) {
  const flux = new Float32Array(energy.length);
  for (let i = 1; i < energy.length; i++) {
    const d = energy[i] - energy[i - 1];
    flux[i] = d > 0 ? d : 0;
  }
  return flux;
}

function estimateBpm(fluxSum, hopSec) {
  const minBpm = 80;
  const maxBpm = 180;
  let bestBpm = 120;
  let bestScore = -1;
  const maxLag = Math.min(fluxSum.length - 1, Math.round(60 / minBpm / hopSec));
  const minLag = Math.max(1, Math.round(60 / maxBpm / hopSec));
  const windowLen = Math.min(fluxSum.length, Math.round(45 / hopSec));

  for (let lag = minLag; lag <= maxLag; lag++) {
    let score = 0;
    for (let i = lag; i < windowLen; i++) {
      score += fluxSum[i] * fluxSum[i - lag];
    }
    // Prefer musically common center around 120-135 BPM slightly to avoid half/double errors
    const bpm = 60 / (lag * hopSec);
    const pref = Math.exp(-Math.pow((bpm - 126) / 55, 2));
    const weighted = score * (0.85 + 0.15 * pref);
    if (weighted > bestScore) {
      bestScore = weighted;
      bestBpm = bpm;
    }
  }
  return Math.round(bestBpm);
}

function estimateOffset(fluxSum, bpm, hopSec) {
  const beatSec = 60 / bpm;
  const steps = 40;
  let bestOff = 0;
  let bestScore = -1;
  const maxSec = Math.min(fluxSum.length * hopSec, 60);
  for (let s = 0; s < steps; s++) {
    const off = (s / steps) * beatSec;
    let score = 0;
    for (let t = off; t < maxSec; t += beatSec) {
      const idx = Math.round(t / hopSec);
      if (idx >= 0 && idx < fluxSum.length) {
        score += fluxSum[idx];
        if (idx > 0) score += fluxSum[idx - 1] * 0.5;
        if (idx + 1 < fluxSum.length) score += fluxSum[idx + 1] * 0.5;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestOff = off;
    }
  }
  return bestOff;
}

function detectPeaks(flux, hopSec, thresholdMult = 1.55, minGapSec = 0.17) {
  const peaks = [];
  const win = Math.round(0.45 / hopSec);
  const minGapFrames = Math.round(minGapSec / hopSec);

  // Global energy floor to ignore silence
  let globalSum = 0;
  for (let i = 0; i < flux.length; i++) globalSum += flux[i];
  const globalMean = globalSum / Math.max(1, flux.length);
  const floor = globalMean * 0.9;

  let lastFrame = -minGapFrames;
  for (let i = 2; i < flux.length - 2; i++) {
    const val = flux[i];
    if (val < floor) continue;
    if (val < flux[i - 1] || val < flux[i + 1]) continue;

    const a = Math.max(0, i - win);
    const b = Math.min(flux.length, i + win);
    let localSum = 0;
    for (let j = a; j < b; j++) localSum += flux[j];
    const localMean = localSum / Math.max(1, b - a);

    if (val > localMean * thresholdMult && i - lastFrame >= minGapFrames) {
      peaks.push({ t: i * hopSec, strength: val / Math.max(localMean, 1e-6) });
      lastFrame = i;
    }
  }
  return peaks;
}

function buildChart(samples, lockedBpm) {
  const hopSec = HOP / SAMPLE_RATE;
  const duration = Number((samples.length / SAMPLE_RATE).toFixed(3));

  const bands = [
    [60, 180],     // Lane 0: Kick / Bass
    [180, 600],    // Lane 1: Snare / Clap
    [600, 2500],   // Lane 2: Lead / Melody
    [2500, 8000]   // Lane 3: Hi-hat / High Synth
  ];

  const bandFlux = bands.map(([lo, hi]) => {
    const filtered = bandpass(samples, SAMPLE_RATE, lo, hi);
    return computeFlux(computeBandEnergy(filtered));
  });

  // Normalize each band flux to balance quiet high-hats vs strong kicks
  const normFlux = bandFlux.map((f) => {
    let max = 1e-6;
    for (let i = 0; i < f.length; i++) if (f[i] > max) max = f[i];
    const out = new Float32Array(f.length);
    for (let i = 0; i < f.length; i++) out[i] = f[i] / max;
    return out;
  });

  const frameCount = normFlux[0].length;
  const totalFlux = new Float32Array(frameCount);
  const weights = [1.4, 1.2, 1.0, 0.75];
  for (let i = 0; i < frameCount; i++) {
    totalFlux[i] =
      normFlux[0][i] * weights[0] +
      normFlux[1][i] * weights[1] +
      normFlux[2][i] * weights[2] +
      normFlux[3][i] * weights[3];
  }

  const bpm = lockedBpm || estimateBpm(totalFlux, hopSec);
  const beatSec = 60 / bpm;
  const sixteenthSec = beatSec / 4;
  const offset = estimateOffset(totalFlux, bpm, hopSec);

  // Rolling loudness envelope to spot energetic drops/fills vs calm intros
  const rawEnergy = computeBandEnergy(samples);
  let meanRawE = 0;
  for (let i = 0; i < rawEnergy.length; i++) meanRawE += rawEnergy[i];
  meanRawE /= Math.max(1, rawEnergy.length);

  const localEnergyRatio = (t) => {
    const center = Math.floor(t / hopSec);
    const span = Math.round(beatSec / hopSec);
    const a = Math.max(0, center - span);
    const b = Math.min(rawEnergy.length, center + span);
    let s = 0;
    for (let i = a; i < b; i++) s += rawEnergy[i];
    return (s / Math.max(1, b - a)) / Math.max(meanRawE, 1e-6);
  };

  // Capture crisp rapid transients across all tempos (including 180 BPM!)
  const lanePeaks = normFlux.map((flux, lane) => {
    const mult = lane === 3 ? 1.85 : lane === 2 ? 1.55 : 1.48;
    const minGap = Math.max(0.085, beatSec * 0.22);
    return detectPeaks(flux, hopSec, mult, minGap).map((p) => ({
      ...p,
      lane
    }));
  });

  // Quantize onto a 1/16-beat grid so rapid bursts and fills sit dead-on the rhythm
  const slotMap = new Map();
  for (const peaks of lanePeaks) {
    for (const p of peaks) {
      if (p.t < 0.75 || p.t > duration - 0.75) continue;
      const slotIdx = Math.round((p.t - offset) / sixteenthSec);
      const qTime = Number((offset + slotIdx * sixteenthSec).toFixed(4));
      if (qTime < 0.75 || qTime > duration - 0.75) continue;
      if (!slotMap.has(slotIdx)) {
        slotMap.set(slotIdx, { slotIdx, time: qTime, bands: new Map() });
      }
      const bMap = slotMap.get(slotIdx).bands;
      if (!bMap.has(p.lane) || p.strength > bMap.get(p.lane)) {
        bMap.set(p.lane, p.strength);
      }
    }
  }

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
      const primaryStr = sortedBands[0]?.strength || 0;
      const secondaryStr = sortedBands[1]?.strength || 0;
      return {
        slotIdx: s.slotIdx,
        time: s.time,
        isQuarter,
        isEighth,
        isDownBeat,
        energyRatio: eRatio,
        bands: sortedBands,
        energy: (primaryStr + secondaryStr * 0.45) * beatBonus * (0.75 + 0.35 * Math.min(2, eRatio)),
        chordScore: sortedBands.length >= 2 ? (primaryStr + secondaryStr) * beatBonus * Math.min(1.6, eRatio) : 0,
      };
    })
    .sort((a, b) => a.time - b.time);

  // Tempo-aware spacing: allows exciting rapid 1/16 or 1/8 bursts during energetic drops/fills!
  const dropRapidGap = Math.max(0.11, beatSec * 0.24);
  const normalGap = Math.max(0.155, beatSec * 0.44);
  const finalSlots = [];
  for (const s of rawSlots) {
    if (finalSlots.length === 0) {
      finalSlots.push(s);
      continue;
    }
    const prev = finalSlots[finalSlots.length - 1];
    const inRapidSection = s.energyRatio >= 1.02 || s.energy >= 2.6;
    const minGap = inRapidSection ? dropRapidGap : normalGap;
    if (s.time - prev.time < minGap) {
      if (s.energy > prev.energy * 1.1) {
        finalSlots[finalSlots.length - 1] = s;
      }
    } else {
      finalSlots.push(s);
    }
  }

  // Target density scales naturally WITH BPM (so 180 BPM feels faster & livelier than 100/120 BPM!)
  const targetSlotsPerSec = Math.min(5.2, Math.max(3.4, bpm / 29));
  const maxSlots = Math.round(duration * targetSlotsPerSec);
  let selectedSlots = finalSlots;
  if (finalSlots.length > maxSlots) {
    const keepSet = new Set(
      [...finalSlots]
        .sort((a, b) => b.energy - a.energy)
        .slice(0, maxSlots)
        .map((s) => s.slotIdx)
    );
    selectedSlots = finalSlots.filter((s) => keepSet.has(s.slotIdx));
  }

  // Strictly cap double notes at <= 10% (only strongest multi-band accents, well spaced out!)
  const maxChords = Math.floor(selectedSlots.length * 0.10);
  const chordCandidates = selectedSlots
    .map((s, idx) => ({ idx, time: s.time, chordScore: s.chordScore, isDownBeat: s.isDownBeat }))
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

  // Dynamic phrase-varied choreography: prevents monotonous loops while keeping all 4 lanes balanced
  const MOTIFS = [
    [0, 1, 2, 3], // Ascending staircase
    [3, 2, 1, 0], // Descending staircase
    [0, 2, 1, 3], // Crossover bounce
    [3, 1, 2, 0], // Reverse crossover
    [1, 3, 0, 2], // Wide hop
    [0, 1, 3, 2], // Split jump
    [1, 2, 0, 3], // Inside-out bloom
    [2, 1, 3, 0], // Wave sweep
  ];

  const laneCounts = [0, 0, 0, 0];
  const lastLaneTime = [-99, -99, -99, -99];
  const sameLaneCooldown = Math.max(0.18, beatSec * 0.36);
  const recentLanes = [];
  let motifStep = 0;
  let rapidRunCount = 0;
  const notes = [];

  const getBandScore = (slot, lane) => {
    const found = slot.bands.find((b) => b.lane === lane);
    return found ? found.strength : 0;
  };

  for (let i = 0; i < selectedSlots.length; i++) {
    const slot = selectedSlots[i];
    const prevSlot = i > 0 ? selectedSlots[i - 1] : null;
    const gap = prevSlot ? slot.time - prevSlot.time : 99;
    const isRapid = gap <= Math.max(0.24, beatSec * 0.56);
    if (isRapid) rapidRunCount++;
    else rapidRunCount = 0;

    // Rotate choreography motif every 8 notes (and jump on musical section changes)
    const motifIdx = (Math.floor(i / 8) + (slot.isDownBeat ? 1 : 0)) % MOTIFS.length;
    const motifLane = MOTIFS[motifIdx][motifStep % 4];
    motifStep++;

    const totalPlaced = laneCounts[0] + laneCounts[1] + laneCounts[2] + laneCounts[3];
    const avgCount = totalPlaced / 4;
    const isChord = chordSlotIndices.has(i);
    const maxStr = slot.bands[0]?.strength || 1;
    const last1 = recentLanes[recentLanes.length - 1];
    const last2 = recentLanes[recentLanes.length - 2];
    const last3 = recentLanes[recentLanes.length - 3];

    const scoreLane = (lane) => {
      const bandStrength = getBandScore(slot, lane);
      const affinity = (bandStrength / maxStr) * (isRapid ? 0.72 : 1.15);
      const motifBonus = lane === motifLane ? (isRapid ? 1.45 : 0.75) : 0;
      const balanceBonus = (avgCount - laneCounts[lane]) * 0.16;
      const cooldownPenalty = slot.time - lastLaneTime[lane] < sameLaneCooldown ? -7.5 : 0;
      // Anti-monotony: avoid repeating same finger or endless A-B-A-B loops
      const repeatPenalty = lane === last1 ? (isRapid ? -2.8 : -0.85) : 0;
      const twoCyclePenalty = lane === last2 && last1 === last3 ? -1.35 : 0;
      const handAltBonus = last1 !== undefined && ((last1 <= 1 && lane >= 2) || (last1 >= 2 && lane <= 1))
        ? (isRapid ? 0.65 : 0.28)
        : 0;
      return affinity + motifBonus + balanceBonus + cooldownPenalty + repeatPenalty + twoCyclePenalty + handAltBonus;
    };

    if (isChord) {
      const pairs = [
        [0, 2], [0, 3], [1, 3], [1, 2],
        [0, 1], [2, 3],
      ];
      let bestPair = pairs[0];
      let bestPairScore = -Infinity;
      for (const [a, b] of pairs) {
        const oppHandBonus = a <= 1 && b >= 2 ? 1.2 : -0.75;
        const ps = scoreLane(a) + scoreLane(b) + oppHandBonus;
        if (ps > bestPairScore) {
          bestPairScore = ps;
          bestPair = [a, b];
        }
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
        if (s > bestScore) {
          bestScore = s;
          bestLane = lane;
        }
      }
      notes.push({ t: Number(slot.time.toFixed(3)), lane: bestLane });
      laneCounts[bestLane]++;
      lastLaneTime[bestLane] = slot.time;
      recentLanes.push(bestLane);
      if (recentLanes.length > 6) recentLanes.shift();
    }
  }

  notes.sort((a, b) => (a.t !== b.t ? a.t - b.t : a.lane - b.lane));

  const chordPct = selectedSlots.length > 0
    ? Number(((chordSlotIndices.size / selectedSlots.length) * 100).toFixed(1))
    : 0;

  let rapidCount = 0;
  for (let i = 1; i < selectedSlots.length; i++) {
    if (selectedSlots[i].time - selectedSlots[i - 1].time <= 0.23) rapidCount++;
  }

  return {
    bpm,
    offset: Number(offset.toFixed(3)),
    duration,
    keyCount: 4,
    analyzer: 'why-4band-v3-dynamic',
    stats: {
      slots: selectedSlots.length,
      doubles: chordSlotIndices.size,
      doublePct: chordPct,
      rapidCount,
      lanes: laneCounts,
    },
    notes
  };
}

function main() {
  const files = fs
    .readdirSync(SONGS_DIR)
    .filter((f) => AUDIO_EXTS.has(path.extname(f).toLowerCase()))
    .sort();

  const ffmpegReady = hasFfmpeg();
  if (files.length > 0 && !ffmpegReady) {
    console.warn('Warning: ffmpeg not found. Manifest will still update without pre-baked charts (client fallback will handle them).');
  }

  const tracks = [];
  for (const file of files) {
    const filePath = path.join(SONGS_DIR, file);
    const rawBase = path.basename(file, path.extname(file));
    const { id, title, lockedBpm } = parseMetaFromFilename(file);
    const cover = findCover(id, rawBase);
    const chartOutPath = path.join(CHARTS_DIR, `${id}.json`);

    let bpm = lockedBpm || null;
    let duration = null;
    let noteCount = 0;
    let chartRel = null;

    if (ffmpegReady) {
      try {
        const samples = decodeAudioToPCM(filePath);
        const chart = buildChart(samples, lockedBpm);
        chart.id = id;
        chart.title = title;
        fs.writeFileSync(chartOutPath, JSON.stringify(chart));
        bpm = chart.bpm;
        duration = chart.duration;
        noteCount = chart.notes.length;
        chartRel = `songs/charts/${id}.json`;
        console.log(`Generated chart for "${title}": ${bpm} BPM, ${duration}s, ${noteCount} notes`);
      } catch (err) {
        console.error(`Failed to analyze ${file}:`, err.message);
      }
    } else if (fs.existsSync(chartOutPath)) {
      const existing = JSON.parse(fs.readFileSync(chartOutPath, 'utf8'));
      bpm = existing.bpm ?? bpm;
      duration = existing.duration ?? duration;
      noteCount = existing.notes?.length ?? 0;
      chartRel = `songs/charts/${id}.json`;
    }

    tracks.push({
      id,
      title,
      artist: 'Flow Music Original',
      audio: `songs/${file}`,
      chart: chartRel,
      cover,
      bpm,
      duration,
      noteCount
    });
  }

  const manifest = {
    version: 1,
    updatedAt: new Date().toISOString(),
    tracks
  };

  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n');
  console.log(`Updated ${MANIFEST_PATH} with ${tracks.length} track(s).`);
}

main();
