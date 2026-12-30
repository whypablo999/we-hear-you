/**
 * We Hear You (WHY) — Zero-Latency Web Audio Engine
 * Uses AudioContext.currentTime as the single clock source for rock-solid sync.
 */
export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.musicGain = null;
    this.sfxGain = null;
    this.source = null;
    this.buffer = null;
    this.bufferStartCtxTime = 0; // ctx.currentTime corresponding to song time 0
    this.pauseSongTime = 0;
    this.isPlaying = false;
    this.isPaused = false;
    this.leadInSec = 1.85;
    this.volume = 0.9;
    this.hitsoundEnabled = false;
    this.hapticsEnabled = true;
    this.hitBuffer = null;
    this.missBuffer = null;
    this.bufferCache = new Map();
  }

  ensureContext() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC({ latencyHint: 'interactive' });
      this.musicGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();
      this.musicGain.gain.value = this.volume;
      this.sfxGain.gain.value = 0.16;
      this.musicGain.connect(this.ctx.destination);
      this.sfxGain.connect(this.ctx.destination);
      this._buildSfxBuffers();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  _buildSfxBuffers() {
    const sr = this.ctx.sampleRate;
    // Crisp tactile rim-tick hitsound (short ~38ms, low latency, punchy)
    const len = Math.floor(sr * 0.042);
    const hit = this.ctx.createBuffer(1, len, sr);
    const hd = hit.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const env = Math.exp(-t * 95);
      hd[i] = (Math.sin(2 * Math.PI * 1050 * t) * 0.55 + Math.sin(2 * Math.PI * 2400 * t) * 0.25) * env;
    }
    this.hitBuffer = hit;

    // Subtle soft thud for miss
    const mLen = Math.floor(sr * 0.055);
    const miss = this.ctx.createBuffer(1, mLen, sr);
    const md = miss.getChannelData(0);
    for (let i = 0; i < mLen; i++) {
      const t = i / sr;
      const env = Math.exp(-t * 60);
      md[i] = Math.sin(2 * Math.PI * (140 - t * 900) * t) * env * 0.35;
    }
    this.missBuffer = miss;
  }

  setVolume(vol) {
    this.volume = vol;
    if (this.musicGain && this.ctx) {
      this.musicGain.gain.setTargetAtTime(vol, this.ctx.currentTime, 0.015);
    }
  }

  setHitsound(enabled) {
    this.hitsoundEnabled = Boolean(enabled);
  }

  setHaptics(enabled) {
    this.hapticsEnabled = Boolean(enabled);
  }

  playHitFeedback(judgment) {
    if (this.hitsoundEnabled && this.ctx && this.ctx.state === 'running') {
      const src = this.ctx.createBufferSource();
      src.buffer = judgment === 'miss' ? this.missBuffer : this.hitBuffer;
      src.playbackRate.value =
        judgment === 'perfect' ? 1.08 :
        judgment === 'great' ? 0.98 :
        judgment === 'good' ? 0.88 : 1.0;
      src.connect(this.sfxGain);
      src.start();
    }
    if (this.hapticsEnabled && judgment !== 'miss' && typeof navigator !== 'undefined' && navigator.vibrate) {
      try {
        navigator.vibrate(judgment === 'perfect' ? 9 : 6);
      } catch {
        // Ignore on unsupported browsers
      }
    }
  }

  async loadUrlBuffer(url, cacheKey) {
    this.ensureContext();
    if (cacheKey && this.bufferCache.has(cacheKey)) {
      return this.bufferCache.get(cacheKey);
    }
    // Use Cache Storage if available so repeat plays feel 100% offline
    let arrayBuf = null;
    if ('caches' in window) {
      try {
        const cache = await caches.open('why-songs-v2');
        const hit = await cache.match(url);
        if (hit) {
          arrayBuf = await hit.arrayBuffer();
        } else {
          const resp = await fetch(url);
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
          await cache.put(url, resp.clone());
          arrayBuf = await resp.arrayBuffer();
        }
      } catch {
        // Fallback to direct fetch
      }
    }
    if (!arrayBuf) {
      const resp = await fetch(url);
      if (!resp.ok) throw new Error(`Gagal memuat lagu (HTTP ${resp.status})`);
      arrayBuf = await resp.arrayBuffer();
    }
    const decoded = await this.ctx.decodeAudioData(arrayBuf);
    if (cacheKey) this.bufferCache.set(cacheKey, decoded);
    return decoded;
  }

  async decodeFile(file) {
    this.ensureContext();
    const arrayBuf = await file.arrayBuffer();
    return this.ctx.decodeAudioData(arrayBuf);
  }

  start(buffer, leadInSec = 1.85) {
    this.stop();
    this.ensureContext();
    this.buffer = buffer;
    this.leadInSec = leadInSec;

    // Schedule song audio cleanly in the future using hardware audio clock
    const now = this.ctx.currentTime + 0.06;
    this.bufferStartCtxTime = now + leadInSec;

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.musicGain);
    src.start(this.bufferStartCtxTime, 0);

    this.source = src;
    this.isPlaying = true;
    this.isPaused = false;
    this.pauseSongTime = -leadInSec;
  }

  getSongTime() {
    if (!this.ctx || !this.isPlaying) return this.pauseSongTime;
    if (this.isPaused) return this.pauseSongTime;
    return this.ctx.currentTime - this.bufferStartCtxTime;
  }

  pause() {
    if (!this.isPlaying || this.isPaused) return;
    this.pauseSongTime = this.getSongTime();
    this._stopSource();
    this.isPaused = true;
  }

  resume() {
    if (!this.isPlaying || !this.isPaused || !this.buffer) return;
    this.ensureContext();
    const now = this.ctx.currentTime + 0.05;
    this.bufferStartCtxTime = now - this.pauseSongTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.buffer;
    src.connect(this.musicGain);
    if (this.pauseSongTime >= 0) {
      if (this.pauseSongTime < this.buffer.duration) {
        src.start(now, this.pauseSongTime);
      }
    } else {
      src.start(now + Math.abs(this.pauseSongTime), 0);
    }
    this.source = src;
    this.isPaused = false;
  }

  stop() {
    this._stopSource();
    this.isPlaying = false;
    this.isPaused = false;
    this.pauseSongTime = 0;
  }

  _stopSource() {
    if (this.source) {
      try {
        this.source.stop();
        this.source.disconnect();
      } catch {
        // Already ended
      }
      this.source = null;
    }
  }
}
