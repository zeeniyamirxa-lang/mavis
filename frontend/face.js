/* =====================================================================
   MAVIS Face Engine v0.1
   Pure Canvas 2D, zero dependencies. Runs on a 4 GB laptop today and
   on a Raspberry Pi / kiosk screen later with the exact same code.

   Public API (window.MavisFace):
     const face = new MavisFace(canvas, { idleTimeout: 60 });
     face.setExpression('side_eye', { gaze: 'right', intensity: 'dramatic' });
     face.setGaze('left' | 'up-right' | {x, y} | null);
     face.setIntensity('subtle' | 'normal' | 'dramatic');
     face.act('blink' | 'slow_blink' | 'double_blink' | 'wink' | 'bounce' | 'shake' | 'glitch');
     face.setTalking(true/false);   // simulated mouth movement
     face.setMouthLevel(0..1);      // real audio amplitude (later, from TTS)
     face.apply({ expression, gaze, intensity, micro_action });  // brain JSON contract
     face.notifyActivity();         // wakes her up if she fell asleep
   ===================================================================== */
(function (global) {
  'use strict';

  // ---------- tiny helpers ----------
  const now = () => performance.now() / 1000;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rand = (a, b) => a + Math.random() * (b - a);
  const ease = (x) => x * x * (3 - 2 * x);
  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const rgb = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
  const mixW = (c, f) => [c[0] + (255 - c[0]) * f, c[1] + (255 - c[1]) * f, c[2] + (255 - c[2]) * f];

  function merge(base, over) {
    const out = clone(base);
    (function rec(o, ov) {
      for (const k in ov) {
        if (isObj(ov[k]) && isObj(o[k])) rec(o[k], ov[k]);
        else o[k] = Array.isArray(ov[k]) ? ov[k].slice() : ov[k];
      }
    })(out, over || {});
    return out;
  }

  function lerpDeep(cur, tgt, k) {
    for (const key in tgt) {
      const v = tgt[key];
      if (typeof v === 'number') cur[key] += (v - cur[key]) * k;
      else if (v && typeof v === 'object') lerpDeep(cur[key], v, k);
    }
  }

  // Intensity scales how far an expression departs from neutral.
  const NO_SCALE = new Set(['heart', 'star', 'ring', 'chev', 'a']);
  function scaleFrom(n, e, k, key) {
    if (typeof e === 'number') return NO_SCALE.has(key) ? e : n + (e - n) * k;
    if (Array.isArray(e)) return e.slice();
    const out = {};
    for (const kk in e) out[kk] = scaleFrom(n[kk], e[kk], k, kk);
    return out;
  }

  function roundRect(o, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    o.beginPath();
    o.moveTo(x + r, y);
    o.arcTo(x + w, y, x + w, y + h, r);
    o.arcTo(x + w, y + h, x, y + h, r);
    o.arcTo(x, y + h, x, y, r);
    o.arcTo(x, y, x + w, y, r);
    o.closePath();
  }

  // ---------- face parameters ----------
  // All sizes are fractions of S (the face's reference size).
  // lidT / lidB: how much of the eye the top / bottom lid covers (0..1).
  // lidTA: top-lid tilt in radians, positive = inner corner down (angry).
  const eye = (o) => Object.assign({ hw: 0.075, hh: 0.12, r: 1, dx: 0, dy: 0, lidT: 0, lidTA: 0, lidB: 0, scale: 1 }, o);

  const NEUTRAL = {
    color: [178, 102, 255], // signature MAVIS purple
    glow: 1,
    L: eye({}), R: eye({}),
    heart: 0, star: 0, ring: 0, chev: 0, // icon morph amounts
    browL: { a: 0, y: 0, ang: 0 }, browR: { a: 0, y: 0, ang: 0 },
    mouth: { a: 0, smile: 0.2, open: 0, w: 0.07, skew: 0, wave: 0 },
    tilt: 0, gx: 0, gy: 0, blush: 0, orbit: 0, pulse: 0, zzz: 0, bob: 0, bow: 0,
  };

  // ---------- the expression library ----------
  const EXPRESSIONS = {
    // Everyday
    neutral:   { group: 'Everyday', label: 'Neutral', drift: 0.3, p: {} },
    listening: { group: 'Everyday', label: 'Listening', drift: 0.1,
      p: { color: [197, 140, 255], glow: 1.15, L: { hw: 0.08, hh: 0.13 }, R: { hw: 0.08, hh: 0.13 }, pulse: 1 } },
    thinking:  { group: 'Everyday', label: 'Thinking', drift: 0.12,
      p: { color: [120, 140, 255], gx: 0.6, gy: -0.75, L: { lidT: 0.1, lidB: 0.15 }, R: { lidT: 0.1, lidB: 0.15 },
           orbit: 1, mouth: { a: 0.8, smile: -0.1, w: 0.04, skew: 0.5 } } },
    talking:   { group: 'Everyday', label: 'Talking', drift: 0.15, talk: true,
      p: { L: { lidB: 0.08 }, R: { lidB: 0.08 }, mouth: { a: 1, smile: 0.25 } } },

    // Sarcasm & Sass
    deadpan:   { group: 'Sarcasm & Sass', label: 'Deadpan', drift: 0.04,
      p: { color: [138, 116, 201], glow: 0.75, L: { lidT: 0.5, lidB: 0.1 }, R: { lidT: 0.5, lidB: 0.1 },
           mouth: { a: 1, smile: 0, w: 0.075 } } },
    side_eye:  { group: 'Sarcasm & Sass', label: 'Side-eye', drift: 0.04,
      p: { color: [163, 92, 255], gx: 1.1, gy: 0.05, tilt: -0.03,
           L: { lidT: 0.44, lidB: 0.14 }, R: { lidT: 0.34, lidB: 0.14 },
           browL: { a: 0.9, y: 0.025, ang: 0.12 },
           mouth: { a: 1, smile: -0.1, w: 0.055, skew: -0.5 } } },
    smug:      { group: 'Sarcasm & Sass', label: 'Smug', drift: 0.08, onEnter: ['bounce'],
      p: { color: [192, 86, 255], gx: 0.2, tilt: 0.06,
           L: { lidT: 0.4, lidTA: -0.12, lidB: 0.28 }, R: { lidT: 0.1, lidB: 0.28 },
           browR: { a: 1, y: -0.03, ang: -0.28 },
           mouth: { a: 1, smile: 0.55, w: 0.075, skew: 0.9 } } },
    unimpressed: { group: 'Sarcasm & Sass', label: 'Unimpressed', drift: 0, onEnter: ['double_slow_blink'],
      p: { color: [138, 116, 201], glow: 0.75, gy: 0.1, L: { lidT: 0.46, lidB: 0.05 }, R: { lidT: 0.46, lidB: 0.05 },
           mouth: { a: 1, smile: -0.2, w: 0.065 } } },
    cringe:    { group: 'Sarcasm & Sass', label: 'Cringe', drift: 0.04, noBlink: true, onEnter: ['shake'],
      p: { color: [170, 110, 255], chev: 1, tilt: -0.04, L: { hh: 0.1 }, R: { hh: 0.1 },
           mouth: { a: 1, smile: -0.15, w: 0.09, wave: 1 } } },
    pouty:     { group: 'Sarcasm & Sass', label: 'Pouty', drift: 0.05, onEnter: ['shake'],
      p: { color: [214, 96, 230], gx: -1, gy: -0.15, tilt: 0.08, blush: 0.35,
           L: { lidT: 0.32, lidTA: 0.18, lidB: 0.18 }, R: { lidT: 0.32, lidTA: 0.18, lidB: 0.18 },
           browL: { a: 0.9, y: 0.02, ang: 0.25 }, browR: { a: 0.9, y: 0.02, ang: 0.25 },
           mouth: { a: 1, smile: -0.6, w: 0.035, skew: -0.3 } } },

    // Dramatic morphs
    heart_eyes: { group: 'Dramatic', label: 'Heart eyes', drift: 0.08, onEnter: ['bounce'],
      p: { color: [255, 45, 85], glow: 1.35, heart: 1, mouth: { a: 1, smile: 0.8, open: 0.25, w: 0.07 } } },
    starry:    { group: 'Dramatic', label: 'Starry', drift: 0.08, onEnter: ['bounce'],
      p: { color: [255, 200, 61], glow: 1.35, star: 1, mouth: { a: 1, smile: 0.9, open: 0.4, w: 0.07 } } },
    shocked:   { group: 'Dramatic', label: 'Shocked', drift: 0.03, onEnter: ['glitch'],
      p: { color: [224, 176, 255], glow: 1.3, ring: 1, L: { hh: 0.13 }, R: { hh: 0.13 },
           mouth: { a: 1, smile: 0, open: 1, w: 0.032 } } },
    confused:  { group: 'Dramatic', label: 'Confused', drift: 0.2,
      p: { color: [185, 140, 255], tilt: -0.08, gy: -0.2,
           L: { hw: 0.085, hh: 0.135 }, R: { hw: 0.06, hh: 0.09, lidT: 0.18, lidTA: 0.15 },
           browL: { a: 1, y: -0.035, ang: -0.3 },
           mouth: { a: 1, smile: -0.2, w: 0.055, skew: 0.6, wave: 0.35 } } },
    roasting:  { group: 'Dramatic', label: 'Roasting', drift: 0.04, onEnter: ['shake'],
      p: { color: [255, 130, 20], glow: 1.3,
           L: { lidT: 0.3, lidTA: 0.45, lidB: 0.1 }, R: { lidT: 0.3, lidTA: 0.45, lidB: 0.1 },
           browL: { a: 1, y: 0.03, ang: 0.5 }, browR: { a: 1, y: 0.03, ang: 0.5 },
           mouth: { a: 1, smile: 0.4, w: 0.09, skew: 0.6 } } },

    // Warmth & Idle
    happy:     { group: 'Warmth & Idle', label: 'Happy', drift: 0.12, onEnter: ['bounce'],
      p: { color: [199, 125, 255], glow: 1.15, L: { lidB: 0.58 }, R: { lidB: 0.58 },
           mouth: { a: 1, smile: 1, open: 0.35, w: 0.09 } } },
    soft:      { group: 'Warmth & Idle', label: 'Soft', drift: 0.12,
      p: { color: [125, 175, 255], glow: 0.9, gy: 0.1,
           L: { lidT: 0.2, lidTA: -0.3, lidB: 0.2 }, R: { lidT: 0.2, lidTA: -0.3, lidB: 0.2 },
           mouth: { a: 1, smile: 0.45, w: 0.05 } } },
    flustered: { group: 'Warmth & Idle', label: 'Flustered', drift: 0.6, driftRate: 3,
      p: { color: [255, 122, 217], gx: -0.4, gy: 0.3, blush: 1,
           L: { hh: 0.11, lidB: 0.2 }, R: { hh: 0.11, lidB: 0.2 },
           mouth: { a: 1, smile: 0.1, w: 0.06, wave: 0.8 } } },
    cute:      { group: 'Warmth & Idle', label: 'Cute', drift: 0.12, onEnter: ['bounce'],
      p: { color: [255, 142, 214], glow: 1.15, tilt: 0.06, blush: 0.65, bow: 1,
           L: { lidB: 0.35 }, R: { lidB: 0.35 },
           mouth: { a: 1, smile: 0.75, w: 0.065 } } },
    sleepy:    { group: 'Warmth & Idle', label: 'Sleepy', drift: 0.1, driftRate: 0.4, blinkSlow: true,
      p: { color: [90, 74, 153], glow: 0.55, gy: 0.3, tilt: 0.05, zzz: 1,
           L: { lidT: 0.62, lidTA: -0.1, lidB: 0.05 }, R: { lidT: 0.62, lidTA: -0.1, lidB: 0.05 },
           mouth: { a: 0.6, smile: 0, open: 0.12, w: 0.025 } } },
  };

  const GROUPS = ['Everyday', 'Sarcasm & Sass', 'Dramatic', 'Warmth & Idle'].map((g) => ({
    name: g,
    expressions: Object.keys(EXPRESSIONS).filter((k) => EXPRESSIONS[k].group === g),
  }));

  const INTENSITY = { subtle: 0.55, normal: 1, dramatic: 1.35 };
  const GAZES = {
    left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, up: { x: 0, y: -1 }, down: { x: 0, y: 1 },
    'up-left': { x: -0.8, y: -0.8 }, 'up-right': { x: 0.8, y: -0.8 },
    'down-left': { x: -0.8, y: 0.8 }, 'down-right': { x: 0.8, y: 0.8 },
  };
  const ACTIONS = ['blink', 'slow_blink', 'double_blink', 'wink', 'bounce', 'shake', 'glitch'];
  const ACTION_ALIASES = { subtle_bounce: 'bounce', glitch_flicker: 'glitch' };

  // ---------- the engine ----------
  class MavisFace {
    constructor(canvas, opts = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.off = document.createElement('canvas');
      this.octx = this.off.getContext('2d');

      this.intensity = 'normal';
      this.exprName = 'neutral';
      this.meta = EXPRESSIONS.neutral;
      this.target = clone(NEUTRAL);
      this.cur = clone(NEUTRAL);

      this.gaze = { x: 0, y: 0 };
      this.gazeName = 'auto';
      this.gazeOverride = null;
      this.lookAt = null;
      this._drift = { x: 0, y: 0 };
      this._nextDrift = 0;

      this._blinks = [];
      this._nextBlink = now() + 1.5;
      this.blinkL = 0; this.blinkR = 0;

      this.talking = false; this.exprTalk = false;
      this.talkAmt = 0; this.mouthLevel = 0;
      this._syl = 0; this._sylNext = 0;
      this._extLevel = null; this._extT = -9;

      this._fx = { bounce: -9, shake: -9, glitchUntil: -9, glitchT: -9, slices: [] };
      this._zzz = []; this._zzzNext = 0;

      this.idleTimeout = opts.idleTimeout ?? 60; // seconds; 0 = never sleep
      this.asleep = false;
      this._preSleep = 'neutral';
      this._lastActivity = now();
      this.onChange = null;

      this._resize();
      if (global.ResizeObserver) new ResizeObserver(() => this._resize()).observe(canvas);
      global.addEventListener('resize', () => this._resize());

      this._last = now();
      this._loop = this._loop.bind(this);
      requestAnimationFrame(this._loop);
    }

    // ----- public API -----
    setExpression(name, opts = {}) {
      const def = EXPRESSIONS[name];
      if (!def) { console.warn('[MAVIS] unknown expression:', name); return false; }
      if (opts.intensity && INTENSITY[opts.intensity]) this.intensity = opts.intensity;
      if ('gaze' in opts) this.setGaze(opts.gaze);
      if (!opts._internal) { this._lastActivity = now(); this.asleep = false; }

      const changed = name !== this.exprName;
      this.exprName = name;
      this.meta = def;

      const full = merge(NEUTRAL, def.p);
      this.target = scaleFrom(NEUTRAL, full, INTENSITY[this.intensity], '');
      for (const s of ['L', 'R']) {
        const e = this.target[s];
        e.lidT = clamp(e.lidT, 0, 0.9); e.lidB = clamp(e.lidB, 0, 0.9);
        e.hw = Math.max(e.hw, 0.02); e.hh = Math.max(e.hh, 0.02);
      }
      this.target.glow = Math.max(0.3, this.target.glow);
      this.exprTalk = !!def.talk;
      this._nextDrift = 0;
      if (changed && def.onEnter) def.onEnter.forEach((a) => this.act(a));
      this._emit();
      return true;
    }

    /** Jump straight to the target pose (no transition). */
    snap() {
      this.cur = clone(this.target);
      this._updateGaze(now(), 10);
    }

    setIntensity(level) {
      if (!INTENSITY[level]) return;
      this.intensity = level;
      this.setExpression(this.exprName, { _internal: true });
    }

    setGaze(g) {
      if (g == null || g === 'center' || g === 'auto') { this.gazeOverride = null; this.gazeName = 'auto'; }
      else if (typeof g === 'string' && GAZES[g]) { this.gazeOverride = GAZES[g]; this.gazeName = g; }
      else if (isObj(g)) { this.gazeOverride = { x: +g.x || 0, y: +g.y || 0 }; this.gazeName = 'custom'; }
      this._emit();
    }

    setLookAt(p) { this.lookAt = p ? { x: clamp(p.x, -1.2, 1.2), y: clamp(p.y, -1.2, 1.2) } : null; }

    setTalking(on) { this.talking = !!on; if (on) this.notifyActivity(); this._emit(); }

    setMouthLevel(v) { this._extLevel = clamp(+v || 0, 0, 1); this._extT = now(); }

    act(name) {
      name = ACTION_ALIASES[name] || name;
      const t = now();
      switch (name) {
        case 'blink': this._addBlink(t, 0.16); break;
        case 'slow_blink': this._addBlink(t, 0.7); break;
        case 'double_blink': this._addBlink(t, 0.15); this._addBlink(t + 0.24, 0.15); break;
        case 'double_slow_blink': this._addBlink(t + 0.1, 0.6); this._addBlink(t + 0.85, 0.6); break;
        case 'wink': this._addBlink(t + 0.12, 0.72, 'R', true); break;
        case 'bounce': this._fx.bounce = t; break;
        case 'shake': this._fx.shake = t; break;
        case 'glitch': this._fx.glitchUntil = t + 0.45; break;
        default: console.warn('[MAVIS] unknown action:', name); return false;
      }
      return true;
    }

    /** Apply the brain → face JSON contract from the design doc. */
    apply(c) {
      if (!c) return;
      this.notifyActivity();
      if (c.intensity && INTENSITY[c.intensity]) this.intensity = c.intensity;
      if (c.expression) this.setExpression(c.expression, { gaze: c.gaze ?? null });
      else if ('gaze' in c) this.setGaze(c.gaze);
      if (c.micro_action) this.act(c.micro_action);
    }

    notifyActivity() {
      this._lastActivity = now();
      if (this.asleep) this._wake();
    }

    state() {
      return { expression: this.exprName, intensity: this.intensity, gaze: this.gazeName,
               talking: this.talking || this.exprTalk, asleep: this.asleep };
    }

    // ----- internals -----
    _emit() { if (this.onChange) this.onChange(this.state()); }

    _sleep() {
      this._preSleep = this.exprName === 'sleepy' ? 'neutral' : this.exprName;
      this.asleep = true;
      this.setExpression('sleepy', { _internal: true });
    }

    _wake() {
      this.asleep = false;
      this.setExpression(this._preSleep || 'neutral', { _internal: true });
      this.act('double_blink');
      this.act('bounce');
    }

    _resize() {
      const dpr = Math.min(global.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
      const h = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = this.off.width = w;
        this.canvas.height = this.off.height = h;
      }
    }

    _addBlink(start, dur, eye = 'both', hold = false) {
      this._blinks.push({ start, dur, eye, hold });
    }

    _loop() {
      const t = now();
      const dt = clamp(t - this._last, 0, 0.05);
      this._last = t;

      if (this.idleTimeout > 0 && !this.asleep && !(this.talking || this.exprTalk) &&
          t - this._lastActivity > this.idleTimeout) this._sleep();

      this._updateBlink(t);
      this._updateTalk(t, dt);
      this._updateGaze(t, dt);
      lerpDeep(this.cur, this.target, 1 - Math.exp(-dt * 13));
      this._render(t);
      requestAnimationFrame(this._loop);
    }

    _updateBlink(t) {
      const m = this.meta;
      if (t >= this._nextBlink) {
        if (!m.noBlink) {
          if (m.blinkSlow) this._addBlink(t, 0.6);
          else {
            this._addBlink(t, 0.16);
            if (Math.random() < 0.18) this._addBlink(t + 0.25, 0.15);
          }
        }
        this._nextBlink = t + (m.blinkSlow ? rand(2.5, 5) : rand(2.2, 5.5));
      }
      let L = 0, R = 0;
      this._blinks = this._blinks.filter((b) => t < b.start + b.dur);
      for (const b of this._blinks) {
        if (t < b.start) continue;
        const p = (t - b.start) / b.dur;
        let v;
        if (b.hold) v = p < 0.2 ? ease(p / 0.2) : p < 0.7 ? 1 : 1 - ease((p - 0.7) / 0.3);
        else v = p < 0.45 ? ease(p / 0.45) : 1 - ease((p - 0.45) / 0.55);
        if (b.eye !== 'R') L = Math.max(L, v);
        if (b.eye !== 'L') R = Math.max(R, v);
      }
      this.blinkL = L; this.blinkR = R;
    }

    _updateTalk(t, dt) {
      const active = this.talking || this.exprTalk;
      this.talkAmt += ((active ? 1 : 0) - this.talkAmt) * (1 - Math.exp(-dt * 10));
      let level = 0;
      if (this._extLevel != null && t - this._extT < 0.25) level = this._extLevel;
      else if (active) {
        if (t > this._sylNext) {
          this._syl = Math.random() < 0.15 ? 0 : 0.25 + Math.random() * 0.75;
          this._sylNext = t + 0.07 + Math.random() * 0.12;
        }
        level = this._syl;
      }
      this.mouthLevel += (level - this.mouthLevel) * (1 - Math.exp(-dt * 25));
    }

    _updateGaze(t, dt) {
      let gx, gy;
      if (this.lookAt) { gx = this.lookAt.x; gy = this.lookAt.y; }
      else if (this.gazeOverride) { gx = this.gazeOverride.x; gy = this.gazeOverride.y; }
      else {
        gx = this.target.gx; gy = this.target.gy;
        const amp = this.meta.drift ?? 0.25;
        if (amp > 0) {
          if (t >= this._nextDrift) {
            this._drift = Math.random() < 0.4 ? { x: 0, y: 0 } : { x: rand(-amp, amp), y: rand(-amp, amp) * 0.6 };
            this._nextDrift = t + rand(1.0, 3.2) / (this.meta.driftRate || 1);
          }
          gx += this._drift.x; gy += this._drift.y;
        }
      }
      const k = 1 - Math.exp(-dt * 16);
      this.gaze.x += (clamp(gx, -1.2, 1.2) - this.gaze.x) * k;
      this.gaze.y += (clamp(gy, -1.2, 1.2) - this.gaze.y) * k;
    }

    // ----- drawing -----
    _render(t) {
      const W = this.off.width, H = this.off.height;
      const S = Math.min(W, H * 1.25);
      const o = this.octx, c = this.cur, fx = this._fx;

      o.setTransform(1, 0, 0, 1, 0, 0);
      o.globalAlpha = 1;
      o.clearRect(0, 0, W, H);

      let ox = 0, oy = 0;
      const pb = (t - fx.bounce) / 0.8;
      if (pb >= 0 && pb < 1) oy -= Math.abs(Math.sin(pb * Math.PI * 2.5)) * (1 - pb) * S * 0.035;
      const ps = (t - fx.shake) / 0.5;
      if (ps >= 0 && ps < 1) ox += Math.sin(ps * Math.PI * 9) * (1 - ps) * S * 0.018;
      oy -= Math.abs(Math.sin(t * 3.2)) * S * 0.01 * c.bob;
      oy += Math.sin(t * 1.3) * S * 0.004; // gentle "breathing"

      o.translate(W / 2 + ox, H / 2 + oy);
      o.rotate(c.tilt);

      const col = c.color.map((v) => clamp(v, 0, 255));
      const gxp = this.gaze.x * S * 0.085, gyp = this.gaze.y * S * 0.06;
      const ex = S * 0.17, ey = -S * 0.035;
      const pulse = 1 + Math.sin(t * 4) * 0.035 * c.pulse;
      const persp = this.gaze.x * 0.05;

      this._eye(o, 'L', c.L, -ex + gxp, ey + gyp, this.blinkL, S, t, col, pulse * (1 - persp));
      this._eye(o, 'R', c.R, ex + gxp, ey + gyp, this.blinkR, S, t, col, pulse * (1 + persp));
      const keepNeutralMouth = clamp(Math.max(c.heart, c.star), 0, 1);
      const mouthCol = col.map((v, i) => v + (NEUTRAL.color[i] - v) * keepNeutralMouth);
      this._mouth(o, c, S, mouthCol, gxp * 0.4, gyp * 0.3);
      if (c.blush > 0.01) this._blush(o, c, S, gxp * 0.8, gyp * 0.5);
      if (c.bow > 0.01) this._bow(o, c, S, col, gxp * 0.5, gyp * 0.4);
      if (c.orbit > 0.01) this._orbit(o, c, S, t, col);
      this._zzzDraw(o, c, S, t, col);

      // composite onto the visible canvas with bloom
      const m = this.ctx;
      m.setTransform(1, 0, 0, 1, 0, 0);
      m.globalAlpha = 1;
      m.globalCompositeOperation = 'source-over';
      m.fillStyle = '#000';
      m.fillRect(0, 0, W, H);
      const glowCol = rgb(col, 0.85);
      if (t < fx.glitchUntil) this._glitch(m, W, H, S, t, glowCol, c.glow);
      else {
        m.shadowColor = glowCol;
        m.shadowBlur = S * 0.06 * c.glow;
        m.drawImage(this.off, 0, 0);
        m.shadowBlur = S * 0.018 * c.glow;
        m.drawImage(this.off, 0, 0);
        m.shadowBlur = 0;
      }
    }

    _eye(o, side, e, x0, y0, blink, S, t, col, extraScale) {
      const c = this.cur;
      const sgn = side === 'L' ? 1 : -1; // direction of the inner corner (towards the nose)
      const sc = e.scale * extraScale;
      const hw = Math.max(e.hw * S * sc, 1);
      const hh0 = Math.max(e.hh * S * sc, 1);
      const hh = Math.max(hh0 * (1 - blink * 0.93), S * 0.004);
      const x = x0 + e.dx * S, y = y0 + e.dy * S;
      const icon = Math.max(c.heart, c.star, c.ring, c.chev);
      const baseA = clamp(1 - icon * 1.15, 0, 1);

      // base glowing pill eye with eyelids
      if (baseA > 0.01) {
        o.save();
        o.globalAlpha = baseA;
        const k = 1 - icon * 0.4;
        o.translate(x, y); o.scale(k, k); o.translate(-x, -y);
        const top = y - hh, bot = y + hh, ext = hw * 3;

        const slope = sgn * Math.tan(e.lidTA);
        const ly = top + clamp(e.lidT, 0, 0.95) * 2 * hh;
        o.beginPath();
        o.moveTo(x - ext, ly - ext * slope);
        o.lineTo(x + ext, ly + ext * slope);
        o.lineTo(x + ext, bot + S);
        o.lineTo(x - ext, bot + S);
        o.closePath();
        o.clip();

        if (e.lidB > 0.005) {
          const ry = hh * 1.15, rx = hw * 1.6;
          const cyE = bot - clamp(e.lidB, 0, 0.95) * 2 * hh + ry;
          o.beginPath();
          o.rect(x - ext, top - S, ext * 2, S * 3);
          o.ellipse(x, cyE, rx, ry, 0, 0, Math.PI * 2);
          o.clip('evenodd');
        }

        const g = o.createLinearGradient(0, top, 0, bot);
        g.addColorStop(0, rgb(mixW(col, 0.4)));
        g.addColorStop(1, rgb(col));
        o.fillStyle = g;
        roundRect(o, x - hw, top, hw * 2, hh * 2, e.r * Math.min(hw, hh));
        o.fill();
        o.restore();
      }

      // eyebrow (only shows on expressions that use it)
      const b = c['brow' + side];
      if (b.a > 0.01) {
        o.save();
        o.globalAlpha = clamp(b.a, 0, 1);
        o.strokeStyle = rgb(mixW(col, 0.2));
        o.lineWidth = S * 0.016;
        o.lineCap = 'round';
        const by = y - hh0 + clamp(e.lidT, 0, 0.9) * hh0 * 0.6 - S * 0.05 + b.y * S;
        o.translate(x, by);
        o.rotate(sgn * b.ang);
        o.beginPath();
        o.moveTo(-hw * 0.9, 0);
        o.lineTo(hw * 0.9, 0);
        o.stroke();
        o.restore();
      }

      // icon morphs (hearts, stars, rings, chevrons)
      const R = hh0 * 0.82, bs = 1 - blink * 0.9;
      if (c.heart > 0.01) this._icon(o, 'heart', c.heart, x, y, R, bs, t, col, sgn);
      if (c.star > 0.01) this._icon(o, 'star', c.star, x, y, R, bs, t, col, sgn);
      if (c.ring > 0.01) this._icon(o, 'ring', c.ring, x, y, R, bs, t, col, sgn);
      if (c.chev > 0.01) this._icon(o, 'chev', c.chev, x, y, R, bs, t, col, sgn);
    }

    _icon(o, type, a, x, y, R, bs, t, col, sgn) {
      o.save();
      o.globalAlpha = clamp(a, 0, 1);
      o.translate(x, y);
      const s = 0.4 + 0.6 * clamp(a, 0, 1);
      o.scale(s, s * bs);
      o.fillStyle = o.strokeStyle = rgb(mixW(col, 0.15));
      o.lineJoin = 'round';
      o.lineCap = 'round';

      if (type === 'heart') {
        o.scale(0.96, 0.96);
        o.beginPath();
        o.moveTo(0, R * 0.85);
        o.bezierCurveTo(-R * 1.25, R * 0.05, -R * 1.0, -R * 0.95, 0, -R * 0.4);
        o.bezierCurveTo(R * 1.0, -R * 0.95, R * 1.25, R * 0.05, 0, R * 0.85);
        o.fill();
      } else if (type === 'star') {
        o.beginPath();
        for (let i = 0; i < 10; i++) {
          const ang = -Math.PI / 2 + (i * Math.PI) / 5;
          const rr = i % 2 ? R * 0.48 : R;
          i ? o.lineTo(Math.cos(ang) * rr, Math.sin(ang) * rr) : o.moveTo(Math.cos(ang) * rr, Math.sin(ang) * rr);
        }
        o.closePath();
        o.fill();
        o.lineWidth = R * 0.14;
        o.stroke();
      } else if (type === 'ring') {
        o.lineWidth = R * 0.2;
        o.beginPath();
        o.arc(0, 0, R * 0.78, 0, Math.PI * 2);
        o.stroke();
        o.beginPath();
        o.arc(Math.sin(t * 40) * R * 0.025, Math.cos(t * 37) * R * 0.025, R * 0.17, 0, Math.PI * 2);
        o.fill();
      } else if (type === 'chev') {
        o.lineWidth = R * 0.3;
        o.beginPath();
        o.moveTo(-sgn * R * 0.45, -R * 0.6);
        o.lineTo(sgn * R * 0.45, 0);
        o.lineTo(-sgn * R * 0.45, R * 0.6);
        o.stroke();
      }
      o.restore();
    }

    _mouth(o, c, S, col, dx, dy) {
      const m = c.mouth, ta = this.talkAmt;
      const a = clamp(Math.max(m.a, ta), 0, 1);
      if (a < 0.01) return;
      const open = clamp(m.open * (1 - ta) + (m.open * 0.3 + this.mouthLevel * 0.85) * ta, 0, 1);
      const w = (m.w + (0.07 - m.w) * ta * 0.5) * S;
      const y0 = S * 0.165 + dy, h = S * 0.055;
      const xl = dx - w, xr = dx + w;
      const yl = y0 + m.skew * S * 0.012, yr = y0 - m.skew * S * 0.03;
      const cy = (yl + yr) / 2 + m.smile * h * 0.6;

      o.save();
      o.globalAlpha = a;
      o.strokeStyle = o.fillStyle = rgb(mixW(col, 0.2));
      o.lineWidth = S * 0.013;
      o.lineCap = o.lineJoin = 'round';
      if (m.wave > 0.02 && open < 0.1) {
        const N = 10;
        o.beginPath();
        for (let i = 0; i <= N; i++) {
          const u = i / N;
          const px = (1 - u) * (1 - u) * xl + 2 * (1 - u) * u * dx + u * u * xr;
          const py = (1 - u) * (1 - u) * yl + 2 * (1 - u) * u * cy + u * u * yr;
          const z = i === 0 || i === N ? 0 : (i % 2 ? 1 : -1) * m.wave * S * 0.012;
          i ? o.lineTo(px, py + z) : o.moveTo(px, py + z);
        }
        o.stroke();
      } else if (open < 0.04) {
        o.beginPath();
        o.moveTo(xl, yl);
        o.quadraticCurveTo(dx, cy, xr, yr);
        o.stroke();
      } else {
        const oh = open * h;
        o.beginPath();
        o.moveTo(xl, yl);
        o.quadraticCurveTo(dx, cy - oh * 0.35, xr, yr);
        o.quadraticCurveTo(dx, cy + oh * 1.4, xl, yl);
        o.closePath();
        o.fill();
        o.stroke();
      }
      o.restore();
    }

    _blush(o, c, S, dx = 0, dy = 0) {
      for (const s of [-1, 1]) {
        o.save();
        o.translate(s * S * 0.24 + dx, S * 0.085 + dy);
        o.scale(1, 0.55);
        const g = o.createRadialGradient(0, 0, 0, 0, 0, S * 0.065);
        g.addColorStop(0, `rgba(255,120,190,${0.65 * clamp(c.blush, 0, 1)})`);
        g.addColorStop(1, 'rgba(255,120,190,0)');
        o.fillStyle = g;
        o.beginPath();
        o.arc(0, 0, S * 0.065, 0, Math.PI * 2);
        o.fill();
        o.restore();
      }
    }

    _bow(o, c, S, col, dx = 0, dy = 0) {
      o.save();
      o.globalAlpha = clamp(c.bow, 0, 1);
      o.translate(S * 0.27 + dx, -S * 0.21 + dy);
      o.rotate(0.28);
      const r = S * 0.052;
      o.fillStyle = rgb(mixW(col, 0.22));
      o.strokeStyle = rgb(mixW(col, 0.45));
      o.lineWidth = S * 0.006;
      o.lineJoin = 'round';
      // Left & right ribbon loops
      for (const s of [-1, 1]) {
        o.beginPath();
        o.moveTo(0, 0);
        o.bezierCurveTo(s * r * 1.1, -r * 0.85, s * r * 1.45, r * 0.45, 0, r * 0.15);
        o.closePath();
        o.fill();
        o.stroke();
        // Little trailing ribbon tail
        o.beginPath();
        o.moveTo(s * r * 0.15, r * 0.15);
        o.lineTo(s * r * 0.65, r * 0.95);
        o.lineTo(s * r * 0.22, r * 0.72);
        o.closePath();
        o.fill();
      }
      // Center knot
      o.beginPath();
      o.arc(0, r * 0.06, r * 0.22, 0, Math.PI * 2);
      o.fill();
      o.stroke();
      o.restore();
    }

    _orbit(o, c, S, t, col) {
      const cx = S * 0.34, cy = -S * 0.27;
      o.save();
      o.fillStyle = rgb(mixW(col, 0.3));
      for (let i = 0; i < 3; i++) {
        const ang = t * 3 + i * 2.1;
        o.globalAlpha = clamp(c.orbit, 0, 1) * (0.35 + 0.65 * ((i + 1) / 3));
        o.beginPath();
        o.arc(cx + Math.cos(ang) * S * 0.035, cy + Math.sin(ang) * S * 0.018, S * 0.009, 0, Math.PI * 2);
        o.fill();
      }
      o.restore();
    }

    _zzzDraw(o, c, S, t, col) {
      if (c.zzz > 0.5 && t > this._zzzNext) {
        this._zzz.push({ t0: t, x: rand(-0.01, 0.01) });
        this._zzzNext = t + 1.5;
      }
      this._zzz = this._zzz.filter((z) => t - z.t0 < 3);
      if (!this._zzz.length) return;
      o.save();
      o.fillStyle = rgb(mixW(col, 0.35));
      o.textAlign = 'center';
      for (const z of this._zzz) {
        const p = (t - z.t0) / 3;
        o.globalAlpha = Math.sin(p * Math.PI) * clamp(c.zzz, 0, 1);
        o.font = `600 ${Math.round(S * (0.03 + p * 0.035))}px "Segoe UI", system-ui, sans-serif`;
        o.fillText('z', S * (0.3 + z.x + p * 0.09 + Math.sin(p * 6) * 0.01), -S * (0.2 + p * 0.14));
      }
      o.restore();
    }

    _glitch(m, W, H, S, t, glowCol, glow) {
      const fx = this._fx;
      if (t - fx.glitchT > 0.05 || !fx.slices.length) {
        fx.glitchT = t;
        fx.slices = Array.from({ length: 12 }, () => (Math.random() < 0.5 ? 0 : rand(-1, 1) * S * 0.045));
      }
      const n = fx.slices.length, h = Math.ceil(H / n);
      m.shadowColor = glowCol;
      m.shadowBlur = S * 0.04 * glow;
      for (let i = 0; i < n; i++) m.drawImage(this.off, 0, i * h, W, h, fx.slices[i], i * h, W, h);
      m.shadowBlur = 0;
      m.globalCompositeOperation = 'lighter';
      m.globalAlpha = 0.3;
      m.drawImage(this.off, S * 0.012, 0);
      m.drawImage(this.off, -S * 0.012, 0);
      m.globalAlpha = 1;
      m.globalCompositeOperation = 'source-over';
    }
  }

  MavisFace.EXPRESSIONS = EXPRESSIONS;
  MavisFace.GROUPS = GROUPS;
  MavisFace.GAZES = Object.keys(GAZES);
  MavisFace.ACTIONS = ACTIONS;
  MavisFace.INTENSITIES = Object.keys(INTENSITY);
  global.MavisFace = MavisFace;
})(window);
