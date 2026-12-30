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
    const mult = lane === 3 ? 1.8 : lane === 2 ? 1.55 : 1.45;
    const minGap = Math.max(0.18, beatSec * 0.42);
    return detectPeaks(flux, hopSec, mult, minGap).map((p) => ({
      ...p,
      lane
    }));
  });

  // Quantize to 1/8-beat grid slots and keep max 2 simultaneous notes per slot (two-thumb friendly)
  const slotMap = new Map();
  for (const peaks of lanePeaks) {
    for (const p of peaks) {
      if (p.t < 0.8 || p.t > duration - 0.8) continue;
      const slotIdx = Math.round((p.t - offset) / eighthSec);
      const qTime = Number((offset + slotIdx * eighthSec).toFixed(4));
      if (qTime < 0.8 || qTime > duration - 0.8) continue;
      if (!slotMap.has(slotIdx)) slotMap.set(slotIdx, { time: qTime, candidates: [] });
      slotMap.get(slotIdx).candidates.push({ lane: p.lane, strength: p.strength });
    }
  }

  const sortedSlots = [...slotMap.values()].sort((a, b) => a.time - b.time);
  const lastLaneTime = [-99, -99, -99, -99];
  const sameLaneCooldown = Math.max(0.19, beatSec * 0.44);
  const minGlobalGap = Math.max(0.11, beatSec * 0.24);
  let lastGlobalTime = -99;
  const notes = [];

  for (const slot of sortedSlots) {
    if (slot.time - lastGlobalTime < minGlobalGap) continue;
    // Deduplicate same lane within slot by strongest hit
    const bestPerLane = new Map();
    for (const c of slot.candidates) {
      if (!bestPerLane.has(c.lane) || c.strength > bestPerLane.get(c.lane).strength) {
        bestPerLane.set(c.lane, c);
      }
    }

    const valid = [...bestPerLane.values()]
      .filter((c) => slot.time - lastLaneTime[c.lane] >= sameLaneCooldown)
      .sort((a, b) => b.strength - a.strength);

    if (valid.length === 0) continue;

    // Decide chord vs single note (chords only on strong musical accents)
    const chosen = [valid[0]];
    if (valid.length >= 2 && valid[1].strength > 2.35 && valid[0].strength > 2.45) {
      // Avoid cramming two adjacent fingers too tightly if possible
      const opp = valid.slice(1).find((c) => Math.abs(c.lane - valid[0].lane) >= 2) || valid[1];
      chosen.push(opp);
    }

    for (const c of chosen) {
      notes.push({ t: Number(slot.time.toFixed(3)), lane: c.lane });
      lastLaneTime[c.lane] = slot.time;
    }
    lastGlobalTime = slot.time;
  }

  notes.sort((a, b) => (a.t !== b.t ? a.t - b.t : a.lane - b.lane));

  return {
    bpm,
    offset: Number(offset.toFixed(3)),
    duration,
    keyCount: 4,
    analyzer: 'why-4band-v1',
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
