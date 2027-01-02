/**
 * WHY — We Hear You · Main Game Controller
 * Nickname → Song Select (Preview + Speed 0.5x–3.0x + Auto GitHub Sync + Local MP3 Test) →
 * 4-Key Perspective Theater Stage → Result Popup (D..SSS+ Pure 100%, Rank, Retry / Try Another Song)
 */
import { APP_CONFIG, JUDGMENTS, LANES, TIMING, computeGrade } from './config.js';
import { AudioEngine } from './audio-engine.js';
import { analyzeAudioBuffer } from './chart-analyzer.js';
import { DEMO_TRACKS, loadDemoTrack } from './demo-tracks.js';
import { StageRenderer } from './renderer.js';
import {
  CloudLeaderboardAdapter,
  getLeaderboard,
  getNickname,
  getPersonalBest,
  getSettings,
  recordScore,
  saveSettings,
  setNickname,
} from './storage.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const SONG_CACHE_NAME = 'why-songs-v3';

const state = {
  screen: 'nick', // 'nick' | 'songs' | 'play'
  nickname: getNickname(),
  settings: getSettings(),
  songs: [],
  activeSong: null,
  activeChart: null,
  activeBuffer: null,
  previewSongId: null,
  previewLoadingId: null,
  notes: [],
  isPlaying: false,
  isPaused: false,
  songDuration: 0,
  score: 0,
  combo: 0,
  maxCombo: 0,
  counts: { perfect: 0, great: 0, good: 0, miss: 0 },
  totalWeighted: 0,
  judgedCount: 0,
  activePointers: new Map(), // pointerId -> laneIdx
  rafId: 0,
  lastFrameTime: 0,
  judgmentTimer: 0,
  leaderboardSongId: null,
  leaderboardTab: 'local',
};

const audio = new AudioEngine();
let renderer = null;

function applyAudioSettings() {
  audio.setVolume(state.settings.musicVolume);
  audio.setHitsound(state.settings.hitsound);
  audio.setHaptics(state.settings.haptics);
}

function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function showToast(msg, ms = 2200) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('is-visible');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.remove('is-visible'), ms);
}

/** Progressive fallback for Safari light-dismiss on <dialog closedby="any"> */
function installDialogLightDismissFallback() {
  if ('closedBy' in HTMLDialogElement.prototype) return;
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of $$('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => { pressedOutside = outside(e, dialog); });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && outside(e, dialog)) dialog.close();
    });
  }
}

function stopSongPreview(reRender = true) {
  audio.stopPreview();
  const changed = state.previewSongId !== null || state.previewLoadingId !== null;
  state.previewSongId = null;
  state.previewLoadingId = null;
  if (changed && reRender) updatePreviewButtonsUI();
}

function updatePreviewButtonsUI() {
  for (const card of $$('.song-card')) {
    const id = card.dataset.songId;
    const isPlaying = id === state.previewSongId;
    const isLoading = id === state.previewLoadingId;
    card.classList.toggle('is-previewing', isPlaying);
    const btn = $('.btn-preview-song', card);
    if (!btn) continue;
    btn.classList.toggle('is-playing', isPlaying);
    btn.textContent = isLoading ? '…' : isPlaying ? '■' : '▶';
    btn.title = isPlaying ? 'Stop preview' : 'Preview song';
    btn.setAttribute('aria-label', `${isPlaying ? 'Stop preview' : 'Preview'} ${card.dataset.songTitle || ''}`);
  }
}

async function toggleSongPreview(song) {
  audio.ensureContext();
  applyAudioSettings();

  if (state.previewSongId === song.id) {
    stopSongPreview();
    return;
  }

  stopSongPreview(false);
  state.previewLoadingId = song.id;
  updatePreviewButtonsUI();

  try {
    let buffer = null;
    if (song.isDemo) {
      const res = await loadDemoTrack(song.id);
      buffer = res.buffer;
    } else if (song.isLocal && song.localBuffer) {
      buffer = song.localBuffer;
    } else {
      buffer = await audio.loadUrlBuffer(song.audio, song.id);
    }

    // Abort if user switched song or started gameplay while loading
    if (state.previewLoadingId !== song.id || state.screen !== 'songs') return;

    state.previewLoadingId = null;
    state.previewSongId = song.id;
    updatePreviewButtonsUI();

    audio.startPreview(buffer, () => {
      if (state.previewSongId === song.id) {
        state.previewSongId = null;
        updatePreviewButtonsUI();
      }
    }, 18);
  } catch (err) {
    state.previewLoadingId = null;
    state.previewSongId = null;
    updatePreviewButtonsUI();
    showToast(`Preview failed: ${err.message}`, 2800);
  }
}

