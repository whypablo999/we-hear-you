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
    ? cleaned.replace(/\b\w/g, (c) => c.toUpperCase())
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
  const eighthSec = beatSec / 2;
  const offset = estimateOffset(totalFlux, bpm, hopSec);

  const lanePeaks = normFlux.map((flux, lane) => {
    const mult = lane === 3 ? 2.1 : lane === 2 ? 1.75 : 1.65;
    const minGap = Math.max(0.22, beatSec * 0.45);
    return detectPeaks(flux, hopSec, mult, minGap).map((p) => ({
      ...p,
      lane
    }));
  });

  // Quantize detected onsets onto the 1/8-beat BPM grid
  const slotMap = new Map();
  for (const peaks of lanePeaks) {
    for (const p of peaks) {
      if (p.t < 0.8 || p.t > duration - 0.8) continue;
      const slotIdx = Math.round((p.t - offset) / eighthSec);
      const qTime = Number((offset + slotIdx * eighthSec).toFixed(4));
      if (qTime < 0.8 || qTime > duration - 0.8) continue;
      if (!slotMap.has(slotIdx)) {
        slotMap.set(slotIdx, { slotIdx, time: qTime, bands: new Map() });
      }
      const bMap = slotMap.get(slotIdx).bands;
      if (!bMap.has(p.lane) || p.strength > bMap.get(p.lane)) {
        bMap.set(p.lane, p.strength);
      }
    }
  }

  // Score every slot with musical on-beat priority so grooves feel tight & playable
  const rawSlots = [...slotMap.values()]
    .map((s) => {
      const sortedBands = [...s.bands.entries()]
        .map(([lane, strength]) => ({ lane, strength }))
        .sort((a, b) => b.strength - a.strength);
      const isOnBeat = Math.abs(s.slotIdx) % 2 === 0;
      const isDownBeat = Math.abs(s.slotIdx) % 4 === 0;
      const beatBonus = isDownBeat ? 1.28 : isOnBeat ? 1.15 : 0.92;
      const primaryStr = sortedBands[0]?.strength || 0;
      const secondaryStr = sortedBands[1]?.strength || 0;
      return {
        slotIdx: s.slotIdx,
        time: s.time,
        isOnBeat,
        bands: sortedBands,
        energy: (primaryStr + secondaryStr * 0.45) * beatBonus,
        chordScore: sortedBands.length >= 2 ? (primaryStr + secondaryStr) * beatBonus : 0,
      };
    })
    .sort((a, b) => a.time - b.time);

  // Filter out overly rapid spam while keeping punchy drop accents (~2.6–4.0 notes/sec target)
  const minGlobalGap = Math.max(0.18, beatSec * 0.42);
  const finalSlots = [];
  for (const s of rawSlots) {
    if (finalSlots.length === 0) {
      finalSlots.push(s);
      continue;
    }
    const prev = finalSlots[finalSlots.length - 1];
    if (s.time - prev.time < minGlobalGap) {
      // Keep whichever hit is musically stronger
      if (s.energy > prev.energy * 1.08) {
        finalSlots[finalSlots.length - 1] = s;
      }
    } else {
      finalSlots.push(s);
    }
  }

  // Cap density gracefully for long songs so charts stay crisp and fun (never a 7.6 nps wall)
  const maxSlots = Math.round(duration * 3.4);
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

  // Pick strictly AT MOST 20% of slots to be double notes (strongest musical accents, spaced out!)
  const maxChords = Math.floor(selectedSlots.length * 0.20);
  const chordCandidates = selectedSlots
    .map((s, idx) => ({ idx, time: s.time, chordScore: s.chordScore }))
    .filter((c) => c.chordScore > 0)
    .sort((a, b) => b.chordScore - a.chordScore);

  const chordSlotIndices = new Set();
  const chordTimes = [];
  const minChordGap = Math.max(0.65, beatSec * 1.45);
  for (const cand of chordCandidates) {
    if (chordSlotIndices.size >= maxChords) break;
    // Prevent back-to-back chord walls
    if (chordSlotIndices.has(cand.idx - 1) || chordSlotIndices.has(cand.idx + 1)) continue;
    if (chordTimes.some((ct) => Math.abs(ct - cand.time) < minChordGap)) continue;
    chordSlotIndices.add(cand.idx);
    chordTimes.push(cand.time);
  }

  // Assign lanes using musical band affinity + balanced 4-lane distribution + anti-jack guards
  const laneCounts = [0, 0, 0, 0];
  const lastLaneTime = [-99, -99, -99, -99];
  const sameLaneCooldown = Math.max(0.24, beatSec * 0.48);
  let prevSingleLane = -1;
  let sameLaneStreak = 0;
  const notes = [];

  const getBandScore = (slot, lane) => {
    const found = slot.bands.find((b) => b.lane === lane);
    return found ? found.strength : 0;
  };

  for (let i = 0; i < selectedSlots.length; i++) {
    const slot = selectedSlots[i];
    const totalPlaced = laneCounts[0] + laneCounts[1] + laneCounts[2] + laneCounts[3];
    const avgCount = totalPlaced / 4;
    const isChord = chordSlotIndices.has(i);

    const scoreLane = (lane) => {
      const bandStrength = getBandScore(slot, lane);
      const maxStr = slot.bands[0]?.strength || 1;
      const affinity = (bandStrength / maxStr) * 1.65; // Respect what instrument actually plays
      const balanceBonus = (avgCount - laneCounts[lane]) * 0.22; // Keep all 4 lanes near 25% each
      const cooldownPenalty = slot.time - lastLaneTime[lane] < sameLaneCooldown ? -6.0 : 0;
      const jackPenalty = lane === prevSingleLane ? (sameLaneStreak >= 1 ? -1.4 : -0.45) : 0;
      return affinity + balanceBonus + cooldownPenalty + jackPenalty;
    };

    if (isChord) {
      // Pick the most comfortable & balanced two-thumb pair (prefer left hand + right hand!)
      const pairs = [
        [0, 2], [0, 3], [1, 3], [1, 2],
        [0, 1], [2, 3],
      ];
      let bestPair = pairs[0];
      let bestPairScore = -Infinity;
      for (const [a, b] of pairs) {
        const oppHandBonus = a <= 1 && b >= 2 ? 1.15 : -0.6;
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
      prevSingleLane = -1;
      sameLaneStreak = 0;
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
      if (bestLane === prevSingleLane) sameLaneStreak++;
      else {
        prevSingleLane = bestLane;
        sameLaneStreak = 0;
      }
    }
  }

  notes.sort((a, b) => (a.t !== b.t ? a.t - b.t : a.lane - b.lane));

  const chordPct = selectedSlots.length > 0
    ? Number(((chordSlotIndices.size / selectedSlots.length) * 100).toFixed(1))
    : 0;

  return {
    bpm,
    offset: Number(offset.toFixed(3)),
    duration,
    keyCount: 4,
    analyzer: 'why-4band-v2-balanced',
    stats: {
      slots: selectedSlots.length,
      doubles: chordSlotIndices.size,
      doublePct: chordPct,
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
