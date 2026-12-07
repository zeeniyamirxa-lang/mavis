/* =====================================================================
   MAVIS Voice Engine v0.1
   Plays natural female speech from /api/tts through a lightweight
   Web Audio API filter (subtle robotic/holographic sheen) and drives
   MavisFace's mouth amplitude in real time.

   Falls back to browser speechSynthesis if the Python server isn't running.
   ===================================================================== */
(function (global) {
  'use strict';

  class MavisVoice {
    constructor(face, opts = {}) {
      this.face = face;
      this.apiBase = opts.apiBase || '';
      this.voice = opts.voice || 'aria';
      this.rate = opts.rate || null;
      this.pitch = opts.pitch || null;
      this.robotic = opts.robotic ?? 0.40; // 0 = pure human, 1 = heavy sci-fi

      this.ctx = null;
      this.analyser = null;
      this.dryGain = null;
      this.wetGain = null;
      this.source = null;
      this.speaking = false;
      this._raf = null;
      this._abort = null;
      this._buf = null;

      this.onStart = opts.onStart || null;
      this.onEnd = opts.onEnd || null;
    }

    _ensureAudio() {
      if (!this.ctx) {
        const AC = global.AudioContext || global.webkitAudioContext;
        this.ctx = new AC();

        // Crisp speaker EQ: trim sub-bass rumble, lift vocal clarity
        this.hp = this.ctx.createBiquadFilter();
        this.hp.type = 'highpass';
        this.hp.frequency.value = 140;

        this.presence = this.ctx.createBiquadFilter();
        this.presence.type = 'peaking';
        this.presence.frequency.value = 2600;
        this.presence.Q.value = 1.1;
        this.presence.gain.value = 3.5;

        this.warmth = this.ctx.createBiquadFilter();
        this.warmth.type = 'lowpass';
        this.warmth.frequency.value = 10000;

        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = 1.0;

        // Dry path
        this.dryGain = this.ctx.createGain();
        this.dryGain.gain.value = 1.0;

        // Subtle metallic / holographic shimmer path (11ms comb + gentle feedback)
        this.delay = this.ctx.createDelay(0.1);
        this.delay.delayTime.value = 0.011;

        this.fb = this.ctx.createGain();
        this.fb.gain.value = 0.32;

        this.shimmerFilter = this.ctx.createBiquadFilter();
        this.shimmerFilter.type = 'bandpass';
        this.shimmerFilter.frequency.value = 1800;
        this.shimmerFilter.Q.value = 0.9;

        this.wetGain = this.ctx.createGain();
        this.wetGain.gain.value = this.robotic * 0.45;

        // Mouth-sync analyser
        this.analyser = this.ctx.createAnalyser();
        this.analyser.fftSize = 256;
        this._buf = new Uint8Array(this.analyser.fftSize);

        // Wire graph: hp -> presence -> warmth -> (dry + wet comb) -> masterGain -> analyser -> speakers
        this.hp.connect(this.presence);
        this.presence.connect(this.warmth);
        this.warmth.connect(this.dryGain);
        this.dryGain.connect(this.masterGain);

        this.warmth.connect(this.delay);
        this.delay.connect(this.shimmerFilter);
        this.shimmerFilter.connect(this.fb);
        this.fb.connect(this.delay);
        this.shimmerFilter.connect(this.wetGain);
        this.wetGain.connect(this.masterGain);

        this.masterGain.connect(this.analyser);
        this.analyser.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') {
        return this.ctx.resume();
      }
      return Promise.resolve();
    }

    setRobotic(amount) {
      this.robotic = Math.max(0, Math.min(1, +amount || 0));
      if (this.wetGain && this.ctx) {
        this.wetGain.gain.setTargetAtTime(this.robotic * 0.45, this.ctx.currentTime, 0.03);
      }
      if (this.presence && this.ctx) {
        this.presence.gain.setTargetAtTime(1.5 + this.robotic * 4.0, this.ctx.currentTime, 0.03);
      }
    }

    setVoice(voiceKey) {
      if (voiceKey) this.voice = voiceKey;
    }

    stop() {
      if (this._abort) {
        this._abort.abort();
        this._abort = null;
      }
      if (this.source) {
        this.source.onended = null;
        try { this.source.stop(); } catch (_) {}
        try { this.source.disconnect(); } catch (_) {}
        this.source = null;
      }
      if (this._playResolve) {
        const res = this._playResolve;
        this._playResolve = null;
        res();
      }
      if (global.speechSynthesis) {
        try { global.speechSynthesis.cancel(); } catch (_) {}
      }
      this._finish();
    }

    /** Shape vocal warmth, crispness, shimmer & volume to match her current expression. */
    applyExpressionShade(expression) {
      if (!this.ctx || !this.warmth) return;
      const shades = {
        soft:        { lp: 3800, pres: 0.5,  shim: 0.45, vol: 0.85 },
        sleepy:      { lp: 2900, pres: 0.0,  shim: 0.40, vol: 0.78 },
        deadpan:     { lp: 6200, pres: 2.0,  shim: 0.65, vol: 0.95 },
        unimpressed: { lp: 6200, pres: 2.0,  shim: 0.65, vol: 0.95 },
        roasting:    { lp: 12000, pres: 5.5, shim: 1.25, vol: 1.08 },
        smug:        { lp: 11000, pres: 4.8, shim: 1.15, vol: 1.04 },
        heart_eyes:  { lp: 14000, pres: 4.5, shim: 0.95, vol: 1.04 },
        happy:       { lp: 14000, pres: 4.5, shim: 0.95, vol: 1.04 },
        starry:      { lp: 14500, pres: 5.0, shim: 1.05, vol: 1.05 },
        cute:        { lp: 13000, pres: 4.2, shim: 0.85, vol: 1.00 },
        shocked:     { lp: 13500, pres: 4.5, shim: 1.45, vol: 1.05 },
        confused:    { lp: 9500,  pres: 3.5, shim: 1.30, vol: 0.98 },
      };
      const s = shades[expression] || { lp: 10000, pres: 3.5, shim: 1.0, vol: 1.0 };
      const now = this.ctx.currentTime;
      this.warmth.frequency.setTargetAtTime(s.lp, now, 0.04);
      this.presence.gain.setTargetAtTime(s.pres * (0.5 + this.robotic * 0.8), now, 0.04);
      this.wetGain.gain.setTargetAtTime(this.robotic * 0.45 * s.shim, now, 0.04);
      this.masterGain.gain.setTargetAtTime(s.vol, now, 0.04);
    }

    async _fetchBuffer(text, opts, signal) {
      const voice = opts.voice || this.voice;
      const expression = opts.expression || (this.face && this.face.exprName) || 'neutral';
      const rate = opts.rate || this.rate;
      const pitch = opts.pitch || this.pitch;

      const res = await fetch(`${this.apiBase}/api/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, voice, expression, rate, pitch }),
        signal,
      });
      if (!res.ok) throw new Error(`TTS HTTP ${res.status}`);
      const arrayBuf = await res.arrayBuffer();
      return this.ctx.decodeAudioData(arrayBuf);
    }

    async speak(text, opts = {}) {
      const clean = (text || '').trim();
      if (!clean) return;
      this.stop();

      this._abort = new AbortController();
      const signal = this._abort.signal;

      try {
        await this._ensureAudio();
        const expr = opts.expression || (this.face && this.face.exprName) || 'neutral';
        this.applyExpressionShade(expr);
        const audioBuf = await this._fetchBuffer(clean, opts, signal);
        if (signal.aborted) return;

        await this._playBuffer(audioBuf);
      } catch (err) {
        if (err.name === 'AbortError') return;
        console.warn('[MAVIS Voice] Server TTS unavailable, using browser fallback:', err.message);
        await this._speakFallback(clean);
      }
    }

    /** Play multiple { text, expression, gaze, intensity, micro_action } beats back-to-back with pre-fetching. */
    async speakSequence(beats, onBeat) {
      const list = (beats || []).filter((b) => b && (b.text || '').trim());
      if (!list.length) return;
      if (list.length === 1) {
        if (onBeat) onBeat(list[0]);
        await this.speak(list[0].text, { expression: list[0].expression });
        return;
      }

      this.stop();
      this._abort = new AbortController();
      const signal = this._abort.signal;

      try {
        await this._ensureAudio();
        // Pre-fetch all beats in parallel so transitions between expressions are instant
        const pending = list.map((b) => this._fetchBuffer(b.text.trim(), { expression: b.expression }, signal));
        for (let i = 0; i < list.length; i++) {
          const audioBuf = await pending[i];
          if (signal.aborted) return;
          this.applyExpressionShade(list[i].expression || 'neutral');
          if (onBeat) onBeat(list[i]);
          await this._playBuffer(audioBuf);
          if (signal.aborted) return;
        }
      } catch (err) {
        if (err.name === 'AbortError') return;
        console.warn('[MAVIS Voice] Sequence TTS fallback:', err.message);
        for (const b of list) {
          if (onBeat) onBeat(b);
          await this._speakFallback(b.text.trim());
        }
      }
    }

    _playBuffer(audioBuf) {
      return new Promise((resolve) => {
        const src = this.ctx.createBufferSource();
        src.buffer = audioBuf;
        src.connect(this.hp);
        this.source = src;
        this._playResolve = resolve;

        this.speaking = true;
        if (this.face) this.face.setTalking(true);
        if (this.onStart) this.onStart();

        this._startMouthSync();

        src.onended = () => {
          if (this.source === src) this.source = null;
          if (this._playResolve === resolve) this._playResolve = null;
          this._finish();
          resolve();
        };
        // Tiny 60ms lead-in prevents the very first syllable from clipping
        src.start(this.ctx.currentTime + 0.06);
      });
    }

    _startMouthSync() {
      cancelAnimationFrame(this._raf);
      const tick = () => {
        if (!this.speaking || !this.analyser) return;
        this.analyser.getByteTimeDomainData(this._buf);
        let sum = 0;
        for (let i = 0; i < this._buf.length; i++) {
          const v = (this._buf[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / this._buf.length);
        // Map typical speech RMS (~0.01..0.22) to 0..1 mouth openness
        const level = Math.max(0, Math.min(1, (rms - 0.01) * 6.5));
        if (this.face) this.face.setMouthLevel(level);
        this._raf = requestAnimationFrame(tick);
      };
      this._raf = requestAnimationFrame(tick);
    }

    _speakFallback(text) {
      return new Promise((resolve) => {
        if (!global.speechSynthesis) {
          resolve();
          return;
        }
        const u = new SpeechSynthesisUtterance(text);
        const voices = global.speechSynthesis.getVoices();
        const female = voices.find((v) => /aria|jenny|zira|samantha|victoria|female|en-us/i.test(v.name));
        if (female) u.voice = female;
        u.pitch = 1.12;
        u.rate = 1.03;

        this.speaking = true;
        if (this.face) this.face.setTalking(true);
        if (this.onStart) this.onStart();

        u.onend = u.onerror = () => {
          this._finish();
          resolve();
        };
        global.speechSynthesis.speak(u);
      });
    }

    _finish() {
      cancelAnimationFrame(this._raf);
      this._raf = null;
      const wasSpeaking = this.speaking;
      this.speaking = false;
      if (this.face) {
        this.face.setMouthLevel(0);
        this.face.setTalking(false);
      }
      if (wasSpeaking && this.onEnd) this.onEnd();
    }
  }

  global.MavisVoice = MavisVoice;
})(window);