function setScreen(name) {
  if (name !== 'songs') stopSongPreview(false);
  state.screen = name;
  for (const s of $$('.screen')) {
    s.classList.toggle('is-active', s.dataset.screen === name);
  }
  if (name === 'play') {
    requestAnimationFrame(() => renderer?.resize());
  }
}

function updateNickBadges() {
  const label = state.nickname || 'Guest';
  const el = $('#player-nick-display');
  if (el) el.textContent = label;
  const input = $('#nick-input');
  if (input && !input.value && state.nickname) input.value = state.nickname;
}

function updateSpeedDisplays() {
  const txt = `${state.settings.speed.toFixed(1)}x`;
  for (const el of $$('[data-speed-value]')) el.textContent = txt;
  for (const inp of $$('[data-speed-slider]')) inp.value = String(state.settings.speed);
}

function updateOffsetDisplays() {
  const v = Math.round(state.settings.offsetMs);
  const txt = `${v >= 0 ? '+' : ''}${v} ms`;
  for (const el of $$('[data-offset-value]')) el.textContent = txt;
  for (const inp of $$('[data-offset-slider]')) inp.value = String(v);
}

function generateProceduralCoverStyle(song) {
  const p = song.palette || ['#ff3696', '#ffd22b', '#19c9ff'];
  return `conic-gradient(from 30deg, ${p[0]}, ${p[1]}, ${p[2]}, ${p[0]})`;
}

async function fetchSongManifest() {
  const demoList = DEMO_TRACKS.map((t) => ({ ...t }));
  const remoteList = [];
  const syncBadge = $('#sync-status');

  try {
    const resp = await fetch(`${APP_CONFIG.manifestUrl}?t=${Date.now()}`, { cache: 'no-store' });
    if (resp.ok) {
      const data = await resp.json();
      if (Array.isArray(data.tracks)) {
        for (const tr of data.tracks) {
          remoteList.push({
            id: tr.id,
            title: tr.title,
            artist: tr.artist || 'Flow Music Original',
            audio: tr.audio,
            chart: tr.chart || null,
            cover: tr.cover || null,
            bpm: tr.bpm || null,
            duration: tr.duration || null,
            noteCount: tr.noteCount || 0,
            isDemo: false,
          });
        }
      }
      if ('caches' in window) {
        const cache = await caches.open(SONG_CACHE_NAME);
        cache.put(APP_CONFIG.manifestUrl, new Response(JSON.stringify(data), {
          headers: { 'Content-Type': 'application/json' },
        }));
      }
      if (syncBadge) {
        syncBadge.textContent = remoteList.length > 0
          ? `● ${remoteList.length} Repo Songs + ${demoList.length} Demo`
          : `● Connected (Ready to Upload)`;
        syncBadge.classList.add('is-online');
      }
    }
  } catch {
    try {
      if ('caches' in window) {
        const cache = await caches.open(SONG_CACHE_NAME);
        const hit = await cache.match(APP_CONFIG.manifestUrl);
        if (hit) {
          const data = await hit.json();
          for (const tr of data.tracks || []) remoteList.push({ ...tr, isDemo: false });
        }
      }
    } catch {
      // ignore
    }
    if (syncBadge) {
      syncBadge.textContent = '● Offline Mode (Cached)';
      syncBadge.classList.remove('is-online');
    }
  }

  state.songs = [...remoteList, ...demoList];
  renderSongList();
}

