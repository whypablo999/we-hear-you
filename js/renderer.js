/**
 * We Hear You (WHY) — Perspective 4-Lane Stage Renderer
 * Crisp 60–120fps HTML5 Canvas renderer matching the vintage theater × graffiti art style.
 * Uses true perspective depth mapping so notes rush naturally from the stage horizon to
 * the 4 spring-loaded arcade buttons with comic starburst paint bursts on hit!
 */
import { APP_CONFIG, LANES, STAGE_GEOM } from './config.js';

function easePerspective(p) {
  // Maps linear time progress [0..1] to screen Y depth [0..1] with smooth foreshortening
  return Math.pow(Math.max(0, p), 2.08);
}

export class StageRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: true });
    this.width = 360;
    this.height = 640;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.laneFlash = [0, 0, 0, 0];
    this.lanePressed = [false, false, false, false];
    this.particles = [];
    this.starbursts = [];
    this.beatPulse = 0;
    this.resize();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    this.width = rect.width;
    this.height = rect.height;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(rect.width * this.dpr);
    this.canvas.height = Math.round(rect.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  setLanePressed(lane, pressed) {
    this.lanePressed[lane] = pressed;
  }

  triggerHit(lane, judgment) {
    this.laneFlash[lane] = judgment === 'perfect' ? 1.0 : judgment === 'great' ? 0.85 : 0.65;
    if (judgment === 'miss') return;

    const pt = this.lanePoint(lane, 1.0);
    const l = LANES[lane];
    const scale = judgment === 'perfect' ? 1.15 : judgment === 'great' ? 0.95 : 0.78;

    // Comic starburst flash at the hit line
    this.starbursts.push({
      x: pt.x,
      y: pt.y,
      color: l.color,
      core: judgment === 'perfect' ? '#fff8bd' : l.light,
      radius: (this.width * 0.11) * scale,
      life: 0,
      maxLife: 0.28,
      rot: Math.random() * Math.PI,
      spikes: judgment === 'perfect' ? 11 : 9,
    });

    // Paint droplets burst
    const count = judgment === 'perfect' ? 14 : judgment === 'great' ? 9 : 6;
    for (let i = 0; i < count; i++) {
      const angle = -Math.PI * 0.92 + Math.random() * Math.PI * 0.84;
      const spd = (110 + Math.random() * 220) * scale;
      this.particles.push({
        x: pt.x + (Math.random() - 0.5) * 18,
        y: pt.y,
        vx: Math.cos(angle) * spd,
        vy: Math.sin(angle) * spd - 40,
        size: (3.5 + Math.random() * 5.5) * scale,
        color: i % 3 === 0 ? '#fff6a9' : l.color,
        life: 0,
        maxLife: 0.34 + Math.random() * 0.22,
      });
    }
  }

  laneBoundsAtDepth(d) {
    const yTop = this.height * STAGE_GEOM.yTop;
    const yHit = this.height * STAGE_GEOM.yHit;
    const y = yTop + (yHit - yTop) * d;
    const wNorm = STAGE_GEOM.topWidth + (STAGE_GEOM.bottomWidth - STAGE_GEOM.topWidth) * d;
    const totalW = this.width * wNorm;
    const xLeft = (this.width - totalW) * 0.5;
    return { y, xLeft, totalW, laneW: totalW / 4 };
  }

  lanePoint(lane, d) {
    const b = this.laneBoundsAtDepth(d);
    return { x: b.xLeft + b.laneW * (lane + 0.5), y: b.y, laneW: b.laneW };
  }

  /** Draws one bold comic arrow matching the Nano Banana 3 concept style */
  _drawComicArrow(ctx, x, y, size, laneIdx, glowAlpha = 0) {
    const lane = LANES[laneIdx];
    ctx.save();
    ctx.translate(x, y);
    const angles = [Math.PI, Math.PI * 0.5, -Math.PI * 0.5, 0]; // ← ↓ ↑ →
    ctx.rotate(angles[laneIdx]);

    const s = size * 0.52;
    const pathArrow = () => {
      ctx.beginPath();
      ctx.moveTo(s * 1.05, 0);
      ctx.lineTo(s * 0.08, -s * 0.92);
      ctx.lineTo(s * 0.08, -s * 0.42);
      ctx.lineTo(-s * 1.0, -s * 0.42);
      ctx.lineTo(-s * 1.0, s * 0.42);
      ctx.lineTo(s * 0.08, s * 0.42);
      ctx.lineTo(s * 0.08, s * 0.92);
      ctx.closePath();
    };

    // Subtle ground drop shadow for crisp readability at fast speeds
    ctx.save();
    ctx.translate(0, s * 0.22);
    pathArrow();
    ctx.fillStyle = 'rgba(18, 8, 30, 0.55)';
    ctx.fill();
    ctx.restore();

    if (glowAlpha > 0) {
      ctx.shadowColor = lane.light;
      ctx.shadowBlur = 16 * glowAlpha;
    }

    // Thick comic outer ink border
    pathArrow();
    ctx.fillStyle = lane.color;
    ctx.fill();

    // Inner bright gradient highlight
    const grad = ctx.createLinearGradient(0, -s * 0.85, 0, s * 0.85);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.28, lane.light);
    grad.addColorStop(0.65, lane.color);
    grad.addColorStop(1, lane.dark);
    pathArrow();
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.lineWidth = Math.max(1.8, size * 0.075);
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#180c24';
    ctx.stroke();

    // Thin glossy comic highlight stripe
    ctx.beginPath();
    ctx.moveTo(-s * 0.72, -s * 0.16);
    ctx.lineTo(s * 0.25, -s * 0.16);
    ctx.lineTo(s * 0.25, -s * 0.52);
    ctx.lineWidth = Math.max(1.2, size * 0.055);
    ctx.strokeStyle = 'rgba(255,255,255,0.78)';
    ctx.stroke();

    ctx.restore();
  }

  _drawStarburst(ctx, sb) {
    const t = sb.life / sb.maxLife;
    const easeOut = 1 - Math.pow(1 - t, 3);
    const alpha = 1 - t;
    const outerR = sb.radius * (0.45 + 0.95 * easeOut);
    const innerR = outerR * 0.44;

    ctx.save();
    ctx.translate(sb.x, sb.y);
    ctx.rotate(sb.rot + t * 0.35);
    ctx.globalAlpha = Math.max(0, alpha);

    ctx.beginPath();
    for (let i = 0; i < sb.spikes * 2; i++) {
      const r = i % 2 === 0 ? outerR : innerR;
      const a = (i / (sb.spikes * 2)) * Math.PI * 2;
      if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fillStyle = sb.color;
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#1a0c28';
    ctx.stroke();

    // Bright center core
    ctx.beginPath();
    ctx.arc(0, 0, innerR * 0.7, 0, Math.PI * 2);
    ctx.fillStyle = sb.core;
    ctx.fill();
    ctx.restore();
  }

  render(dt, state) {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    ctx.clearRect(0, 0, w, h);

    const { songTime, speed, bpm, notes, nextCheckActive } = state;
    const travelSec = APP_CONFIG.baseNoteTravelSec / Math.max(1, speed);

    // Beat pulse for subtle stage spotlight life
    if (bpm > 0 && songTime >= 0) {
      const beatPhase = ((songTime * bpm) / 60) % 1;
      this.beatPulse = Math.exp(-beatPhase * 6);
    } else {
      this.beatPulse *= 0.9;
    }

    // Gentle beat-reactive spotlight sheen in back wall
    if (this.beatPulse > 0.04) {
      ctx.save();
      const grad = ctx.createRadialGradient(w * 0.5, h * 0.27, 8, w * 0.5, h * 0.27, w * 0.45);
      grad.addColorStop(0, `rgba(255, 214, 102, ${0.14 * this.beatPulse})`);
      grad.addColorStop(0.55, `rgba(255, 54, 150, ${0.08 * this.beatPulse})`);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, h * 0.14, w, h * 0.24);
      ctx.restore();
    }

    // Draw the 4 perspective colored lanes (slightly translucent so wooden planks peek through
    // and bright comic arrows stay super readable!)
    const topB = this.laneBoundsAtDepth(0);
    const botB = this.laneBoundsAtDepth(1.02);

    ctx.save();
    for (let i = 0; i < 4; i++) {
      const l = LANES[i];
      const tx0 = topB.xLeft + topB.laneW * i;
      const tx1 = tx0 + topB.laneW;
      const bx0 = botB.xLeft + botB.laneW * i;
      const bx1 = bx0 + botB.laneW;

      ctx.beginPath();
      ctx.moveTo(tx0, topB.y);
      ctx.lineTo(tx1, topB.y);
      ctx.lineTo(bx1, botB.y);
      ctx.lineTo(bx0, botB.y);
      ctx.closePath();

      const grad = ctx.createLinearGradient(0, topB.y, 0, botB.y);
      grad.addColorStop(0, l.bgTint.replace('0.34', '0.26'));
      grad.addColorStop(0.55, l.bgTint.replace('0.34', '0.46'));
      grad.addColorStop(1, l.bgTint.replace('0.34', '0.62'));
      ctx.fillStyle = grad;
      ctx.fill();

      // Active key press / hit flash beam
      this.laneFlash[i] = Math.max(0, this.laneFlash[i] - dt * 4.5);
      const beam = Math.max(this.laneFlash[i], this.lanePressed[i] ? 0.45 : 0);
      if (beam > 0.01) {
        const fg = ctx.createLinearGradient(0, topB.y, 0, botB.y);
        fg.addColorStop(0, 'rgba(255,255,255,0)');
        fg.addColorStop(0.5, `rgba(255, 255, 255, ${beam * 0.25})`);
        fg.addColorStop(1, `rgba(255, 245, 190, ${beam * 0.62})`);
        ctx.fillStyle = fg;
        ctx.fill();
      }
    }

    // Crisp comic divider lines between lanes + outer brass rails
    for (let i = 0; i <= 4; i++) {
      const tx = topB.xLeft + topB.laneW * i;
      const bx = botB.xLeft + botB.laneW * i;
      ctx.beginPath();
      ctx.moveTo(tx, topB.y);
      ctx.lineTo(bx, botB.y);
      if (i === 0 || i === 4) {
        ctx.lineWidth = 4.5;
        ctx.strokeStyle = '#1b0f26';
        ctx.stroke();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#f6c85f';
        ctx.stroke();
      } else {
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = 'rgba(24, 12, 34, 0.72)';
        ctx.stroke();
      }
    }

    // Subtle BPM-locked horizontal beat bars moving down the runway
    if (bpm > 0 && nextCheckActive) {
      const beatSec = 60 / bpm;
      const firstBeatIdx = Math.max(0, Math.floor(songTime / beatSec));
      const lastBeatIdx = Math.ceil((songTime + travelSec) / beatSec);
      for (let bi = firstBeatIdx; bi <= lastBeatIdx; bi++) {
        const bt = bi * beatSec;
        const p = 1 - (bt - songTime) / travelSec;
        if (p < 0 || p > 1.01) continue;
        const d = easePerspective(p);
        const lb = this.laneBoundsAtDepth(d);
        const isBar = bi % 4 === 0;
        ctx.beginPath();
        ctx.moveTo(lb.xLeft, lb.y);
        ctx.lineTo(lb.xLeft + lb.totalW, lb.y);
        ctx.lineWidth = isBar ? 1.5 + d * 1.5 : 0.8 + d * 0.8;
        ctx.strokeStyle = isBar
          ? `rgba(255, 248, 210, ${0.22 + d * 0.25})`
          : `rgba(255, 255, 255, ${0.08 + d * 0.14})`;
        ctx.stroke();
      }
    }

    // Glowing brass hit line right above the 4 arcade buttons
    const hitB = this.laneBoundsAtDepth(1.0);
    ctx.beginPath();
    ctx.moveTo(hitB.xLeft - 4, hitB.y);
    ctx.lineTo(hitB.xLeft + hitB.totalW + 4, hitB.y);
    ctx.lineWidth = 8;
    ctx.strokeStyle = 'rgba(20, 10, 28, 0.75)';
    ctx.stroke();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = `rgba(255, 232, 130, ${0.85 + 0.15 * this.beatPulse})`;
    ctx.stroke();

    // Subtle receptor chevrons/targets along hit line for instant visual anchor
    for (let i = 0; i < 4; i++) {
      const rp = this.lanePoint(i, 1.0);
      ctx.save();
      ctx.globalAlpha = this.lanePressed[i] ? 0.92 : 0.42;
      ctx.beginPath();
      ctx.ellipse(rp.x, rp.y, rp.laneW * 0.32, 6.5, 0, 0, Math.PI * 2);
      ctx.fillStyle = this.lanePressed[i] ? '#fff8bd' : LANES[i].color;
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = '#180c24';
      ctx.stroke();
      ctx.restore();
    }

    // Draw incoming 4-key arrows sorted from far (horizon) to near (hit line)
    const visibleNotes = [];
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      if (n.judged) continue;
      const timeUntilHit = n.t - songTime;
      if (timeUntilHit > travelSec) break;
      if (timeUntilHit < -0.22) continue;
      visibleNotes.push(n);
    }

    for (let i = visibleNotes.length - 1; i >= 0; i--) {
      const n = visibleNotes[i];
      const p = 1 - (n.t - songTime) / travelSec;
      const d = easePerspective(p);
      if (p > 1.07) continue;
      const pt = this.lanePoint(n.lane, d);
      const arrowSize = pt.laneW * 0.66;
      const nearHitGlow = p > 0.85 ? (p - 0.85) / 0.15 : 0;
      ctx.save();
      ctx.globalAlpha = Math.min(1, Math.max(0.25, p * 4.5));
      this._drawComicArrow(ctx, pt.x, pt.y, arrowSize, n.lane, nearHitGlow);
      ctx.restore();
    }

    // Update & render comic starburst explosions
    for (let i = this.starbursts.length - 1; i >= 0; i--) {
      const sb = this.starbursts[i];
      sb.life += dt;
      if (sb.life >= sb.maxLife) {
        this.starbursts.splice(i, 1);
      } else {
        this._drawStarburst(ctx, sb);
      }
    }

    // Update & render paint splatter droplets
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 420 * dt;
      const alpha = 1 - p.life / p.maxLife;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (0.4 + 0.6 * alpha), 0, Math.PI * 2);
      ctx.fillStyle = p.color;
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = '#180c24';
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }
}
