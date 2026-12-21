import { APP_CONFIG } from './config.js';

(function () {
  'use strict';

  const { keyToMove: KEYS, emojis: EMOJI, labels: LABELS, resultLabels: WHO, resultHeadlines: HEADLINES, moves: MOVES } = APP_CONFIG.ui;
  const UI = APP_CONFIG.ui;
  const KEY = APP_CONFIG.storage.sessionKey;
  const CAMERA = APP_CONFIG.camera;
  const GAME = APP_CONFIG.game;
  const SOUND = APP_CONFIG.sound;
  const GESTURE_TO_MOVE = CAMERA.gestureToMove;
  const MIN_CONFIDENCE = CAMERA.minConfidence;
  const STABLE_FRAMES = CAMERA.stableFrames;
  const SUBMIT_COOLDOWN_MS = CAMERA.submitCooldownMs;
  const $ = (id) => document.getElementById(id);

  let sid = null;
  let busy = false;
  let mode = (UI.defaultInputMode === 'buttons' || UI.defaultInputMode === 'camera') ? UI.defaultInputMode : 'camera';

  // UI/game state (derived from server state where possible)
  const ui = {
    roundsPlayed: 0,
    score: { human: 0, ai: 0, draw: 0 },
    streak: 0,
    bestStreak: 0,
    matchLength: GAME.defaultMatchRounds,
    matchHistory: [], // { result } for current session/match display
    lastResult: null,
  };

  // Camera / gesture state
  const cam = {
    stream: null,
    running: false,
    starting: false,
    recognizer: null,
    modelLoading: null,
    rafId: null,
    lastVideoTime: -1,
    stableMove: null,
    stableCount: 0,
    lastCandidate: null,
    cooldownUntil: 0,
    drawingUtils: null,
    autoLockDeadline: null,
    autoLockMove: null,
    autoLockArmed: true,
    countdownActive: false,
    countdownTimer: null,
    lastDetectedMove: null,
    lastDetectedScore: 0,
    lastDetectedAt: 0,
  };

  // ---------- Utilities ----------
  function clamp(n, min, max) { return Math.max(min, Math.min(max, n)); }
  function moveLabel(move) { return (EMOJI[move] || '') + ' ' + (LABELS[move] || move || '-'); }
  function setText(id, text) { const el = $(id); if (el) el.textContent = text; }
  function show(id, on) { const el = $(id); if (el) el.classList.toggle('hidden', !on); }

  async function api(path, options) {
    const response = await fetch(path, options);
    if (!response.ok) {
      let detail = 'HTTP ' + response.status;
      try { const j = await response.json(); if (j.detail) detail = typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail); } catch (e) { /* keep default */ }
      const error = new Error(detail);
      error.status = response.status;
      throw error;
    }
    return response.json();
  }

  function stored() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
  function store(value) { try { localStorage.setItem(KEY, value); } catch (e) { /* ignore */ } }
  function say(text) { setText('message', text || ''); }
  function toast(text, kind) {
    const el = $('toast');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'toast' + (kind ? ' ' + kind : '');
    el.classList.toggle('hidden', !text);
  }

  // ---------- Sound (Web Audio, no external assets) ----------
  const SoundFX = (() => {
    let ctx = null;
    let enabled = SOUND.enabledByDefault;
    try {
      const saved = localStorage.getItem(SOUND.storageKey);
      if (saved === 'true') enabled = true;
      if (saved === 'false') enabled = false;
    } catch (e) { /* ignore */ }

    function getCtx() {
      if (!enabled) return null;
      if (!ctx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (Ctx) ctx = new Ctx();
      }
      if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
      return ctx;
    }
    function tone(freq, duration, type, vol, delay) {
      const c = getCtx();
      if (!c) return;
      try {
        const now = c.currentTime + (delay || 0);
        const osc = c.createOscillator();
        const gain = c.createGain();
        osc.type = type || 'sine';
        osc.frequency.setValueAtTime(freq, now);
        const v = clamp((vol == null ? SOUND.volume : vol), 0.01, 0.3);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(v, now + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
        osc.connect(gain); gain.connect(c.destination);
        osc.start(now); osc.stop(now + duration + 0.03);
      } catch (e) { /* ignore audio errors */ }
    }
    function setEnabled(v) {
      enabled = !!v;
      try { localStorage.setItem(SOUND.storageKey, String(enabled)); } catch (e) { /* ignore */ }
      const btn = $('soundToggle');
      if (btn) {
        btn.textContent = enabled ? '🔊 SOUND: ON' : '🔇 SOUND: OFF';
        btn.setAttribute('aria-pressed', String(enabled));
      }
    }
    return {
      enabled: () => enabled,
      toggle() { setEnabled(!enabled); if (enabled) this.tick(); },
      init() { setEnabled(enabled); },
      unlock() { getCtx(); },
      tick() { tone(520, 0.08, 'triangle', 0.08, 0); },
      shoot() { tone(760, 0.1, 'sawtooth', 0.09, 0); tone(1040, 0.14, 'triangle', 0.1, 0.05); },
      lock() { tone(880, 0.06, 'sine', 0.07, 0); },
      win() { tone(523.25, 0.1, 'triangle', 0.1, 0); tone(659.25, 0.1, 'triangle', 0.1, 0.08); tone(783.99, 0.2, 'triangle', 0.11, 0.16); },
      lose() { tone(392, 0.1, 'sawtooth', 0.08, 0); tone(311.13, 0.12, 'sawtooth', 0.08, 0.08); tone(233.08, 0.22, 'sawtooth', 0.09, 0.16); },
      draw() { tone(440, 0.08, 'sine', 0.09, 0); tone(440, 0.1, 'sine', 0.09, 0.1); },
    };
  })();

  // ---------- Session / rendering ----------
  function updateViewerLink() {
    const link = $('viewerLink');
    if (!link) return;
    const href = sid ? ('/viewer?session=' + encodeURIComponent(sid)) : '/viewer';
    link.href = href;
    link.textContent = 'Open prediction view';
  }

  async function copyViewerLink() {
    const href = sid ? (location.origin + '/viewer?session=' + encodeURIComponent(sid)) : (location.origin + '/viewer');
    try {
      await navigator.clipboard.writeText(href);
      setText('copyStatus', 'Viewer link copied.');
    } catch (e) {
      setText('copyStatus', 'Copy failed. Link: ' + href);
    }
  }

  function computeStreak(recentRoundsAsc) {
    // recentRoundsAsc is oldest->newest.
    let streak = 0;
    for (let i = recentRoundsAsc.length - 1; i >= 0; i--) {
      if (recentRoundsAsc[i].result === 'human') streak += 1;
      else break;
    }
    return streak;
  }

  function renderScoreboard(state) {
    const s = state.score || { human: 0, ai: 0, draw: 0 };
    ui.score = { human: s.human || 0, ai: s.ai || 0, draw: s.draw || 0 };
    ui.roundsPlayed = state.rounds_played || 0;
    setText('scoreYou', ui.score.human);
    setText('scoreDraw', ui.score.draw);
    setText('scoreAi', ui.score.ai);
    setText('roundsPlayed', ui.roundsPlayed + ' Rounds Played');
    setText('roundNum', String(ui.roundsPlayed + 1));

    const decisive = ui.score.human + ui.score.ai;
    const rate = decisive ? Math.round((ui.score.ai / decisive) * 100) : 0;
    setText('aiWinRate', rate + '%');
    const bar = $('aiWinRateBar');
    if (bar) bar.style.width = (decisive ? rate : 0) + '%';

    const recent = (state.recent || []).slice(); // oldest->newest
    ui.streak = computeStreak(recent);
    ui.bestStreak = Math.max(ui.bestStreak, ui.streak);
    setText('streakValue', ui.streak);
    const streakMsg = ui.streak > 0
      ? `Current win streak: ${ui.streak}. Best streak: ${ui.bestStreak}.`
      : `Best streak: ${ui.bestStreak}. Win a round to start a streak.`;
    setText('streakDetail', streakMsg);
  }

  function renderHistory(state) {
    const recent = state.recent || [];
    const ribbonLimit = clamp(parseInt(GAME.historyRibbonLimit, 10) || 12, 1, 200);
    const tableLimit = clamp(parseInt(GAME.historyTableLimit, 10) || 12, 1, 200);
    const ribbon = $('historyRibbon');
    const body = $('history');
    setText('historyCount', recent.length);
    if (ribbon) {
      ribbon.textContent = '';
      if (!recent.length) {
        const span = document.createElement('span');
        span.className = 'small';
        span.textContent = 'No rounds played yet.';
        ribbon.appendChild(span);
      } else {
        for (const r of recent.slice(-ribbonLimit).reverse()) {
          const item = document.createElement('div');
          item.className = 'history-item';
          const rnum = document.createElement('div');
          rnum.className = 'r';
          rnum.textContent = 'R' + r.round;
          const m = document.createElement('div');
          m.className = 'm';
          m.textContent = (EMOJI[r.human] || '?') + ' vs ' + (EMOJI[r.ai] || '?');
          const res = document.createElement('div');
          res.className = 'res ' + (r.result || '');
          res.textContent = r.result === 'human' ? 'YOU' : (r.result === 'ai' ? 'AI' : 'DRAW');
          item.append(rnum, m, res);
          ribbon.appendChild(item);
        }
      }
    }
    if (body) {
      body.textContent = '';
      for (const r of recent.slice(-tableLimit).reverse()) {
        const tr = document.createElement('tr');
        for (const text of [r.round, moveLabel(r.human), moveLabel(r.ai), WHO[r.result] || r.result]) {
          const td = document.createElement('td');
          td.textContent = text;
          tr.appendChild(td);
        }
        body.appendChild(tr);
      }
    }
  }

  function renderMatch() {
    const card = $('matchCard');
    if (!card) return;
    if (!GAME.matchEnabled) { card.classList.add('hidden'); return; }
    card.classList.remove('hidden');

    const len = clamp(parseInt(ui.matchLength, 10) || GAME.defaultMatchRounds, 1, 99);
    ui.matchLength = len;
    const played = Math.min(ui.matchHistory.length, len);
    const humanWins = ui.matchHistory.filter((r) => r.result === 'human').length;
    const aiWins = ui.matchHistory.filter((r) => r.result === 'ai').length;
    const draws = ui.matchHistory.filter((r) => r.result === 'draw').length;

    setText('matchStatusPill', `Best of ${len}`);
    setText('matchProgressText', `${played} / ${len} rounds`);
    setText('matchScoreText', `You ${humanWins} - ${aiWins} AI`);
    const seg = $('matchSegments');
    if (seg) {
      seg.textContent = '';
      for (let i = 0; i < len; i++) {
        const d = document.createElement('div');
        const r = ui.matchHistory[i];
        let cls = 'flex-1 h-2.5 rounded-full bg-slate-800 border border-slate-700';
        if (r && r.result === 'human') cls = 'flex-1 h-2.5 rounded-full bg-emerald-400/80 border border-emerald-300/50';
        if (r && r.result === 'ai') cls = 'flex-1 h-2.5 rounded-full bg-pink-400/80 border border-pink-300/50';
        if (r && r.result === 'draw') cls = 'flex-1 h-2.5 rounded-full bg-cyan-300/70 border border-cyan-200/50';
        d.className = cls;
        seg.appendChild(d);
      }
    }

    let summary = `Draws in match: ${draws}.`;
    if (played >= len) {
      if (humanWins > aiWins) summary = `Match complete: You win ${humanWins}-${aiWins}. Press “Reset match” or “New player”.`;
      else if (aiWins > humanWins) summary = `Match complete: AI wins ${aiWins}-${humanWins}. Press “Reset match” or “New player”.`;
      else summary = `Match complete: It is a tie ${humanWins}-${aiWins} (draws ${draws}).`;
    } else {
      summary = `Play rounds to complete the match. Draws in match: ${draws}.`;
    }
    setText('matchSummary', summary);
  }

  function matchComplete() {
    return GAME.matchEnabled && ui.matchHistory.length >= ui.matchLength;
  }

  function renderState(state) {
    setText('sid', state.session_id || '-');
    setText('sidDev', state.session_id || '-');
    updateViewerLink();
    renderScoreboard(state);
    renderHistory(state);
    // Keep local match history length in sync with server round count if session was reloaded.
    // We only trim if server has fewer rounds (new session/restart edge case), not extend.
    const serverRounds = state.rounds_played || 0;
    if (ui.matchHistory.length > serverRounds) ui.matchHistory = ui.matchHistory.slice(-serverRounds);
    const wrap = $('historyLogWrap'); if (wrap && GAME.historyLogMaxHeightPx) wrap.style.maxHeight = String(GAME.historyLogMaxHeightPx) + 'px';
    renderMatch();
  }

  async function renderGlobal() {
    // Optional: not shown in gamified UI, but keep call harmless if needed later.
    try { await api('/api/stats'); } catch (e) { /* ignore */ }
  }

  async function refresh() {
    if (!sid) return;
    const limit = Math.max(parseInt(GAME.historyRibbonLimit, 10) || 12, parseInt(GAME.historyTableLimit, 10) || 12, 10);
    const state = await api('/api/sessions/' + encodeURIComponent(sid) + '?recent=' + encodeURIComponent(String(limit)));
    renderState(state);
  }

  // ---------- Result banner ----------
  function showResultBanner(payload) {
    const { human, ai, result, round } = payload;
    const banner = $('resultBanner');
    if (!banner) return;
    banner.classList.remove('hidden', 'win', 'lose', 'draw');
    banner.classList.add('animate-pop');
    setText('resultHeadline', HEADLINES[result] || WHO[result] || 'Result');
    setText('resultRoundPill', 'ROUND ' + round);
    setText('revealPlayer', moveLabel(human));
    setText('revealAi', moveLabel(ai));
    let detail = 'The AI committed its move before you played. ';
    detail += result === 'human' ? 'You broke the pattern this time.' : (result === 'ai' ? 'The mind reader predicted well.' : 'Same move, same moment.');
    if (ui.streak >= 2 && result === 'human') detail += ` Win streak: ${ui.streak}!`;
    if (GAME.matchEnabled && matchComplete()) detail += ' Match complete.';
    setText('resultDetail', detail);
  }

  // ---------- Game actions ----------
  function setChoicesDisabled(disabled) {
    document.querySelectorAll('.choice').forEach((b) => (b.disabled = disabled));
  }

  function updateLockBadge() {
    const badge = $('aiLockBadge');
    if (!badge) return;
    if (busy || cam.countdownActive) {
      badge.textContent = cam.countdownActive ? '⏳ ROUND IN PROGRESS' : '⏳ RESOLVING ROUND';
      badge.className = 'px-3 py-1.5 rounded-lg bg-amber-500/10 border border-amber-400/60 backdrop-blur-sm text-[10px] sm:text-xs font-bold tracking-wide text-amber-300';
    } else if (matchComplete()) {
      badge.textContent = '🏁 MATCH COMPLETE';
      badge.className = 'px-3 py-1.5 rounded-lg bg-slate-700/40 border border-slate-500/60 backdrop-blur-sm text-[10px] sm:text-xs font-bold tracking-wide text-slate-200';
    } else {
      badge.textContent = '🔒 AI MOVE LOCKED';
      badge.className = 'px-3 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-400/50 backdrop-blur-sm text-[10px] sm:text-xs font-bold tracking-wide text-emerald-300';
    }
  }

  async function newSession() {
    const created = await api('/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ai_kind: $('aiKind').value || 'ensemble' }),
    });
    sid = created.session_id;
    store(sid);
    ui.matchHistory = [];
    ui.streak = 0;
    ui.bestStreak = 0;
    ui.lastResult = null;
    setText('copyStatus', '');
    say('');
    toast('');
    resetBanner();
    await refresh();
    const wrap = $('historyLogWrap'); if (wrap && GAME.historyLogMaxHeightPx) wrap.style.maxHeight = String(GAME.historyLogMaxHeightPx) + 'px';
    renderMatch();
    updateLockBadge();
  }

  function resetBanner() {
    const banner = $('resultBanner');
    if (banner) banner.classList.add('hidden');
    setText('resultHeadline', 'Pick your move.');
    setText('resultRoundPill', 'ROUND -');
    setText('revealPlayer', '❔');
    setText('revealAi', '🤖');
    setText('resultDetail', 'Play a round to start the match.');
  }

  function resetMatch(keepMessage) {
    ui.matchHistory = [];
    const wrap = historyLogWrap; if (wrap && GAME.historyLogMaxHeightPx) wrap.style.maxHeight = String(GAME.historyLogMaxHeightPx) + 'px';
      renderMatch();
    updateLockBadge();
    if (!keepMessage) toast('Match reset. The session and AI memory are still active.', 'good');
  }

  async function play(move, source) {
    if (busy || cam.countdownActive) return;
    if (!MOVES.includes(move)) return;
    if (matchComplete()) {
      toast('Match complete. Reset the match or start a new player.', 'warn');
      return;
    }
    busy = true;
    updateLockBadge();
    setChoicesDisabled(true);
    updateCameraUI();
    say('');
    toast('');
    SoundFX.unlock();
    try {
      let r;
      try {
        r = await api('/api/sessions/' + encodeURIComponent(sid) + '/moves', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ move, source: source || 'button' }),
        });
      } catch (e) {
        if (e.status !== 404) throw e;
        await newSession(); // server lost session
        r = await api('/api/sessions/' + encodeURIComponent(sid) + '/moves', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ move, source: source || 'button' }),
        });
      }

      ui.lastResult = r.result;
      ui.matchHistory.push({ result: r.result, round: r.round });
      if (ui.matchHistory.length > ui.matchLength) ui.matchHistory = ui.matchHistory.slice(-ui.matchLength);

      // Update local streak immediately for banner feedback.
      if (r.result === 'human') ui.streak += 1;
      else ui.streak = 0;
      ui.bestStreak = Math.max(ui.bestStreak, ui.streak);

      if (r.result === 'human') SoundFX.win();
      else if (r.result === 'ai') SoundFX.lose();
      else SoundFX.draw();

      // Show round result in arena.
      setText('manualPlayerIcon', EMOJI[r.human] || '❔');
      setText('manualPlayerLabel', LABELS[r.human] || r.human);
      setText('manualAiIcon', EMOJI[r.ai] || '🤖');
      setText('manualAiLabel', (LABELS[r.ai] || r.ai) + ' (AI)');
      showResultBanner(r);

      if (ui.streak > 0 && ui.streak % GAME.streakCelebrationEvery === 0 && r.result === 'human') {
        toast(`🔥 ${ui.streak}-win streak! The AI is still adapting...`, 'good');
      }

      await refresh();

      if (source === 'camera') {
        cam.cooldownUntil = Date.now() + SUBMIT_COOLDOWN_MS;
        cam.stableMove = null;
        cam.stableCount = 0;
        cam.lastCandidate = null;
        cam.autoLockDeadline = null;
        cam.autoLockMove = null;
        cam.autoLockArmed = false; // require gesture change before next auto-lock
        setCameraDetection(null, 0, 'Move played. Show next sign...');
      }

      // Match complete feedback
      if (matchComplete()) {
        const humanWins = ui.matchHistory.filter((x) => x.result === 'human').length;
        const aiWins = ui.matchHistory.filter((x) => x.result === 'ai').length;
        if (humanWins > aiWins) toast(`Match complete - you win ${humanWins}-${aiWins}!`, 'good');
        else if (aiWins > humanWins) toast(`Match complete - AI wins ${aiWins}-${humanWins}.`, 'warn');
        else toast(`Match complete - tie ${humanWins}-${aiWins}.`, '');
      }
    } catch (e) {
      say('Something went wrong: ' + (e && e.message ? e.message : String(e)));
      SoundFX.draw();
    } finally {
      // Small reveal pause for game feel, but keep UI responsive.
      setTimeout(() => {
        busy = false;
        setChoicesDisabled(false);
        updateLockBadge();
        updateCameraUI();
      }, GAME.revealDurationMs);
    }
  }

  // ---------- Camera ----------
  function updateCameraUI() {
    const startBtn = $('cameraStart');
    const stopBtn = $('cameraStop');
    const roundBtn = $('playRoundBtn');
    const overlay = $('cameraLaunchOverlay');
    const overlayBtn = $('cameraStartOverlay');
    const overlayText = $('cameraLaunchText');

    if (startBtn) {
      startBtn.disabled = cam.starting || cam.running;
      startBtn.textContent = cam.running ? 'Camera on' : (cam.starting ? 'Starting...' : 'Start camera');
    }
    if (stopBtn) stopBtn.disabled = !cam.running && !cam.starting;
    if (roundBtn) {
      const canRound = CAMERA.countdownEnabled && cam.running && !busy && !cam.countdownActive && !matchComplete();
      roundBtn.disabled = !canRound;
      roundBtn.textContent = cam.countdownActive ? 'Countdown...' : 'Play round (Space)';
    }

    if (overlay) {
      const showOverlay = mode === 'camera' && !cam.running;
      overlay.classList.toggle('hidden', !showOverlay);
      if (overlayText) {
        overlayText.textContent = cam.starting
          ? 'Starting camera and loading the hand model...'
          : 'Webcam mode is ready. Start the camera when you want to play with hand gestures.';
      }
      if (overlayBtn) {
        overlayBtn.disabled = cam.starting;
        overlayBtn.textContent = cam.starting ? 'STARTING...' : 'START CAMERA';
      }
    }

    const dot = $('gestureDot');
    if (dot) {
      dot.className = 'w-2.5 h-2.5 rounded-full ' + (cam.running ? 'bg-emerald-400 shadow-[0_0_8px_#00ff9d]' : 'bg-slate-500');
    }
  }

  function setCameraStatus(text) { setText('cameraStatus', text); }
  function setCameraDetection(move, confidence, note) {
    setText('cameraDetected', move ? moveLabel(move) : '-');
    setText('cameraConfidence', Math.round((confidence || 0) * 100) + '%');
    setText('cameraStability', note || 'Waiting...');
    const badge = $('gestureBadgeText');
    if (badge) badge.textContent = move ? (moveLabel(move) + (confidence ? ` (${Math.round(confidence * 100)}%)` : '')) : 'No hand detected';
  }

  function autoLockEnabled() {
    const el = $('autoLock');
    return el ? el.checked : !!CAMERA.autoLockEnabled;
  }

  function cancelAutoLock(move) {
    cam.autoLockDeadline = null;
    cam.autoLockMove = move || null;
  }

  function resetCameraDetection() {
    cam.stableMove = null;
    cam.stableCount = 0;
    cam.lastCandidate = null;
    cam.autoLockDeadline = null;
    cam.autoLockMove = null;
    cam.autoLockArmed = true;
    cam.lastDetectedMove = null;
    cam.lastDetectedScore = 0;
    cam.lastDetectedAt = 0;
    setCameraDetection(null, 0, 'Waiting...');
    updateCameraUI();
  }

  function stopCameraLoop() {
    if (cam.rafId) { cancelAnimationFrame(cam.rafId); cam.rafId = null; }
  }

  function syncOverlaySize() {
    const video = $('cameraVideo');
    const canvas = $('cameraOverlay');
    if (!video || !canvas) return { canvas, w: 0, h: 0 };
    const w = video.videoWidth || 0;
    const h = video.videoHeight || 0;
    if (w && h && (canvas.width !== w || canvas.height !== h)) {
      canvas.width = w;
      canvas.height = h;
    }
    return { canvas, w: canvas.width, h: canvas.height };
  }

  function clearOverlay() {
    const canvas = $('cameraOverlay');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width || 0, canvas.height || 0);
  }

  function drawLandmarks(result) {
    const { canvas } = syncOverlaySize();
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const show = $('showLandmarks');
    if (!show || !show.checked) { ctx.restore(); return; }

    const landmarksList = result && result.landmarks ? result.landmarks : [];
    if (!landmarksList.length || !cam.drawingUtils) { ctx.restore(); return; }

    for (const landmarks of landmarksList) {
      cam.drawingUtils.drawConnectors(landmarks, cam.GestureRecognizerClass.HAND_CONNECTIONS, {
        color: CAMERA.overlay.connectorColor,
        lineWidth: CAMERA.overlay.connectorLineWidth,
      });
      cam.drawingUtils.drawLandmarks(landmarks, {
        color: CAMERA.overlay.landmarkColor,
        lineWidth: CAMERA.overlay.landmarkLineWidth,
        radius: CAMERA.overlay.landmarkRadius,
      });
    }
    ctx.restore();
  }

  function stopCamera() {
    cam.running = false;
    cam.starting = false;
    stopCameraLoop();
    if (cam.stream) {
      cam.stream.getTracks().forEach((t) => t.stop());
      cam.stream = null;
    }
    const video = $('cameraVideo');
    if (video) video.srcObject = null;
    cam.lastVideoTime = -1;
    clearOverlay();
    resetCameraDetection();
    setCameraStatus('Camera off.');
    setText('arenaStatus', 'Ready');
    updateCameraUI();
  }

  async function ensureModelLoaded() {
    if (cam.recognizer) return cam.recognizer;
    if (cam.modelLoading) return cam.modelLoading;
    cam.modelLoading = (async () => {
      setCameraStatus('Loading hand model...');
      const vision = await import(CAMERA.visionBundleUrl);
      const { GestureRecognizer, FilesetResolver, DrawingUtils } = vision;
      const fileset = await FilesetResolver.forVisionTasks(CAMERA.wasmRootUrl);
      cam.GestureRecognizerClass = GestureRecognizer;
      cam.drawingUtils = new DrawingUtils($('cameraOverlay').getContext('2d'));
      try {
        cam.recognizer = await GestureRecognizer.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: CAMERA.modelAssetPath, delegate: CAMERA.delegate },
          runningMode: 'VIDEO',
          numHands: CAMERA.numHands,
        });
      } catch (e) {
        // Fallback for browsers/devices without GPU delegate support.
        cam.recognizer = await GestureRecognizer.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: CAMERA.modelAssetPath },
          runningMode: 'VIDEO',
          numHands: CAMERA.numHands,
        });
      }
      return cam.recognizer;
    })().catch((e) => {
      cam.modelLoading = null;
      throw e;
    });
    return cam.modelLoading;
  }

  function maybeAutoLockStableMove(move, score) {
    if (cam.countdownActive) return; // countdown owns the round
    if (!autoLockEnabled() || busy || !cam.running || matchComplete()) return;
    if (Date.now() < cam.cooldownUntil) {
      setCameraDetection(move, score, 'Cooldown... show next sign after a moment.');
      return;
    }
    if (!cam.autoLockArmed) {
      setCameraDetection(move, score, 'Stable. Change hand sign (or toggle auto-lock) for next round.');
      return;
    }
    if (cam.autoLockMove !== move || !cam.autoLockDeadline) {
      cam.autoLockMove = move;
      cam.autoLockDeadline = Date.now() + CAMERA.autoLockDelayMs;
    }
    const remainingMs = cam.autoLockDeadline - Date.now();
    if (remainingMs > 0) {
      const secs = (remainingMs / 1000).toFixed(1);
      setCameraDetection(move, score, 'Stable. Auto-locking in ' + secs + 's... (or press Lock & play)');
      return;
    }
    setCameraDetection(move, score, 'Auto-locking now...');
    cam.autoLockArmed = false;
    cam.autoLockDeadline = null;
    cam.autoLockMove = null;
    SoundFX.lock();
    void play(move, 'camera');
  }

  function handleDetectionResult(result) {
    const gestures = result && result.gestures && result.gestures[0];
    const top = gestures && gestures[0];
    const name = top ? top.categoryName : null;
    const score = top ? top.score : 0;
    const move = (name && GESTURE_TO_MOVE[name] && score >= MIN_CONFIDENCE) ? GESTURE_TO_MOVE[name] : null;

    if (move) {
      cam.lastDetectedMove = move;
      cam.lastDetectedScore = score;
      cam.lastDetectedAt = performance.now();
    }

    if (!top) {
      cam.stableMove = null; cam.stableCount = 0; cam.lastCandidate = null;
      cancelAutoLock(null);
      cam.autoLockArmed = true;
      setCameraDetection(null, 0, cam.running ? 'No hand detected.' : 'Waiting...');
      updateCameraUI();
      return;
    }

    if (!move) {
      cam.stableMove = null; cam.stableCount = 0; cam.lastCandidate = null;
      cancelAutoLock(null);
      cam.autoLockArmed = true;
      const label = name ? name.replace(/_/g, ' ').toLowerCase() : 'unknown';
      setCameraDetection(null, score, 'Show rock/paper/scissors clearly (' + label + ').');
      updateCameraUI();
      return;
    }

    if (cam.lastCandidate === move) cam.stableCount += 1; else { cam.lastCandidate = move; cam.stableCount = 1; }
    const stable = cam.stableCount >= STABLE_FRAMES;
    cam.stableMove = stable ? move : null;

    if (!stable) {
      cancelAutoLock(move);
      setCameraDetection(move, score, 'Hold steady... ' + cam.stableCount + '/' + STABLE_FRAMES);
      updateCameraUI();
      return;
    }

    if (cam.autoLockMove && cam.autoLockMove !== move) {
      cancelAutoLock(move);
      cam.autoLockArmed = true;
    }

    const status = cam.countdownActive ? 'Stable. Hold for SHOOT...' : (autoLockEnabled() ? 'Stable. Preparing auto-lock...' : 'Stable. Ready to lock.');
    setCameraDetection(move, score, status);
    if (!cam.countdownActive) maybeAutoLockStableMove(move, score);
    updateCameraUI();
  }

  function detectLoop() {
    if (!cam.running) return;
    const video = $('cameraVideo');
    if (cam.recognizer && video && video.readyState >= 2 && video.currentTime !== cam.lastVideoTime) {
      cam.lastVideoTime = video.currentTime;
      try {
        const result = cam.recognizer.recognizeForVideo(video, performance.now());
        handleDetectionResult(result);
        drawLandmarks(result);
      } catch (e) {
        // keep loop alive; transient frame errors can happen
      }
    }
    cam.rafId = requestAnimationFrame(detectLoop);
  }

  async function startCamera() {
    if (cam.running || cam.starting) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      say('Camera is not supported in this browser. Use the buttons or 1/2/3 keys instead.');
      setCameraStatus('Camera not supported.');
      return;
    }
    cam.starting = true;
    say('');
    updateCameraUI();
    try {
      await ensureModelLoaded();
      setCameraStatus('Starting camera...');
      const stream = await navigator.mediaDevices.getUserMedia({ video: CAMERA.video, audio: false });
      if (!cam.starting && !cam.running) { // mode changed while awaiting
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      cam.stream = stream;
      const video = $('cameraVideo');
      video.srcObject = stream;
      await video.play();
      syncOverlaySize();
      cam.running = true;
      cam.starting = false;
      setCameraStatus('Camera on. Show your hand sign.');
      setText('arenaStatus', 'Camera live');
      resetCameraDetection();
      stopCameraLoop();
      cam.rafId = requestAnimationFrame(detectLoop);
      updateCameraUI();
    } catch (e) {
      cam.starting = false;
      cam.running = false;
      if (cam.stream) { cam.stream.getTracks().forEach((t) => t.stop()); cam.stream = null; }
      const msg = (e && e.name === 'NotAllowedError') ? 'Camera permission was denied.'
        : (e && e.name === 'NotFoundError') ? 'No camera was found.'
        : (e && e.message ? e.message : String(e));
      setCameraStatus('Camera unavailable.');
      say('Camera error: ' + msg);
      updateCameraUI();
    }
  }

  // ---------- Countdown round (camera) ----------
  function clearCountdown() {
    if (cam.countdownTimer) { clearTimeout(cam.countdownTimer); cam.countdownTimer = null; }
    cam.countdownActive = false;
    const overlay = $('countdownOverlay');
    if (overlay) { overlay.classList.add('hidden'); overlay.classList.remove('shoot'); overlay.textContent = '3'; }
    updateLockBadge();
    updateCameraUI();
  }

  function getCountdownMove() {
    if (cam.stableMove) return cam.stableMove;
    const age = performance.now() - (cam.lastDetectedAt || 0);
    if (cam.lastDetectedMove && age <= CAMERA.recentGestureGraceMs) return cam.lastDetectedMove;
    return null;
  }

  function startCountdownRound() {
    if (!CAMERA.countdownEnabled) return;
    if (mode !== 'camera') return;
    if (cam.countdownActive || busy) return;
    if (matchComplete()) { toast('Match complete. Reset the match or start a new player.', 'warn'); return; }
    if (!cam.running) { toast('Start the camera first. Auto-lock also works when the camera is running.', 'warn'); return; }

    SoundFX.unlock();
    cam.countdownActive = true;
    cam.autoLockDeadline = null;
    cam.autoLockMove = null;
    updateLockBadge();
    updateCameraUI();

    const overlay = $('countdownOverlay');
    const steps = (CAMERA.countdownSteps && CAMERA.countdownSteps.length) ? CAMERA.countdownSteps : ['3', '2', '1', 'SHOOT!'];
    let i = 0;

    const runStep = () => {
      if (!cam.countdownActive) return;
      const step = steps[i];
      const text = $('countdownText');
      if (text) {
        text.textContent = step;
        text.className = 'font-display font-black text-6xl sm:text-8xl tracking-widest animate-pop ' + (String(step).toUpperCase().includes('SHOOT') ? 'text-pink-400 glow-magenta-text' : 'text-cyan-300 glow-cyan-text');
      }
      if (overlay) overlay.classList.remove('hidden');
      if (String(step).toUpperCase().includes('SHOOT')) {
        SoundFX.shoot();
        cam.countdownTimer = setTimeout(async () => {
          const move = getCountdownMove();
          clearCountdown();
          if (!move) {
            toast('No clear hand gesture detected at SHOOT. Hold Rock, Paper, or Scissors steady and try again.', 'warn');
            return;
          }
          await play(move, 'camera');
        }, CAMERA.shootHoldMs);
        return;
      }

      SoundFX.tick();
      i += 1;
      cam.countdownTimer = setTimeout(runStep, CAMERA.countdownStepMs);
    };

    runStep();
  }

  // Manual lock button was removed to simplify the camera flow (countdown + auto-lock remain).

  // ---------- Mode/UI wiring ----------
  function syncModeUI() {
    const isCamera = mode === 'camera';
    show('cameraControls', isCamera);
    show('buttonControls', !isCamera);
    show('webcamStage', isCamera);
    show('manualStage', !isCamera);
    show('gestureHud', isCamera);
    $('modeButtons').classList.toggle('active', !isCamera);
    $('modeCamera').classList.toggle('active', isCamera);
    $('modeButtons').setAttribute('aria-pressed', String(!isCamera));
    $('modeCamera').setAttribute('aria-pressed', String(isCamera));
    setText('modeHelp', isCamera
      ? 'Use camera countdown or auto-lock. The AI has already locked its response for this round.'
      : 'Pick your move. The AI has already locked its response for this round.');
    setText('arenaStatus', isCamera ? (cam.running ? 'Camera live' : 'Camera ready') : 'Ready');
  }

  async function setMode(next, options) {
    const opts = options || {};
    mode = next;
    clearCountdown();
    syncModeUI();
    if (mode !== 'camera') {
      stopCamera();
    } else {
      resetCameraDetection();
      if (opts.autoStartCamera && !cam.running && !cam.starting) {
        void startCamera();
      } else {
        setCameraStatus(cam.running ? 'Camera on. Show your hand sign.' : 'Camera off. Press Start camera.');
        updateCameraUI();
      }
    }
  }

  function populateMatchOptions() {
    const sel = $('matchLength');
    if (!sel) return;
    sel.textContent = '';
    const opts = Array.isArray(GAME.matchRoundOptions) && GAME.matchRoundOptions.length ? GAME.matchRoundOptions : [GAME.defaultMatchRounds];
    const unique = [...new Set(opts.concat([GAME.defaultMatchRounds]).map((n) => clamp(parseInt(n, 10) || 10, 1, 99)))].sort((a,b) => a-b);
    for (const n of unique) {
      const o = document.createElement('option');
      o.value = String(n);
      o.textContent = String(n) + ' rounds';
      sel.appendChild(o);
    }
    sel.value = String(clamp(parseInt(ui.matchLength, 10) || GAME.defaultMatchRounds, 1, 99));
  }

  async function start() {
    try {
      SoundFX.init();
      populateMatchOptions();
      const wrap = historyLogWrap; if (wrap && GAME.historyLogMaxHeightPx) wrap.style.maxHeight = String(GAME.historyLogMaxHeightPx) + 'px';
      renderMatch();

      const kinds = await api('/api/ai-kinds');
      const select = $('aiKind');
      select.textContent = '';
      for (const kind of kinds.ai_kinds) {
        const option = document.createElement('option');
        option.value = kind;
        option.textContent = kind;
        select.appendChild(option);
      }
      select.value = 'ensemble';
      select.addEventListener('change', () => newSession().catch((e) => say(e.message)));

      document.querySelectorAll('.choice').forEach((b) => b.addEventListener('click', () => {
        SoundFX.unlock();
        play(b.dataset.move, mode === 'camera' ? 'camera' : 'button');
      }));
      $('newPlayer').addEventListener('click', () => { SoundFX.unlock(); newSession().catch((e) => say(e.message)); });
      $('copyViewerLink').addEventListener('click', () => copyViewerLink());
      $('modeButtons').addEventListener('click', () => setMode('buttons'));
      $('modeCamera').addEventListener('click', () => setMode('camera'));
      $('cameraStart').addEventListener('click', () => { SoundFX.unlock(); startCamera(); });
      const overlayStart = $('cameraStartOverlay');
      if (overlayStart) overlayStart.addEventListener('click', () => { SoundFX.unlock(); startCamera(); });
      $('cameraStop').addEventListener('click', () => stopCamera());
      $('playRoundBtn').addEventListener('click', () => startCountdownRound());
      $('showLandmarks').addEventListener('change', () => { if (!$('showLandmarks').checked) clearOverlay(); });
      $('soundToggle').addEventListener('click', () => SoundFX.toggle());

      const autoLockToggle = $('autoLock');
      if (autoLockToggle) {
        autoLockToggle.checked = !!CAMERA.autoLockEnabled;
        autoLockToggle.addEventListener('change', () => {
          cam.autoLockDeadline = null;
          cam.autoLockMove = null;
          cam.autoLockArmed = true;
          updateCameraUI();
        });
      }

      const matchLength = $('matchLength');
      if (matchLength) {
        matchLength.addEventListener('change', () => {
          ui.matchLength = clamp(parseInt(matchLength.value, 10) || GAME.defaultMatchRounds, 1, 99);
          const wrap = historyLogWrap; if (wrap && GAME.historyLogMaxHeightPx) wrap.style.maxHeight = String(GAME.historyLogMaxHeightPx) + 'px';
      renderMatch();
          updateLockBadge();
        });
      }
      $('resetMatch').addEventListener('click', () => { resetMatch(false); });

      $('cameraVideo').addEventListener('loadedmetadata', syncOverlaySize);
      document.addEventListener('keydown', (event) => {
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        const target = event.target;
        if (target && (target.tagName === 'SELECT' || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;

        if (event.code === 'Space' && mode === 'camera') {
          event.preventDefault();
          startCountdownRound();
          return;
        }

        const move = KEYS[event.key.toLowerCase()];
        if (move) {
          SoundFX.unlock();
          play(move, mode === 'camera' ? 'camera' : 'button');
        }
      });

      window.addEventListener('beforeunload', stopCamera);
      document.addEventListener('visibilitychange', () => { if (document.hidden && mode !== 'camera') stopCamera(); });

      const initialMode = (UI.defaultInputMode === 'buttons' || UI.defaultInputMode === 'camera') ? UI.defaultInputMode : 'camera';
      const shouldAutoStartCamera = !!(initialMode === 'camera' && CAMERA.autoStartOnLoad);
      await setMode(initialMode, { autoStartCamera: shouldAutoStartCamera });
      updateLockBadge();
      updateCameraUI();

      const old = stored();
      if (old) {
        try { sid = old; await refresh(); const wrap = historyLogWrap; if (wrap && GAME.historyLogMaxHeightPx) wrap.style.maxHeight = String(GAME.historyLogMaxHeightPx) + 'px';
      renderMatch(); updateLockBadge(); return; } catch (e) { /* unknown session: start a new one */ }
      }
      await newSession();
    } catch (e) {
      say('Cannot reach the game server: ' + (e && e.message ? e.message : String(e)));
    }
  }

  start();
})();