function renderSongList() {
  const container = $('#song-list');
  if (!container) return;
  container.innerHTML = '';

  if (state.songs.length === 0) {
    container.innerHTML = '<div class="empty-songs">No songs yet. Upload MP3 files to the <code>songs/</code> folder on GitHub!</div>';
    return;
  }

  for (const song of state.songs) {
    const best = getPersonalBest(song.id, state.nickname);
    const card = document.createElement('article');
    card.className = 'song-card';
    card.dataset.songId = song.id;
    card.dataset.songTitle = song.title;
    if (song.id === state.previewSongId) card.classList.add('is-previewing');

    const coverEl = document.createElement('div');
    coverEl.className = 'song-cover';
    if (song.cover) {
      const img = document.createElement('img');
      img.src = song.cover;
      img.alt = song.title;
      img.loading = 'lazy';
      coverEl.appendChild(img);
    } else {
      coverEl.style.background = generateProceduralCoverStyle(song);
      coverEl.innerHTML = '<span class="vinyl-hole"></span>';
    }

    const info = document.createElement('div');
    info.className = 'song-info';
    const metaBits = [];
    if (song.bpm) metaBits.push(`${song.bpm} BPM`);
    if (song.duration) metaBits.push(formatTime(song.duration));
    if (song.isDemo) metaBits.push('DEMO');
    else if (song.isLocal) metaBits.push('LOCAL');

    info.innerHTML = `
      <div class="song-title">${escapeHtml(song.title)}</div>
      <div class="song-artist">${escapeHtml(song.artist || 'Flow Music')}</div>
      <div class="song-meta">
        ${metaBits.map((m) => `<span class="chip">${escapeHtml(m)}</span>`).join('')}
        ${best ? `<span class="chip chip-best">${escapeHtml(best.grade)} · ${best.accuracy.toFixed(1)}%</span>` : ''}
      </div>
    `;

    const actions = document.createElement('div');
    actions.className = 'song-actions';

    // Preview Play / Stop button
    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = `btn-preview-song ${song.id === state.previewSongId ? 'is-playing' : ''}`;
    prevBtn.textContent = song.id === state.previewLoadingId ? '…' : song.id === state.previewSongId ? '■' : '▶';
    prevBtn.title = song.id === state.previewSongId ? 'Stop preview' : 'Preview song';
    prevBtn.setAttribute('aria-label', `${song.id === state.previewSongId ? 'Stop preview' : 'Preview'} ${song.title}`);
    prevBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleSongPreview(song);
    });

    const lbBtn = document.createElement('button');
    lbBtn.type = 'button';
    lbBtn.className = 'btn-icon-mini';
    lbBtn.title = 'Leaderboard';
    lbBtn.setAttribute('aria-label', `Leaderboard ${song.title}`);
    lbBtn.textContent = '🏆';
    lbBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openLeaderboard(song.id);
    });

    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = 'btn-play-song';
    playBtn.textContent = 'PLAY';
    playBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      startSong(song);
    });

    actions.append(prevBtn, lbBtn, playBtn);
    card.append(coverEl, info, actions);
    card.addEventListener('click', () => startSong(song));
    container.appendChild(card);
  }
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function setLoading(show, text = 'Setting up the stage...') {
  const el = $('#loading-overlay');
  if (!el) return;
  el.hidden = !show;
  const label = $('#loading-text');
  if (label) label.textContent = text;
}

async function resolveSongData(song) {
  if (song.isDemo) {
    return loadDemoTrack(song.id);
  }
  if (song.isLocal && song.localBuffer && song.localChart) {
    return { buffer: song.localBuffer, chart: song.localChart };
  }

  setLoading(true, `Loading "${song.title}"...`);
  const buffer = await audio.loadUrlBuffer(song.audio, song.id);

  // Version chart cache key by noteCount + v3 tag so updated beatmaps always refresh immediately
  let chart = null;
  if (song.chart) {
    const chartUrl = `${song.chart}?v=3-${song.noteCount || 0}`;
    try {
      let resp = null;
      if ('caches' in window) {
        const cache = await caches.open(SONG_CACHE_NAME);
        resp = await cache.match(chartUrl);
        if (!resp) {
          const fresh = await fetch(chartUrl);
          if (fresh.ok) {
            await cache.put(chartUrl, fresh.clone());
            resp = fresh;
          }
        }
      } else {
        const fresh = await fetch(chartUrl);
        if (fresh.ok) resp = fresh;
      }
      if (resp) chart = await resp.json();
    } catch {
      chart = null;
    }
  }

  if (!chart || !Array.isArray(chart.notes) || chart.notes.length === 0) {
    setLoading(true, `Analyzing 4-key beats for "${song.title}"...`);
    await new Promise((r) => setTimeout(r, 20));
    chart = analyzeAudioBuffer(buffer, song.bpm || null);
  }

  return { buffer, chart };
}

