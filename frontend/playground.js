/* MAVIS Face Playground: UI wiring only. All face logic lives in face.js. */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const face = new MavisFace($('face'), { idleTimeout: 60 });
  window.mavis = face; // handy for poking her from the dev console

  const E = MavisFace.EXPRESSIONS;
  const order = MavisFace.GROUPS.flatMap((g) => g.expressions);
  const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p', '0'];
  const keyToExpr = {};
  order.forEach((name, i) => { if (KEYS[i]) keyToExpr[KEYS[i]] = name; });

  // ---------- expression buttons ----------
  const exprButtons = {};
  for (const g of MavisFace.GROUPS) {
    const title = document.createElement('div');
    title.className = 'group-title';
    title.textContent = g.name;
    const wrap = document.createElement('div');
    wrap.className = 'chips';
    for (const name of g.expressions) {
      const b = document.createElement('button');
      const k = KEYS[order.indexOf(name)];
      b.innerHTML = `${E[name].label}${k ? `<span class="key">${k.toUpperCase()}</span>` : ''}`;
      b.onclick = () => face.setExpression(name);
      exprButtons[name] = b;
      wrap.appendChild(b);
    }
    $('expr-groups').append(title, wrap);
  }

  // ---------- gaze pad ----------
  const gazeLayout = ['up-left', 'up', 'up-right', 'left', 'auto', 'right', 'down-left', 'down', 'down-right'];
  const gazeArrows = { 'up-left': '↖', up: '↑', 'up-right': '↗', left: '←', auto: '●', right: '→', 'down-left': '↙', down: '↓', 'down-right': '↘' };
  const gazeButtons = {};
  for (const g of gazeLayout) {
    const b = document.createElement('button');
    b.textContent = gazeArrows[g];
    b.title = g === 'auto' ? 'auto (natural eye drift)' : g;
    b.onclick = () => { $('t-follow').checked = false; face.setLookAt(null); face.setGaze(g); };
    gazeButtons[g] = b;
    $('gaze-pad').appendChild(b);
  }

  // ---------- intensity ----------
  const intButtons = {};
  for (const lvl of MavisFace.INTENSITIES) {
    const b = document.createElement('button');
    b.textContent = lvl;
    b.onclick = () => face.setIntensity(lvl);
    intButtons[lvl] = b;
    $('intensity').appendChild(b);
  }

  // ---------- micro-actions ----------
  for (const a of MavisFace.ACTIONS) {
    const b = document.createElement('button');
    b.textContent = a.replace('_', ' ');
    b.onclick = () => face.act(a);
    $('actions').appendChild(b);
  }

  // ---------- state → UI ----------
  let toastTimer;
  let lastExpr = null;
  face.onChange = (s) => {
    for (const n in exprButtons) exprButtons[n].classList.toggle('active', n === s.expression);
    for (const g in gazeButtons) gazeButtons[g].classList.toggle('active', g === s.gaze);
    for (const l in intButtons) intButtons[l].classList.toggle('active', l === s.intensity);
    $('status').textContent = `${s.expression} · ${s.intensity} · gaze ${s.gaze}${s.asleep ? ' · 💤 asleep' : ''}`;
    if (s.asleep && alwaysListen) updateMicPill('💤 Say "Hey Mavis" to wake');
    if (s.expression !== lastExpr) {
      lastExpr = s.expression;
      const t = $('toast');
      t.textContent = E[s.expression].label;
      t.classList.add('show');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => t.classList.remove('show'), 1200);
    }
  };
  face.setExpression('neutral');

  // URL options, e.g. index.html?expr=heart_eyes&panel=0&blink=0 (handy for kiosk mode & screenshots)
  const q = new URLSearchParams(location.search);
  if (q.get('expr') && E[q.get('expr')]) face.setExpression(q.get('expr'), { intensity: q.get('intensity') || undefined });
  if (q.get('blink') === '0') face._nextBlink = Infinity;
  if (q.get('snap') === '1') face.snap();
  if (q.get('panel') === '0') document.body.classList.add('panel-hidden');

  // ---------- modes ----------
  $('t-talk').onchange = (e) => face.setTalking(e.target.checked);
  $('t-holo').onchange = (e) => $('stage').classList.toggle('holo', e.target.checked);
  $('idle').onchange = (e) => { face.idleTimeout = +e.target.value; face.notifyActivity(); };

  $('t-follow').onchange = (e) => { if (!e.target.checked) face.setLookAt(null); };
  $('stage').addEventListener('mousemove', (e) => {
    if (!$('t-follow').checked) return;
    const r = $('stage').getBoundingClientRect();
    face.setLookAt({ x: ((e.clientX - r.left) / r.width) * 2 - 1, y: ((e.clientY - r.top) / r.height) * 2 - 1 });
    face.notifyActivity();
  });

  // demo mode: random moods, like she's reacting to an invisible conversation
  let demoTimer = null;
  function demoStep() {
    let name;
    do { name = order[(Math.random() * order.length) | 0]; } while (name === face.exprName || name === 'sleepy');
    const contract = { expression: name, intensity: Math.random() < 0.25 ? 'dramatic' : 'normal' };
    if (Math.random() < 0.2) contract.micro_action = ['wink', 'slow_blink', 'bounce'][(Math.random() * 3) | 0];
    face.apply(contract);
  }
  function setDemo(on) {
    $('t-demo').checked = on;
    clearInterval(demoTimer);
    demoTimer = on ? setInterval(demoStep, 2600) : null;
    if (on) demoStep();
  }
  $('t-demo').onchange = (e) => setDemo(e.target.checked);

  // ---------- voice ----------
  const voice = new MavisVoice(face, {
    onStart: () => { $('voice-status').textContent = 'Speaking...'; },
    onEnd: () => {
      $('voice-status').textContent = '';
      if ($('t-talk').checked) face.setTalking(true);
      clearTimeout(relaxTimer);
      relaxTimer = setTimeout(() => {
        if (!busy && !voice.speaking && !isRecording() && !face.asleep) {
          face.setExpression('neutral', { gaze: null });
        }
      }, 450);
    },
  });
  window.mavisVoice = voice;

  $('voice-select').onchange = (e) => voice.setVoice(e.target.value);
  $('robotic').oninput = (e) => {
    const pct = +e.target.value;
    $('robotic-val').textContent = `${pct}%`;
    voice.setRobotic(pct / 100);
  };

  async function speakText(text, expression) {
    const clean = (text || '').trim();
    if (!clean) return;
    $('voice-status').textContent = 'Synthesizing...';
    await voice.speak(clean, { expression: expression || face.exprName });
  }

  $('say-btn').onclick = () => speakText($('say-input').value);
  $('say-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); speakText($('say-input').value); }
  });
  $('reset-brain').onclick = async () => {
    await fetch('/api/brain/reset', { method: 'POST' });
    refreshBrainBadge();
    $('voice-status').textContent = 'Memory wiped.';
  };

  // ---------- live chat + mic ----------
  let lastEmotion = null;
  async function refreshBrainBadge() {
    try {
      const r = await fetch('/api/brain/status');
      if (!r.ok) return;
      const s = await r.json();
      const emo = lastEmotion ? ` · ${lastEmotion.emotion} ${Math.round(lastEmotion.confidence * 100)}%` : '';
      $('brain-badge').textContent = s.mode === 'offline-demo'
        ? 'brain: offline demo (no key)'
        : `brain: ${s.mode} · ${s.stage}${emo}`;
    } catch (_) {}
  }
  refreshBrainBadge();

  let busy = false;
  let relaxTimer = null;
  let chatAbort = null;
  const HOLD_UP_LINES = ['One sec...', 'Hold on...'];

  function interruptMavis() {
    if (chatAbort) {
      chatAbort.abort();
      chatAbort = null;
    }
    voice.stop();
    clearTimeout(relaxTimer);
    busy = false;
    $('voice-status').textContent = '';
  }

  async function sendChat(text) {
    const clean = (text || '').trim();
    if (!clean) return;
    if (busy) interruptMavis();
    busy = true;
    clearTimeout(relaxTimer);
    setDemo(false);
    voice.stop();
    face.setExpression('thinking');
    $('voice-status').textContent = 'Thinking...';

    chatAbort = new AbortController();
    const signal = chatAbort.signal;

    // Only say "One sec..." if thinking/searching actually takes > 4.5 seconds
    let holdUpDone = Promise.resolve();
    const holdUpTimer = setTimeout(() => {
      if (!busy || signal.aborted) return;
      const line = HOLD_UP_LINES[(Math.random() * HOLD_UP_LINES.length) | 0];
      holdUpDone = voice.speak(line, { expression: 'thinking' }).catch(() => {});
    }, 4500);

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: clean }),
        signal,
      });
      clearTimeout(holdUpTimer);
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`);
      if (signal.aborted) return;
      lastEmotion = data.user_emotion || null;
      refreshBrainBadge();
      await holdUpDone;
      if (signal.aborted) return;
      if (voice.speakSequence && Array.isArray(data.beats) && data.beats.length > 0) {
        $('voice-status').textContent = 'Synthesizing...';
        await voice.speakSequence(data.beats, (beat) => {
          face.apply(beat);
        });
      } else {
        face.apply(data);
        if (data.reply) await speakText(data.reply, data.expression);
      }
      // Smoothly relax back to neutral ~0.45s after finishing her reply
      relaxTimer = setTimeout(() => {
        if (!busy && !voice.speaking && !isRecording() && !face.asleep) {
          face.setExpression('neutral', { gaze: null });
        }
      }, 450);
    } catch (err) {
      clearTimeout(holdUpTimer);
      if (err.name === 'AbortError') return;
      $('voice-status').textContent = 'Brain error: ' + err.message;
      face.setExpression('confused');
      relaxTimer = setTimeout(() => { if (!busy) face.setExpression('neutral'); }, 1500);
    } finally {
      clearTimeout(holdUpTimer);
      if (chatAbort && chatAbort.signal === signal) {
        chatAbort = null;
        busy = false;
        if (!isRecording()) scheduleListenResume();
      }
    }
  }

  // ---------- Hands-free always-listen (wakes on "Hey Mavis" when asleep) ----------
  let alwaysListen = $('t-listen').checked;
  let recorder = null;
  let micStream = null;
  let audioCtxMic = null;
  let analyserMic = null;
  let vadBuf = null;
  let vadRaf = null;
  let listenPausedUntil = 0;
  let triggerAlwaysCapture = null;

  function isRecording() {
    return !!(recorder && recorder.state !== 'inactive');
  }

  // Convert recorded WebM blob to 16 kHz mono WAV so Silero VAD can filter noise on the server
  async function toWav16k(blob) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      const ctx = audioCtxMic || new AC();
      const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
      const len = Math.max(1, Math.round(decoded.duration * 16000));
      const off = new OfflineAudioContext(1, len, 16000);
      const src = off.createBufferSource();
      src.buffer = decoded;
      src.connect(off.destination);
      src.start(0);
      const rendered = await off.startRendering();
      const samples = rendered.getChannelData(0);
      const wav = new ArrayBuffer(44 + samples.length * 2);
      const v = new DataView(wav);
      const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
      str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true);
      str(8, 'WAVE'); str(12, 'fmt '); v.setUint32(16, 16, true);
      v.setUint16(20, 1, true); v.setUint16(22, 1, true);
      v.setUint32(24, 16000, true); v.setUint32(28, 32000, true);
      v.setUint16(32, 2, true); v.setUint16(34, 16, true);
      str(36, 'data'); v.setUint32(40, samples.length * 2, true);
      for (let i = 0; i < samples.length; i++) {
        const s = Math.max(-1, Math.min(1, samples[i]));
        v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      }
      return { body: new Blob([wav], { type: 'audio/wav' }), type: 'audio/wav' };
    } catch (_) {
      return { body: blob, type: blob.type || 'audio/webm' };
    }
  }

  function updateMicPill(text, active = false) {
    const btn = $('mic-btn');
    btn.textContent = text || '🎙 Tap to talk';
    btn.classList.toggle('active', !!active);
  }

  function scheduleListenResume() {
    listenPausedUntil = performance.now() + 200;
    if (alwaysListen && face.asleep) updateMicPill('💤 Say "Hey Mavis" to wake');
    else if (alwaysListen) updateMicPill('🎙 Always listening');
    else updateMicPill('🎙 Tap to talk', false);
  }

  function stopAlwaysListen() {
    cancelAnimationFrame(vadRaf);
    vadRaf = null;
    if (isRecording()) {
      try { recorder.stop(); } catch (_) {}
    }
    recorder = null;
    if (micStream) {
      micStream.getTracks().forEach((t) => t.stop());
      micStream = null;
    }
    if (audioCtxMic) {
      audioCtxMic.close().catch(() => {});
      audioCtxMic = null;
    }
    analyserMic = null;
    triggerAlwaysCapture = null;
    updateMicPill('', false);
  }

  async function startAlwaysListen() {
    if (!alwaysListen || micStream) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      $('voice-status').textContent = 'Microphone not supported in this browser';
      return;
    }
    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (err) {
      updateMicPill('Click anywhere to wake mic');
      const wake = () => {
        document.removeEventListener('pointerdown', wake);
        if (alwaysListen) startAlwaysListen();
      };
      document.addEventListener('pointerdown', wake, { once: true });
      return;
    }

    const AC = window.AudioContext || window.webkitAudioContext;
    audioCtxMic = new AC();
    if (audioCtxMic.state === 'suspended') await audioCtxMic.resume().catch(() => {});
    const src = audioCtxMic.createMediaStreamSource(micStream);
    // Focus on human speech band (250Hz..3800Hz) to ditch fan/AC rumble & high-pitch noise
    const hpMic = audioCtxMic.createBiquadFilter();
    hpMic.type = 'highpass';
    hpMic.frequency.value = 220;
    const lpMic = audioCtxMic.createBiquadFilter();
    lpMic.type = 'lowpass';
    lpMic.frequency.value = 3800;
    analyserMic = audioCtxMic.createAnalyser();
    analyserMic.fftSize = 512;
    src.connect(hpMic);
    hpMic.connect(lpMic);
    lpMic.connect(analyserMic);
    vadBuf = new Uint8Array(analyserMic.fftSize);

    updateMicPill(face.asleep ? '💤 Say "Hey Mavis" to wake' : '🎙 Always listening');
    let speechFrames = 0;
    let lastSound = 0;
    let noiseFloor = 0.012; // adapts to current room background noise
    let chunks = [];
    const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';

    const beginCapture = () => {
      if (!micStream || isRecording() || busy || voice.speaking) return;
      chunks = [];
      recorder = new MediaRecorder(micStream, { mimeType: mime });
      recorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };
      recorder.onstop = async () => {
        const blob = new Blob(chunks, { type: mime });
        recorder = null;
        if (!alwaysListen || blob.size < 3500) {
          if (alwaysListen && !busy) scheduleListenResume();
          return;
        }
        updateMicPill('Thinking...', false);
        const requireWake = face.asleep;
        $('voice-status').textContent = requireWake ? 'Checking wake word...' : 'Transcribing...';
        try {
          const payload = await toWav16k(blob);
          if (requireWake) {
            const res = await fetch('/api/wakeword', { method: 'POST', headers: { 'Content-Type': payload.type }, body: payload.body });
            const data = await res.json();
            if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`);
            if (!data.woke) {
              $('voice-status').textContent = '';
              scheduleListenResume();
              return;
            }
            face.notifyActivity();
            if (data.remainder) {
              await sendChat(data.remainder);
            } else {
              await speakText('Yes?', 'listening');
              scheduleListenResume();
            }
            return;
          }
          face.setExpression('thinking');
          const res = await fetch('/api/stt', { method: 'POST', headers: { 'Content-Type': payload.type }, body: payload.body });
          const data = await res.json();
          if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`);
          const text = (data.text || '').trim();
          if (text) {
            await sendChat(text);
          } else {
            $('voice-status').textContent = '';
            face.setExpression('neutral');
            scheduleListenResume();
          }
        } catch (err) {
          $('voice-status').textContent = 'STT error: ' + err.message;
          face.setExpression('confused');
          setTimeout(() => { if (!busy) face.setExpression('neutral'); }, 1500);
          scheduleListenResume();
        }
      };
      recorder.start();
      if (!face.asleep) {
        face.notifyActivity();
        face.setExpression('listening');
      }
      updateMicPill(face.asleep ? '💤 Listening for "Hey Mavis"...' : '🎙 Hearing you...', true);
    };

    let bargeFrames = 0;
    const tickVad = () => {
      if (!alwaysListen || !analyserMic) return;
      const t = performance.now();
      analyserMic.getByteTimeDomainData(vadBuf);
      let sum = 0;
      for (let i = 0; i < vadBuf.length; i++) {
        const v = (vadBuf[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / vadBuf.length);

      // Voice barge-in: speaking normally over her while she talks cuts her off hands-free
      if (voice.speaking) {
        if (rms > 0.045) {
          bargeFrames++;
          if (bargeFrames >= 4) {
            bargeFrames = 0;
            interruptMavis();
            listenPausedUntil = 0;
            lastSound = t;
            beginCapture();
          }
        } else {
          bargeFrames = Math.max(0, bargeFrames - 1);
        }
        vadRaf = requestAnimationFrame(tickVad);
        return;
      }
      bargeFrames = 0;

      if (busy || t < listenPausedUntil) {
        speechFrames = 0;
        vadRaf = requestAnimationFrame(tickVad);
        return;
      }

      // Adaptive threshold: must rise clearly above current room noise floor
      if (!isRecording() && rms < 0.04) {
        noiseFloor = noiseFloor * 0.96 + rms * 0.04;
      }
      const triggerThresh = Math.max(0.032, noiseFloor * 2.4);

      if (rms > triggerThresh) {
        speechFrames++;
        lastSound = t;
        if (!isRecording() && speechFrames >= 3) beginCapture();
      } else {
        speechFrames = 0;
        if (isRecording() && t - lastSound > 420) {
          try { recorder.stop(); } catch (_) {}
        }
      }
      vadRaf = requestAnimationFrame(tickVad);
    };

    triggerAlwaysCapture = () => {
      listenPausedUntil = 0;
      lastSound = performance.now();
      beginCapture();
    };
    vadRaf = requestAnimationFrame(tickVad);
  }

  // Single-turn tap-to-talk (supports barge-in: clicking mic while she's talking cuts her off immediately)
  async function tapToTalk() {
    if (isRecording()) {
      try { recorder.stop(); } catch (_) {}
      return;
    }
    if (busy || voice.speaking) interruptMavis();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      $('voice-status').textContent = 'Microphone not supported in this browser';
      return;
    }
    voice.stop();

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (err) {
      $('voice-status').textContent = 'Mic permission denied';
      return;
    }

    const chunks = [];
    const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
    recorder = new MediaRecorder(stream, { mimeType: mime });
    recorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };

    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = new AC();
    if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
    const src = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    src.connect(analyser);
    const buf = new Uint8Array(analyser.fftSize);

    let speechFrames = 0;
    let heardSpeech = false;
    let lastSound = performance.now();
    const startedAt = lastSound;
    let raf = null;

    const cleanup = () => {
      cancelAnimationFrame(raf);
      stream.getTracks().forEach((t) => t.stop());
      ctx.close().catch(() => {});
    };

    const watch = () => {
      if (!isRecording()) return;
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) {
        const v = (buf[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / buf.length);
      const t = performance.now();
      if (rms > 0.028) {
        speechFrames++;
        if (speechFrames >= 3) heardSpeech = true;
        lastSound = t;
      } else {
        speechFrames = 0;
        if (heardSpeech && t - lastSound > 650) { try { recorder.stop(); } catch (_) {} return; }
        if (!heardSpeech && t - startedAt > 8000) { try { recorder.stop(); } catch (_) {} return; }
      }
      raf = requestAnimationFrame(watch);
    };

    recorder.onstop = async () => {
      cleanup();
      const blob = new Blob(chunks, { type: mime });
      recorder = null;
      updateMicPill('🎙 Tap to talk', false);
      if (!heardSpeech || blob.size < 1200) {
        $('voice-status').textContent = '';
        face.setExpression('neutral');
        return;
      }
      updateMicPill('Thinking...', false);
      $('voice-status').textContent = 'Transcribing...';
      face.setExpression('thinking');
      try {
        const res = await fetch('/api/stt', { method: 'POST', headers: { 'Content-Type': mime }, body: blob });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`);
        const text = (data.text || '').trim();
        if (text) await sendChat(text);
        else { $('voice-status').textContent = ''; face.setExpression('neutral'); }
      } catch (err) {
        $('voice-status').textContent = 'STT error: ' + err.message;
        face.setExpression('confused');
        setTimeout(() => { if (!busy) face.setExpression('neutral'); }, 1500);
      }
    };

    updateMicPill('🎙 Listening... (click to send)', true);
    face.notifyActivity();
    face.setExpression('listening');
    recorder.start();
    raf = requestAnimationFrame(watch);
  }

  $('mic-btn').onclick = () => {
    // Clicking mic while she's speaking/thinking ALWAYS cuts her off (barge-in) in any mode!
    if (busy || voice.speaking) {
      interruptMavis();
      if (alwaysListen && triggerAlwaysCapture) {
        triggerAlwaysCapture();
      } else {
        tapToTalk();
      }
      return;
    }
    if (alwaysListen) {
      if (isRecording()) { try { recorder.stop(); } catch (_) {} }
      else {
        alwaysListen = false;
        $('t-listen').checked = false;
        stopAlwaysListen();
      }
    } else {
      tapToTalk();
    }
  };

  $('t-listen').onchange = () => {
    alwaysListen = $('t-listen').checked;
    if (alwaysListen) startAlwaysListen();
    else stopAlwaysListen();
  };

  if (alwaysListen) startAlwaysListen();

  // ---------- brain JSON tester ----------
  $('json').value = JSON.stringify({
    reply: 'You did WHAT and you want sympathy from me? Bold strategy.',
    expression: 'side_eye',
    gaze: 'right',
    intensity: 'dramatic',
    micro_action: 'slow_blink',
  }, null, 2);

  $('apply-json').onclick = () => {
    $('json-err').textContent = '';
    let c;
    try { c = JSON.parse($('json').value); } catch (err) { $('json-err').textContent = 'Invalid JSON: ' + err.message; return; }
    if (c.expression && !E[c.expression]) { $('json-err').textContent = `Unknown expression "${c.expression}"`; return; }
    setDemo(false);
    face.apply(c);
    if (c.reply) speakText(c.reply, c.expression);
  };

  $('settings-btn').onclick = () => document.body.classList.toggle('panel-hidden');

  // ---------- keyboard ----------
  const arrowGaze = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
  document.addEventListener('keydown', (e) => {
    face.notifyActivity();
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      document.body.classList.toggle('panel-hidden');
      return;
    }
    if (e.target.matches('textarea, input[type=text], select')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();

    if (keyToExpr[k]) { setDemo(false); face.setExpression(keyToExpr[k]); }
    else if (arrowGaze[e.key]) { e.preventDefault(); face.setGaze(arrowGaze[e.key]); }
    else if (k === 'c') face.setGaze(null);
    else if (k === ' ') { e.preventDefault(); $('t-talk').checked = !$('t-talk').checked; face.setTalking($('t-talk').checked); }
    else if (k === 'b') face.act('blink');
    else if (k === 'k') face.act('wink');
    else if (k === 'j') face.act('bounce');
    else if (k === 'g') face.act('glitch');
    else if (k === 'd') setDemo(!$('t-demo').checked);
    else if (k === 'h') document.body.classList.toggle('panel-hidden');
    else if (k === 'f') {
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen().catch(() => {});
    }
  });
  document.addEventListener('pointerdown', () => face.notifyActivity());
  // drop focus after clicks so keyboard shortcuts (esp. Space) don't re-trigger controls
  document.addEventListener('click', (e) => {
    if (e.target.closest('button, input[type=checkbox]')) e.target.closest('button, input').blur();
  });
})();
