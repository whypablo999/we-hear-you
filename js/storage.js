/**
 * We Hear You (WHY) — Local Storage & Leaderboard Adapter
 * Ready for v2 cloud upgrade (Supabase / Firebase) without changing UI code.
 */
import { APP_CONFIG } from './config.js';

const KEYS = {
  nickname: 'why_nickname_v1',
  settings: 'why_settings_v2',
  legacySettings: 'why_settings_v1',
  leaderboard: 'why_leaderboard_v1',
};

const DEFAULT_SETTINGS = {
  speed: APP_CONFIG.defaultSpeed,
  offsetMs: 0,
  hitsound: false,
  haptics: true,
  musicVolume: 0.9,
};

function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJSON(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // Storage quota or private mode guard
  }
}

export function getNickname() {
  try {
    return (localStorage.getItem(KEYS.nickname) || '').trim();
  } catch {
    return '';
  }
}

export function setNickname(name) {
  const clean = name.trim().slice(0, 18);
  try {
    localStorage.setItem(KEYS.nickname, clean);
  } catch {
    // ignore
  }
  return clean;
}

export function getSettings() {
  const savedV2 = readJSON(KEYS.settings, null);
  const legacy = savedV2 ? null : readJSON(KEYS.legacySettings, {});
  const saved = savedV2 || {
    ...(legacy || {}),
    hitsound: false, // Force silent default once for players upgrading from noisy v1 hitsound
  };
  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    speed: Math.min(APP_CONFIG.maxSpeed, Math.max(APP_CONFIG.minSpeed, Number(saved.speed ?? DEFAULT_SETTINGS.speed))),
    offsetMs: Math.min(180, Math.max(-180, Number(saved.offsetMs ?? DEFAULT_SETTINGS.offsetMs))),
    musicVolume: Math.min(1, Math.max(0.1, Number(saved.musicVolume ?? DEFAULT_SETTINGS.musicVolume))),
    hitsound: Boolean(saved.hitsound ?? DEFAULT_SETTINGS.hitsound),
  };
}

export function saveSettings(partial) {
  const next = { ...getSettings(), ...partial };
  writeJSON(KEYS.settings, next);
  return next;
}

function sortEntries(entries) {
  return [...entries].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.accuracy !== a.accuracy) return b.accuracy - a.accuracy;
    if (b.maxCombo !== a.maxCombo) return b.maxCombo - a.maxCombo;
    return (b.timestamp || 0) - (a.timestamp || 0);
  });
}

export function getLeaderboard(songId) {
  const all = readJSON(KEYS.leaderboard, {});
  return sortEntries(Array.isArray(all[songId]) ? all[songId] : []);
}

export function getPersonalBest(songId, nickname) {
  const list = getLeaderboard(songId);
  if (!list.length) return null;
  if (nickname) {
    const mine = list.find((e) => e.nickname.toLowerCase() === nickname.toLowerCase());
    if (mine) return mine;
  }
  return list[0];
}

export function recordScore(songId, entry) {
  const all = readJSON(KEYS.leaderboard, {});
  const list = Array.isArray(all[songId]) ? [...all[songId]] : [];
  const prevTop = list.length ? sortEntries(list)[0].score : 0;

  const cleanEntry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    nickname: (entry.nickname || 'Player').trim().slice(0, 18),
    score: Math.round(entry.score),
    accuracy: Number(entry.accuracy.toFixed(2)),
    grade: entry.grade,
    isPure: Boolean(entry.isPure),
    maxCombo: entry.maxCombo,
    counts: { ...entry.counts },
    speed: Number(entry.speed.toFixed(1)),
    timestamp: Date.now(),
  };

  list.push(cleanEntry);
  const sorted = sortEntries(list).slice(0, 25);
  all[songId] = sorted;
  writeJSON(KEYS.leaderboard, all);

  const rankIndex = sorted.findIndex((e) => e.id === cleanEntry.id);
  const isNewBest = cleanEntry.score > prevTop;

  return {
    entry: cleanEntry,
    rank: rankIndex >= 0 ? rankIndex + 1 : sorted.length + 1,
    totalEntries: sorted.length,
    isNewBest,
    board: sorted,
  };
}

/**
 * Placeholder interface for future Supabase/Firebase global leaderboard integration.
 * Return null/empty while cloud backend is not configured.
 */
export const CloudLeaderboardAdapter = {
  enabled: false,
  async fetchGlobal(_songId) {
    return [];
  },
  async submitGlobal(_songId, _entry) {
    return { synced: false };
  }
};