function updateVinylCover(song) {
  const label = $('#vinyl-cover');
  if (!label) return;
  if (song?.cover) {
    label.style.backgroundImage = `url("${song.cover}")`;
    label.style.backgroundSize = 'cover';
    label.style.backgroundPosition = 'center';
  } else {
    label.style.backgroundImage = generateProceduralCoverStyle(song || {});
    label.style.backgroundSize = 'cover';
  }
}

async function startSong(song) {
  stopSongPreview(false);
  audio.ensureContext();
  applyAudioSettings();

  try {
    setLoading(true, `Preparing "${song.title}"...`);
    const { buffer, chart } = await resolveSongData(song);
    setLoading(false);

    state.activeSong = song;
    state.activeBuffer = buffer;
    state.activeChart = chart;
    state.songDuration = buffer.duration;

    state.notes = chart.notes
      .map((n, idx) => ({ id: idx, t: Number(n.t), lane: Number(n.lane), judged: false }))
      .sort((a, b) => (a.t !== b.t ? a.t - b.t : a.lane - b.lane));

    resetRunStats();
    updateVinylCover(song);

    $('#hud-title').textContent = song.title;
    $('#hud-score').textContent = '0';
    $('#hud-duration').textContent = `0:00 / ${formatTime(buffer.duration)}`;
    $('#hud-progress').style.width = '0%';
    clearJudgmentPopup();

    setScreen('play');
    $('#vinyl-disc').classList.add('is-spinning');
    $('#tonearm').classList.add('is-playing');

    audio.start(buffer, APP_CONFIG.leadInSec);
    state.isPlaying = true;
    state.isPaused = false;
    state.lastFrameTime = performance.now();
    cancelAnimationFrame(state.rafId);
    state.rafId = requestAnimationFrame(gameLoop);
  } catch (err) {
    setLoading(false);
    showToast(`Failed to load song: ${err.message}`, 3200);
    console.error(err);
  }
}

function resetRunStats() {
  state.score = 0;
  state.combo = 0;
  state.maxCombo = 0;
  state.counts = { perfect: 0, great: 0, good: 0, miss: 0 };
  state.totalWeighted = 0;
  state.judgedCount = 0;
  state.activePointers.clear();
  for (let i = 0; i < 4; i++) {
    renderer?.setLanePressed(i, false);
    const btn = $(`.arcade-btn[data-lane="${i}"]`);
    btn?.classList.remove('is-pressed');
  }
}

function clearJudgmentPopup() {
  const wrap = $('#judgment-stage');
  if (!wrap) return;
  wrap.classList.remove('is-pop');
  $('#judgment-word').textContent = '';
  $('#judgment-combo').textContent = '';
}

function showJudgmentPopup(kind) {
  const j = JUDGMENTS[kind];
  const wrap = $('#judgment-stage');
  const word = $('#judgment-word');
  const comboEl = $('#judgment-combo');
  if (!wrap || !word || !comboEl) return;

  word.textContent = j.label;
  word.dataset.kind = kind;
  word.style.color = j.color;
  word.style.textShadow = `0 3px 0 ${j.stroke}, 0 0 22px ${j.glow}`;

  comboEl.textContent = state.combo >= 2 ? `${state.combo} COMBO` : '';

  wrap.classList.remove('is-pop');
  void wrap.offsetWidth;
  wrap.classList.add('is-pop');

  clearTimeout(state.judgmentTimer);
  state.judgmentTimer = setTimeout(() => {
    wrap.classList.remove('is-pop');
  }, 560);
}

function applyJudgment(note, kind) {
  if (note.judged) return;
  note.judged = true;

  const j = JUDGMENTS[kind];
  state.counts[kind] += 1;
  state.totalWeighted += j.weight;
  state.judgedCount += 1;

  if (kind === 'miss') {
    state.combo = 0;
  } else {
    state.combo += 1;
    if (state.combo > state.maxCombo) state.maxCombo = state.combo;
    const comboBonus = Math.min(1.5, 1 + Math.floor(state.combo / 15) * 0.08);
    state.score += Math.round(j.score * comboBonus);
  }

  $('#hud-score').textContent = state.score.toLocaleString('en-US');
  showJudgmentPopup(kind);
  renderer?.triggerHit(note.lane, kind);
  audio.playHitFeedback(kind);
}

