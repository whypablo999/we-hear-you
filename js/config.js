/**
 * We Hear You (WHY) — Game Configuration
 * Strict SSS+ = Pure 100.00% (All Perfect)
 */
export const APP_CONFIG = {
  title: 'We Hear You',
  shortTitle: 'WHY',
  version: '1.0.0',
  manifestUrl: 'songs/manifest.json',
  leadInSec: 1.85,      // Time before first beat hits (gives player clean reaction runway)
  tailPadSec: 1.6,      // Brief applause pause after last note / song end
  defaultSpeed: 2.0,    // Visual scroll speed multiplier (1.0x - 4.0x)
  minSpeed: 1.0,
  maxSpeed: 4.0,
  speedStep: 0.1,
  baseNoteTravelSec: 1.45, // Seconds note takes from top horizon to hit line at 1.0x speed
};

/**
 * 4-Key Lanes matching the vintage theater × graffiti concept art:
 *   0: Pink   ←  (Kick / Sub-Bass)
 *   1: Yellow ↓  (Snare / Clap)
 *   2: Cyan   ↑  (Lead / Melody)
 *   3: Purple →  (Hi-hat / High Synth)
 */
export const LANES = [
  {
    index: 0,
    arrow: 'left',
    symbol: '←',
    color: '#ff3696',
    light: '#ff96c9',
    dark: '#a80c57',
    bgTint: 'rgba(255, 54, 150, 0.34)',
    keys: ['KeyD', 'ArrowLeft'],
    bandLabel: 'Kick / Bass'
  },
  {
    index: 1,
    arrow: 'down',
    symbol: '↓',
    color: '#ffd22b',
    light: '#fff09c',
    dark: '#a67b00',
    bgTint: 'rgba(255, 210, 43, 0.34)',
    keys: ['KeyF', 'ArrowDown'],
    bandLabel: 'Snare / Clap'
  },
  {
    index: 2,
    arrow: 'up',
    symbol: '↑',
    color: '#19c9ff',
    light: '#9be9ff',
    dark: '#006a99',
    bgTint: 'rgba(25, 201, 255, 0.34)',
    keys: ['KeyJ', 'ArrowUp'],
    bandLabel: 'Lead / Melody'
  },
  {
    index: 3,
    arrow: 'right',
    symbol: '→',
    color: '#9f3dff',
    light: '#d8adff',
    dark: '#520ea3',
    bgTint: 'rgba(159, 61, 255, 0.34)',
    keys: ['KeyK', 'ArrowRight'],
    bandLabel: 'Hi-Hat / High'
  }
];

/**
 * Judgment windows in milliseconds (abs diff from audio-locked target time).
 * Tuned specifically for responsive 9:16 mobile thumb play.
 */
export const TIMING = {
  perfect: 48,   // ±48ms
  great: 92,     // ±92ms
  good: 138,     // ±138ms
  miss: 185,     // Past ±185ms counts as Miss
};

export const JUDGMENTS = {
  perfect: { label: 'PERFECT', weight: 1.0,  score: 1000, color: '#fff3a1', stroke: '#ff9d00', glow: '#ffd22b' },
  great:   { label: 'GREAT',   weight: 0.75, score: 700,  color: '#8cf0ff', stroke: '#006c9e', glow: '#19c9ff' },
  good:    { label: 'GOOD',    weight: 0.40, score: 400,  color: '#ffb0de', stroke: '#a00e62', glow: '#ff3696' },
  miss:    { label: 'MISS',    weight: 0.0,  score: 0,    color: '#ff6e7b', stroke: '#5d040e', glow: '#ff2b44' },
};

/**
 * Grade thresholds from accuracy (0..100).
 * SSS+ is strictly PURE 100.00% (every single note PERFECT, 0 great, 0 good, 0 miss).
 */
export function computeGrade(accuracyPct, counts) {
  const total = counts.perfect + counts.great + counts.good + counts.miss;
  const isPureAllPerfect =
    total > 0 &&
    counts.perfect === total &&
    counts.great === 0 &&
    counts.good === 0 &&
    counts.miss === 0;

  if (isPureAllPerfect) return { code: 'SSS+', tier: 'sss-plus', label: 'PURE 100%' };
  if (accuracyPct >= 99.0) return { code: 'SSS', tier: 'sss', label: 'LEGENDARY' };
  if (accuracyPct >= 97.5) return { code: 'SS', tier: 'ss', label: 'MASTERFUL' };
  if (accuracyPct >= 95.0) return { code: 'S', tier: 's', label: 'AMAZING' };
  if (accuracyPct >= 90.0) return { code: 'A', tier: 'a', label: 'AWESOME' };
  if (accuracyPct >= 80.0) return { code: 'B', tier: 'b', label: 'GOOD SHOW' };
  if (accuracyPct >= 70.0) return { code: 'C', tier: 'c', label: 'NICE TRY' };
  return { code: 'D', tier: 'd', label: 'ENCORE!' };
}

/**
 * Normalized stage geometry matching assets/stage-bg.webp (9:16).
 * Keeps runway planks & bottom arcade buttons locked to the illustrated theater apron.
 */
export const STAGE_GEOM = {
  yTop: 0.340,        // Back lip of wooden stage floor
  yHit: 0.846,        // Hit line right at top edge of riveted wooden apron
  yBottom: 0.862,     // Bottom draw clip of runway lanes
  topWidth: 0.310,    // Narrow horizon width of the 4-lane runway
  bottomWidth: 0.950, // Matches touch-deck width (left/right 2.5%) for dead-center lane-to-button alignment
};