function handleLaneDown(lane) {
  renderer?.setLanePressed(lane, true);
  const btn = $(`.arcade-btn[data-lane="${lane}"]`);
  btn?.classList.add('is-pressed');

  if (!state.isPlaying || state.isPaused) return;

  const songTime = audio.getSongTime() - state.settings.offsetMs / 1000;
  let bestNote = null;
  let bestAbs = Infinity;

  for (let i = 0; i < state.notes.length; i++) {
    const n = state.notes[i];
    if (n.judged || n.lane !== lane) continue;
    const diffMs = (n.t - songTime) * 1000;
    if (diffMs > TIMING.miss) break;
    const abs = Math.abs(diffMs);
    if (abs <= TIMING.miss && abs < bestAbs) {
      bestAbs = abs;
      bestNote = n;
    }
  }

  if (!bestNote) {
    renderer?.laneFlash && (renderer.laneFlash[lane] = Math.max(renderer.laneFlash[lane], 0.3));
    return;
  }

  if (bestAbs <= TIMING.perfect) applyJudgment(bestNote, 'perfect');
  else if (bestAbs <= TIMING.great) applyJudgment(bestNote, 'great');
  else if (bestAbs <= TIMING.good) applyJudgment(bestNote, 'good');
  else applyJudgment(bestNote, 'miss');
}

function handleLaneUp(lane) {
  renderer?.setLanePressed(lane, false);
  const btn = $(`.arcade-btn[data-lane="${lane}"]`);
  btn?.classList.remove('is-pressed');
}

function gameLoop(now) {
  if (!state.isPlaying) return;
  const dt = Math.min(0.05, Math.max(0.001, (now - state.lastFrameTime) / 1000));
  state.lastFrameTime = now;

  if (!state.isPaused) {
    const rawTime = audio.getSongTime();
    const songTime = rawTime - state.settings.offsetMs / 1000;

    for (let i = 0; i < state.notes.length; i++) {
      const n = state.notes[i];
      if (n.judged) continue;
      const lateMs = (songTime - n.t) * 1000;
      if (lateMs > TIMING.miss) {
        applyJudgment(n, 'miss');
      } else if (lateMs < -TIMING.miss) {
        break;
      }
    }

    const clampedT = Math.max(0, Math.min(state.songDuration, rawTime));
    $('#hud-duration').textContent = `${formatTime(clampedT)} / ${formatTime(state.songDuration)}`;
    const pct = state.songDuration > 0 ? (clampedT / state.songDuration) * 100 : 0;
    $('#hud-progress').style.width = `${pct.toFixed(1)}%`;

    renderer?.render(dt, {
      songTime,
      speed: state.settings.speed,
      bpm: state.activeChart?.bpm || 120,
      notes: state.notes,
      nextCheckActive: true,
    });

    const lastNoteTime = state.notes.length ? state.notes[state.notes.length - 1].t : 0;
    const endTrigger = Math.max(state.songDuration, lastNoteTime + 0.5) + 0.85;
    if (rawTime >= endTrigger) {
      finishSong();
      return;
    }
  }

  state.rafId = requestAnimationFrame(gameLoop);
}

function finishSong() {
  state.isPlaying = false;
  state.isPaused = false;
  cancelAnimationFrame(state.rafId);
  audio.stop();

  $('#vinyl-disc').classList.remove('is-spinning');
  $('#tonearm').classList.remove('is-playing');

  for (const n of state.notes) {
    if (!n.judged) applyJudgment(n, 'miss');
  }

  const totalNotes = state.notes.length;
  const accuracy = totalNotes > 0 ? (state.totalWeighted / totalNotes) * 100 : 100;
  const grade = computeGrade(accuracy, state.counts);
  const isPure = grade.code === 'SSS+';

  const resultRecord = recordScore(state.activeSong.id, {
    nickname: state.nickname || 'Player',
    score: state.score,
    accuracy,
    grade: grade.code,
    isPure,
    maxCombo: state.maxCombo,
    counts: state.counts,
    speed: state.settings.speed,
  });

  const gradeEl = $('#result-grade');
  gradeEl.textContent = grade.code;
  gradeEl.dataset.tier = grade.tier;
  $('#result-grade-label').textContent = grade.label;
  $('#result-song-title').textContent = state.activeSong.title;
  $('#result-score').textContent = state.score.toLocaleString('en-US');
  $('#result-accuracy').textContent = `${accuracy.toFixed(2)}%`;
  $('#result-combo').textContent = `${state.maxCombo}`;
  $('#result-rank').textContent = `#${resultRecord.rank} / ${resultRecord.totalEntries}`;
  $('#result-new-best').hidden = !resultRecord.isNewBest;

  $('#res-perfect').textContent = state.counts.perfect;
  $('#res-great').textContent = state.counts.great;
  $('#res-good').textContent = state.counts.good;
  $('#res-miss').textContent = state.counts.miss;

  renderMiniLeaderboard('#result-mini-board', resultRecord.board.slice(0, 5), resultRecord.entry.id);
  renderSongList();

  const dlg = $('#result-dialog');
  if (!dlg.open) dlg.showModal();
}

function renderMiniLeaderboard(selector, entries, highlightId = null) {
  const el = $(selector);
  if (!el) return;
  if (!entries.length) {
    el.innerHTML = '<div class="lb-empty">No scores yet. Be the first #1!</div>';
    return;
  }
  el.innerHTML = entries
    .map((e, i) => `
      <div class="lb-row ${e.id === highlightId ? 'is-me' : ''}">
        <span class="lb-pos">#${i + 1}</span>
        <span class="lb-name">${escapeHtml(e.nickname)}</span>
        <span class="lb-grade ${e.isPure ? 'is-pure' : ''}">${escapeHtml(e.grade)}</span>
        <span class="lb-acc">${e.accuracy.toFixed(2)}%</span>
        <span class="lb-score">${e.score.toLocaleString('en-US')}</span>
      </div>
    `)
    .join('');
}

function pauseGame() {
  if (!state.isPlaying || state.isPaused) return;
  state.isPaused = true;
  audio.pause();
  $('#vinyl-disc').classList.remove('is-spinning');
  $('#tonearm').classList.remove('is-playing');
  const dlg = $('#pause-dialog');
  if (!dlg.open) dlg.showModal();
}

function resumeGame() {
  const dlg = $('#pause-dialog');
  if (dlg.open) dlg.close();
  if (!state.isPlaying || !state.isPaused) return;
  audio.resume();
  state.isPaused = false;
  state.lastFrameTime = performance.now();
  $('#vinyl-disc').classList.add('is-spinning');
  $('#tonearm').classList.add('is-playing');
}

function exitToSongSelect() {
  state.isPlaying = false;
  state.isPaused = false;
  cancelAnimationFrame(state.rafId);
  audio.stop();
  $('#vinyl-disc').classList.remove('is-spinning');
  $('#tonearm').classList.remove('is-playing');
  for (const d of $$('dialog[open]')) d.close();
  setScreen('songs');
  renderSongList();
}

async function openLeaderboard(songId) {
  state.leaderboardSongId = songId;
  const song = state.songs.find((s) => s.id === songId);
  $('#lb-song-title').textContent = song ? song.title : 'Leaderboard';
  renderLeaderboardModal();
  const dlg = $('#leaderboard-dialog');
  if (!dlg.open) dlg.showModal();
}

function renderLeaderboardModal() {
  const isLocal = state.leaderboardTab === 'local';
  $('#lb-tab-local').classList.toggle('is-active', isLocal);
  $('#lb-tab-global').classList.toggle('is-active', !isLocal);
  const body = $('#lb-modal-list');

  if (isLocal) {
    const entries = getLeaderboard(state.leaderboardSongId);
    renderMiniLeaderboard('#lb-modal-list', entries);
  } else {
    if (!CloudLeaderboardAdapter.enabled) {
      body.innerHTML = `
        <div class="lb-cloud-note">
          <strong>Global Leaderboard (v2 Ready)</strong>
          <p>Scores are currently stored locally on this device for instant, offline-ready play. It can connect directly to <b>Supabase / Firebase</b> later with no UI redesign!</p>
        </div>
      `;
    }
  }
}

async function handleLocalAudioUpload(file) {
  if (!file) return;
  stopSongPreview();
  try {
    setLoading(true, `Reading "${file.name}"...`);
    const buffer = await audio.decodeFile(file);
    const bpmMatch = file.name.match(/(?:_|-\s*|\s)(\d{2,3})\s*bpm/i);
    const lockedBpm = bpmMatch ? Math.min(220, Math.max(60, Number(bpmMatch[1]))) : null;
    setLoading(true, `Detecting 4-key beats for "${file.name}"...`);
    await new Promise((r) => setTimeout(r, 20));
    const chart = analyzeAudioBuffer(buffer, lockedBpm);
    const cleanTitle = file.name
      .replace(/\.[^.]+$/, '')
      .replace(/(?:_|-\s*|\s)\d{2,3}\s*bpm/gi, '')
      .replace(/[_-]+/g, ' ')
      .trim() || 'Local Track';

    const localSong = {
      id: `local-${cleanTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      title: cleanTitle,
      artist: 'Local File Test',
      bpm: chart.bpm,
      duration: buffer.duration,
      noteCount: chart.notes.length,
      isLocal: true,
      localBuffer: buffer,
      localChart: chart,
      palette: ['#ffd22b', '#ff3696', '#9f3dff'],
    };

    state.songs = [localSong, ...state.songs.filter((s) => s.id !== localSong.id)];
    setLoading(false);
    renderSongList();
    showToast(`Ready! ${cleanTitle} (${chart.bpm} BPM, ${chart.notes.length} notes)`, 2600);
  } catch (err) {
    setLoading(false);
    showToast(`Failed to read audio: ${err.message}`, 3200);
  }
}

function bindEvents() {
  // Nickname screen
  $('#nick-form').addEventListener('submit', (e) => {
    e.preventDefault();
    audio.ensureContext();
    const raw = $('#nick-input').value.trim();
    if (!raw) {
      showToast('Please enter a nickname first!');
      $('#nick-input').focus();
      return;
    }
    state.nickname = setNickname(raw);
    updateNickBadges();
    renderSongList();
    setScreen('songs');
  });

  // Song select controls
  $('#btn-change-nick').addEventListener('click', () => {
    $('#nick-input').value = state.nickname;
    setScreen('nick');
    setTimeout(() => $('#nick-input').focus(), 60);
  });

  $('#btn-open-settings').addEventListener('click', () => {
    $('#setting-hitsound').checked = state.settings.hitsound;
    $('#setting-haptics').checked = state.settings.haptics;
    $('#setting-volume').value = String(Math.round(state.settings.musicVolume * 100));
    $('#setting-volume-val').textContent = `${Math.round(state.settings.musicVolume * 100)}%`;
    updateSpeedDisplays();
    updateOffsetDisplays();
    $('#settings-dialog').showModal();
  });

  $('#btn-refresh-songs').addEventListener('click', async () => {
    stopSongPreview();
    showToast('Checking GitHub for new songs...');
    await fetchSongManifest();
  });

  $('#local-audio-input').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) handleLocalAudioUpload(file);
    e.target.value = '';
  });

  for (const inp of $$('[data-speed-slider]')) {
    inp.addEventListener('input', (e) => {
      state.settings = saveSettings({ speed: Number(e.target.value) });
      updateSpeedDisplays();
    });
  }

  for (const inp of $$('[data-offset-slider]')) {
    inp.addEventListener('input', (e) => {
      state.settings = saveSettings({ offsetMs: Number(e.target.value) });
      updateOffsetDisplays();
    });
  }

  $('#setting-hitsound').addEventListener('change', (e) => {
    state.settings = saveSettings({ hitsound: e.target.checked });
    applyAudioSettings();
  });
  $('#setting-haptics').addEventListener('change', (e) => {
    state.settings = saveSettings({ haptics: e.target.checked });
    applyAudioSettings();
  });
  $('#setting-volume').addEventListener('input', (e) => {
    const pct = Number(e.target.value);
    $('#setting-volume-val').textContent = `${pct}%`;
    state.settings = saveSettings({ musicVolume: pct / 100 });
    applyAudioSettings();
  });

  $('#btn-clear-cache').addEventListener('click', async () => {
    stopSongPreview();
    if ('caches' in window) {
      await caches.delete(SONG_CACHE_NAME);
      audio.bufferCache.clear();
      showToast('Offline song cache cleared.');
    }
  });

  // Gameplay Pause button
  $('#btn-pause').addEventListener('click', pauseGame);
  $('#btn-resume').addEventListener('click', resumeGame);
  $('#btn-pause-retry').addEventListener('click', () => {
    $('#pause-dialog').close();
    if (state.activeSong) startSong(state.activeSong);
  });
  $('#btn-pause-exit').addEventListener('click', exitToSongSelect);

  // Result Dialog buttons: Retry & Try Another Song
  $('#btn-result-retry').addEventListener('click', () => {
    $('#result-dialog').close();
    if (state.activeSong) startSong(state.activeSong);
  });
  $('#btn-result-songs').addEventListener('click', exitToSongSelect);
  $('#btn-result-board').addEventListener('click', () => {
    if (state.activeSong) openLeaderboard(state.activeSong.id);
  });

  // Leaderboard tabs
  $('#lb-tab-local').addEventListener('click', () => {
    state.leaderboardTab = 'local';
    renderLeaderboardModal();
  });
  $('#lb-tab-global').addEventListener('click', () => {
    state.leaderboardTab = 'global';
    renderLeaderboardModal();
  });

  // Multi-touch pointerdown on the 4 bottom arcade buttons
  const touchDeck = $('#touch-deck');
  const laneFromClientX = (clientX) => {
    const r = touchDeck.getBoundingClientRect();
    const rel = Math.max(0, Math.min(0.999, (clientX - r.left) / r.width));
    return Math.floor(rel * 4);
  };

  touchDeck.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const lane = e.target.closest('.arcade-btn')
      ? Number(e.target.closest('.arcade-btn').dataset.lane)
      : laneFromClientX(e.clientX);
    state.activePointers.set(e.pointerId, lane);
    touchDeck.setPointerCapture?.(e.pointerId);
    handleLaneDown(lane);
  });

  const releasePointer = (e) => {
    if (!state.activePointers.has(e.pointerId)) return;
    const lane = state.activePointers.get(e.pointerId);
    state.activePointers.delete(e.pointerId);
    if (![...state.activePointers.values()].includes(lane)) {
      handleLaneUp(lane);
    }
  };
  touchDeck.addEventListener('pointerup', releasePointer);
  touchDeck.addEventListener('pointercancel', releasePointer);

  const stageCanvas = $('#stage-canvas');
  stageCanvas.addEventListener('pointerdown', (e) => {
    if (state.screen !== 'play' || !state.isPlaying || state.isPaused) return;
    const r = stageCanvas.getBoundingClientRect();
    if (e.clientY - r.top < r.height * 0.42) return;
    e.preventDefault();
    const rel = Math.max(0, Math.min(0.999, (e.clientX - r.left) / r.width));
    const lane = Math.floor(rel * 4);
    state.activePointers.set(e.pointerId, lane);
    handleLaneDown(lane);
  });
  stageCanvas.addEventListener('pointerup', releasePointer);
  stageCanvas.addEventListener('pointercancel', releasePointer);

  // Keyboard support
  const keyToLane = new Map();
  for (const l of LANES) {
    for (const k of l.keys) keyToLane.set(k, l.index);
  }
  const heldKeys = new Set();

  window.addEventListener('keydown', (e) => {
    if (state.screen !== 'play') return;
    if (e.code === 'Escape' || e.code === 'KeyP') {
      if (state.isPaused) resumeGame();
      else pauseGame();
      return;
    }
    if (!keyToLane.has(e.code) || heldKeys.has(e.code)) return;
    e.preventDefault();
    heldKeys.add(e.code);
    handleLaneDown(keyToLane.get(e.code));
  });

  window.addEventListener('keyup', (e) => {
    if (!keyToLane.has(e.code)) return;
    heldKeys.delete(e.code);
    handleLaneUp(keyToLane.get(e.code));
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.isPlaying && !state.isPaused) {
      pauseGame();
    }
    if (document.hidden && state.previewSongId) {
      stopSongPreview();
    }
  });

  window.addEventListener('resize', () => renderer?.resize());
  window.addEventListener('orientationchange', () => setTimeout(() => renderer?.resize(), 120));
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

function init() {
  renderer = new StageRenderer($('#stage-canvas'));
  installDialogLightDismissFallback();
  applyAudioSettings();
  updateNickBadges();
  updateSpeedDisplays();
  updateOffsetDisplays();
  bindEvents();
  fetchSongManifest();
  registerServiceWorker();

  setScreen('nick');
  if (state.nickname) {
    $('#nick-input').value = state.nickname;
  }
}

init();
