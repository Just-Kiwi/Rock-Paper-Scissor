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
  const GESTURE_COLORS = CAMERA.gestureColors || { rock: '#ff007f', paper: '#00ff9d', scissors: '#00f0ff' };
  const DEFAULT_GESTURE_COLOR = '#00f0ff';
  const FINGERTIP_IDS = new Set([4, 8, 12, 16, 20]);
  const MIN_CONFIDENCE = CAMERA.minConfidence;
  const STABLE_FRAMES = CAMERA.stableFrames;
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
    drawingUtils: null,
    countdownActive: false,
    countdownTimer: null,
    lastDetectedMove: null,
    lastDetectedScore: 0,
    lastDetectedAt: 0,
    arenaRatio: 0,
  };

  // Auto-play match state (camera countdown rounds chained automatically).
  const auto = {
    active: false,
    timer: null,
  };

  // ---------- Utilities ----------
  function clamp(n, min, max) { return Math.max(min, Math.min(max, n)); }
  function gestureColor(move) { return (move && GESTURE_COLORS[move]) || DEFAULT_GESTURE_COLOR; }
  function hexToRgba(hex, alpha) {
    const clean = String(hex || '').replace('#', '');
    if (clean.length !== 6) return `rgba(0, 240, 255, ${alpha})`;
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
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
  function say(text) { toast(text, text ? 'warn' : ''); }
  function toast(text, kind) {
    const el = $('toast');
    if (!el) return;
    el.textContent = text || '';
    const base = 'fixed top-2.5 left-1/2 -translate-x-1/2 z-50 max-w-[92vw] rounded-xl px-4 py-2 text-xs sm:text-sm border shadow-xl animate-pop ';
    const style = kind === 'good'
      ? 'bg-emerald-500/10 border-emerald-400/45 text-emerald-200'
      : kind === 'warn'
        ? 'bg-pink-500/10 border-pink-400/50 text-pink-200'
        : 'bg-cyan-500/10 border-cyan-400/40 text-cyan-200';
    el.className = base + style;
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
        const label = $('soundLabel');
        const icon = $('soundIcon');
        if (label) label.textContent = enabled ? 'ON' : 'OFF';
        if (icon) icon.textContent = enabled ? '🔊' : '🔇';
        if (!label && !icon) btn.textContent = enabled ? '🔊 SOUND: ON' : '🔇 SOUND: OFF';
        btn.setAttribute('aria-pressed', String(enabled));
        btn.title = enabled ? 'Mute sound' : 'Enable sound';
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
  const CURATED_BRAINS = (APP_CONFIG.viewer.brains || []).map((b) => b.id);
  function currentBrain() {
    try {
      const saved = localStorage.getItem(APP_CONFIG.storage.brainKey);
      if (saved && CURATED_BRAINS.includes(saved)) return saved;
    } catch (e) { /* ignore */ }
    return 'ensemble';
  }

  function updateViewerLink() {
    const link = $('viewerLink');
    if (!link) return;
    link.href = sid ? ('/viewer?session=' + encodeURIComponent(sid)) : '/viewer';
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
    const ribbon = $('historyRibbon');
    setText('historyRibbonLabel', 'LAST ' + ribbonLimit);
    if (!ribbon) return;
    const shown = recent.slice(-ribbonLimit).reverse();
    if (!shown.length) {
      ribbon.innerHTML = '<span class="text-xs text-slate-500 italic">No rounds played yet...</span>';
      return;
    }
    ribbon.innerHTML = shown
      .map((r) => {
        let badgeStyle = 'bg-slate-800/80 border-slate-600/60 text-slate-300';
        let tag = 'TIE';
        if (r.result === 'ai') {
          badgeStyle = 'bg-pink-500/15 border-pink-500/50 text-pink-300';
          tag = 'AI';
        } else if (r.result === 'human') {
          badgeStyle = 'bg-emerald-500/15 border-emerald-400/50 text-emerald-300';
          tag = 'YOU';
        }
        return `
          <div class="shrink-0 rounded-xl px-2 py-1 border ${badgeStyle} flex flex-col items-center min-w-[58px]">
            <div class="text-[9px] font-mono opacity-75">R${r.round} · ${tag}</div>
            <div class="text-xs sm:text-sm leading-tight mt-0.5">
              ${EMOJI[r.human] || '?'}<span class="text-[10px] opacity-50 mx-0.5">v</span>${EMOJI[r.ai] || '?'}
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderMatch() {
    const card = $('matchCard');
    if (!card) return;
    if (!GAME.matchEnabled) { card.classList.add('hidden'); return; }
    card.classList.remove('hidden');

    const len = clamp(parseInt(ui.matchLength, 10) || 0, 0, 99); // 0 = endless
    ui.matchLength = len;
    const endless = len === 0;
    const played = endless ? ui.matchHistory.length : Math.min(ui.matchHistory.length, len);
    const humanWins = ui.matchHistory.filter((r) => r.result === 'human').length;
    const aiWins = ui.matchHistory.filter((r) => r.result === 'ai').length;
    const draws = ui.matchHistory.filter((r) => r.result === 'draw').length;

    setText('matchStatusPill', endless ? 'Endless' : `Best of ${len}`);
    setText('matchProgressText', endless ? `${played} played` : `${played} / ${len} rounds`);
    setText('matchScoreText', `You ${humanWins} - ${aiWins} AI`);
    const seg = $('matchSegments');
    if (seg) {
      seg.textContent = '';
      // Endless mode shows a rolling window of the most recent rounds.
      const segCount = endless ? Math.min(12, Math.max(8, played)) : len;
      const tail = endless ? ui.matchHistory.slice(-segCount) : ui.matchHistory;
      for (let i = 0; i < segCount; i++) {
        const d = document.createElement('div');
        const r = endless ? tail[i] : ui.matchHistory[i];
        let cls = 'flex-1 h-2.5 rounded-full bg-slate-800 border border-slate-700';
        if (r && r.result === 'human') cls = 'flex-1 h-2.5 rounded-full bg-emerald-400/80 border border-emerald-300/50';
        if (r && r.result === 'ai') cls = 'flex-1 h-2.5 rounded-full bg-pink-400/80 border border-pink-300/50';
        if (r && r.result === 'draw') cls = 'flex-1 h-2.5 rounded-full bg-cyan-300/70 border border-cyan-200/50';
        d.className = cls;
        seg.appendChild(d);
      }
    }

    let summary = `Draws in match: ${draws}.`;
    if (endless) {
      summary = `Endless play — keep going, or press “Reset match” to clear the tally. Draws: ${draws}.`;
    } else if (played >= len) {
      if (humanWins > aiWins) summary = `Match complete: You win ${humanWins}-${aiWins}. Press “Reset match” or “New player”.`;
      else if (aiWins > humanWins) summary = `Match complete: AI wins ${aiWins}-${humanWins}. Press “Reset match” or “New player”.`;
      else summary = `Match complete: It is a tie ${humanWins}-${aiWins} (draws ${draws}).`;
    } else {
      summary = `Play rounds to complete the match. Draws in match: ${draws}.`;
    }
    setText('matchSummary', summary);
    updateAutoMatchUI();
  }

  function matchComplete() {
    // ui.matchLength === 0 means endless play: the match never locks.
    return GAME.matchEnabled && ui.matchLength > 0 && ui.matchHistory.length >= ui.matchLength;
  }

  function autoMatchEnabled() {
    const el = $('autoMatch');
    return !!(el && el.checked);
  }

  function clearAutoNext() {
    if (auto.timer) { clearTimeout(auto.timer); auto.timer = null; }
  }

  function stopAutoMatch() {
    clearAutoNext();
    auto.active = false;
    updateCameraUI();
  }

  function updateAutoMatchUI() {
    const enabled = autoMatchEnabled();
    const endless = ui.matchLength === 0;
    // Arena HUD badge (reference-style announcement): MATCH: played / total.
    const badge = $('matchHudBadge');
    if (badge) {
      badge.classList.toggle('hidden', !enabled);
      setText('matchHudRound', ui.matchHistory.length);
      setText('matchHudLength', endless ? '∞' : ui.matchLength);
    }
    const label = $('autoMatchLabel');
    if (label) label.textContent = endless ? 'Auto-play endless match' : `Auto-play ${ui.matchLength}-round match`;
    const roundsSel = $('autoMatchRounds');
    if (roundsSel && roundsSel.value !== String(ui.matchLength)) roundsSel.value = String(ui.matchLength);
    const playAgain = $('matchPlayAgain');
    if (playAgain) playAgain.textContent = `Play ${ui.matchLength || 10} More`;
    updateCameraUI();
  }

  function roundsOptions() {
    const opts = Array.isArray(GAME.matchRoundOptions) && GAME.matchRoundOptions.length ? GAME.matchRoundOptions : [];
    return [0, ...[...new Set(opts.map((n) => clamp(parseInt(n, 10) || 10, 1, 99)))].sort((a, b) => a - b)];
  }

  function roundsOptionText(n) {
    return n === 0 ? 'Endless' : n + ' rounds';
  }

  function populateAutoMatchRounds() {
    const sel = $('autoMatchRounds');
    if (!sel) return;
    sel.textContent = '';
    for (const n of roundsOptions()) {
      const o = document.createElement('option');
      o.value = String(n);
      o.textContent = roundsOptionText(n);
      sel.appendChild(o);
    }
    sel.value = String(clamp(parseInt(ui.matchLength, 10) || 0, 0, 99));
  }

  function scheduleAutoNext(delayMs) {
    clearAutoNext();
    if (!auto.active || !autoMatchEnabled() || mode !== 'camera' || matchComplete()) return;
    auto.timer = setTimeout(() => {
      auto.timer = null;
      if (!auto.active || !autoMatchEnabled() || mode !== 'camera' || matchComplete() || busy || cam.countdownActive) return;
      if (!cam.running) {
        stopAutoMatch();
        toast('Camera stopped. Auto-play match paused.', 'warn');
        return;
      }
      startCountdownRound();
    }, delayMs);
  }

  function hideMatchComplete() {
    show('matchCompleteOverlay', false);
  }

  function showMatchComplete() {
    const played = ui.matchHistory.slice(0, ui.matchLength);
    const humanWins = played.filter((r) => r.result === 'human').length;
    const aiWins = played.filter((r) => r.result === 'ai').length;
    const draws = played.filter((r) => r.result === 'draw').length;
    const outcome = humanWins > aiWins ? 'You win' : (aiWins > humanWins ? 'You lose' : 'Draw');

    setText('matchCompleteEyebrow', `${ui.matchLength}-ROUND MATCH COMPLETE`);
    setText('matchResultHeadline', outcome);
    setText('matchFinalTally', `You ${humanWins} – ${aiWins} AI · Ties ${draws}`);
    setText('matchFinalNote', `Best streak: ${ui.bestStreak}. Prediction transparency is on the viewer dashboard.`);
    updateAutoMatchUI();
    show('matchCompleteOverlay', true);
  }

  function renderState(state) {
    setText('sidDev', state.session_id || '-');
    updateViewerLink();
    renderScoreboard(state);
    renderHistory(state);
    // Keep local match history length in sync with server round count if session was reloaded.
    // We only trim if server has fewer rounds (new session/restart edge case), not extend.
    const serverRounds = state.rounds_played || 0;
    if (ui.matchHistory.length > serverRounds) ui.matchHistory = ui.matchHistory.slice(-serverRounds);
    // The latest round's recorded AI prediction (for the post-round reveal).
    const latestRound = (state.recent || []).slice(-1)[0];
    ui.lastExpected = latestRound ? (latestRound.expected_human || null) : null;
    renderMatch();
  }

  async function refresh() {
    if (!sid) return;
    const limit = clamp(parseInt(GAME.historyRibbonLimit, 10) || 12, 1, 200);
    const state = await api('/api/sessions/' + encodeURIComponent(sid) + '?recent=' + encodeURIComponent(String(limit)));
    renderState(state);
  }

  // ---------- Result card (right-hand panel; never covers the camera) ----------
  const RESULT_STYLES = {
    human: {
      card: 'border-emerald-400/50 shadow-[0_0_18px_rgba(0,255,157,0.18)]',
      headline: 'font-display text-base sm:text-lg font-black tracking-wide mb-2 text-emerald-300 glow-emerald-text',
      pill: 'text-[10px] font-mono px-2 py-1 rounded bg-emerald-500/10 border border-emerald-400/40 text-emerald-300',
    },
    ai: {
      card: 'border-pink-400/50 shadow-[0_0_18px_rgba(255,0,127,0.18)]',
      headline: 'font-display text-base sm:text-lg font-black tracking-wide mb-2 text-pink-400 glow-magenta-text',
      pill: 'text-[10px] font-mono px-2 py-1 rounded bg-pink-500/10 border border-pink-400/40 text-pink-300',
    },
    draw: {
      card: 'border-cyan-400/40 shadow-[0_0_18px_rgba(0,240,255,0.16)]',
      headline: 'font-display text-base sm:text-lg font-black tracking-wide mb-2 text-cyan-300 glow-cyan-text',
      pill: 'text-[10px] font-mono px-2 py-1 rounded bg-cyan-500/10 border border-cyan-400/30 text-cyan-300',
    },
    idle: {
      card: 'border-cyan-400/25',
      headline: 'font-display text-base sm:text-lg font-black tracking-wide mb-2 text-cyan-300 glow-cyan-text',
      pill: 'text-[10px] font-mono px-2 py-1 rounded bg-cyan-500/10 border border-cyan-400/30 text-cyan-300',
    },
  };

  function applyResultStyle(kind) {
    const style = RESULT_STYLES[kind] || RESULT_STYLES.idle;
    const card = $('resultBanner');
    if (card) card.className = 'glass-card rounded-2xl p-4 border ' + style.card;
    const headline = $('resultHeadline');
    if (headline) headline.className = style.headline;
    const pill = $('resultRoundPill');
    if (pill) pill.className = style.pill;
  }

  function showResultBanner(payload) {
    const { human, ai, result, round } = payload;
    const card = $('resultBanner');
    if (!card) return;
    applyResultStyle(result === 'human' ? 'human' : (result === 'ai' ? 'ai' : 'draw'));
    setText('resultHeadline', HEADLINES[result] || WHO[result] || 'Result');
    setText('resultRoundPill', 'ROUND ' + round);
    setText('revealPlayer', EMOJI[human] || '❔');
    setText('revealAi', EMOJI[ai] || '🤖');
    let detail = `You threw ${LABELS[human] || human}; AI threw ${LABELS[ai] || ai}. `;
    detail += result === 'human' ? 'You broke the pattern this time.' : (result === 'ai' ? 'The mind reader predicted well.' : 'Same move, same moment.');
    if (ui.streak >= 2 && result === 'human') detail += ` Win streak: ${ui.streak}!`;
    if (GAME.matchEnabled && matchComplete()) detail += ' Match complete.';
    setText('resultDetail', detail);

    // Post-round transparency: what the AI predicted you would throw this round
    // (revealed only after the round is over, so it can never be exploited).
    const expected = ui.lastExpected;
    const reveal = $('predictionReveal');
    if (reveal) {
      if (expected && LABELS[expected]) {
        const hit = expected === human;
        reveal.textContent = hit
          ? `It expected ${EMOJI[expected]} ${LABELS[expected]} — you played exactly that.`
          : `It expected ${EMOJI[expected]} ${LABELS[expected]}, but you threw ${EMOJI[human] || ''} ${LABELS[human] || human} instead.`;
        reveal.className = 'text-[11px] mt-1 ' + (hit ? 'text-pink-300' : 'text-slate-400');
      } else {
        reveal.textContent = '';
        reveal.className = 'text-[11px] mt-1';
      }
    }
    // Re-trigger the subtle pop animation on each round.
    card.classList.remove('animate-pop');
    void card.offsetWidth;
    card.classList.add('animate-pop');
  }

  // ---------- Game actions ----------
  function setChoicesDisabled(disabled) {
    document.querySelectorAll('[data-move]').forEach((b) => (b.disabled = disabled));
  }

  function updateLockBadge() {
    const badge = $('aiLockBadge');
    if (!badge) return;
    if (busy || cam.countdownActive) {
      badge.textContent = cam.countdownActive ? '⌛ ROUND IN PROGRESS' : '⌛ RESOLVING ROUND';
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
    hideMatchComplete();
    stopAutoMatch();
    const created = await api('/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ai_kind: currentBrain() }),
    });
    sid = created.session_id;
    store(sid);
    ui.matchHistory = [];
    ui.streak = 0;
    ui.bestStreak = 0;
    ui.lastResult = null;
    toast('');
    resetBanner();
    await refresh();
    renderMatch();
    updateLockBadge();
  }

  function resetBanner() {
    applyResultStyle('idle');
    setText('resultHeadline', 'Pick your move.');
    setText('resultRoundPill', 'ROUND -');
    setText('revealPlayer', '❔');
    setText('revealAi', '🤖');
    setText('resultDetail', 'Play a round to start the match.');
    const reveal = $('predictionReveal');
    if (reveal) { reveal.textContent = ''; reveal.className = 'text-[11px] mt-1'; }
  }

  function resetMatch(keepMessage) {
    hideMatchComplete();
    clearAutoNext();
    ui.matchHistory = [];
    renderMatch();
    updateAutoMatchUI();
    resetBanner();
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

      // Show round moves in the keyboard duel and the result in the side panel.
      setText('manualPlayerIcon', EMOJI[r.human] || '❔');
      setText('manualPlayerLabel', LABELS[r.human] || r.human);
      setText('manualAiIcon', EMOJI[r.ai] || '🤖');
      setText('manualAiLabel', (LABELS[r.ai] || r.ai) + ' (AI)');

      await refresh(); // brings in this round's recorded AI prediction before the banner shows it

      showResultBanner(r);

      if (ui.streak > 0 && ui.streak % GAME.streakCelebrationEvery === 0 && r.result === 'human') {
        toast(`🔥 ${ui.streak}-win streak! The AI is still adapting...`, 'good');
      }

      if (source === 'camera') {
        cam.stableMove = null;
        cam.stableCount = 0;
        cam.lastCandidate = null;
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
        updateAutoMatchUI();
        if (matchComplete()) {
          const wasAuto = auto.active || autoMatchEnabled();
          stopAutoMatch();
          if (wasAuto) showMatchComplete();
        } else if (auto.active) {
          scheduleAutoNext(GAME.autoNextRoundDelayMs);
        }
      }, GAME.revealDurationMs);
    }
  }

  // ---------- Camera ----------
  function updateCameraUI() {
    const toggle = $('cameraToggle');
    const roundBtn = $('playRoundBtn');
    const overlay = $('cameraLaunchOverlay');
    const overlayBtn = $('cameraStartOverlay');
    const overlayText = $('cameraLaunchText');

    if (toggle) {
      // One merged start/stop button on the right, away from the play settings.
      toggle.disabled = cam.starting;
      toggle.textContent = cam.starting ? 'Starting...' : (cam.running ? 'Stop camera' : 'Start camera');
      toggle.classList.toggle('btn-dark', !cam.running);
    }
    if (roundBtn) {
      const canRound = CAMERA.countdownEnabled && cam.running && !busy && !cam.countdownActive && !matchComplete();
      roundBtn.disabled = !canRound;
      roundBtn.textContent = cam.countdownActive
        ? 'Countdown...'
        : (autoMatchEnabled() ? 'START AUTOPLAY' : 'PLAY ROUND');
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
        overlayBtn.textContent = cam.starting ? 'Starting...' : 'Start camera';
      }
    }

    const dot = $('gestureDot');
    if (dot) {
      // Colour is applied inline by setCameraDetection; keep the neutral class as fallback.
      dot.className = 'w-2.5 h-2.5 rounded-full ' + (cam.running ? '' : 'bg-slate-500');
    }
  }

  function setCameraStatus(text) {
    const pill = $('cameraStatus');
    if (pill) {
      pill.textContent = text || '';
      // "Camera on/off" is redundant with the HUD and the toggle button —
      // only surface the pill for actionable states (loading, errors).
      const routine = text === 'Camera on' || text === 'Camera off';
      pill.classList.toggle('hidden', routine || !text);
    }
  }
  function setCameraDetection(move, confidence, note) {
    // The camera HUD badge is the single gesture readout (colour-coded to the gesture).
    const color = gestureColor(move);
    const badge = $('gestureBadgeText');
    if (badge) {
      badge.textContent = move ? (moveLabel(move) + (confidence ? ` (${Math.round(confidence * 100)}%)` : '')) : 'No hand detected';
      badge.style.color = move ? color : '';
      badge.style.textShadow = move ? `0 0 10px ${hexToRgba(color, 0.7)}` : 'none';
    }
    const dot = $('gestureDot');
    if (dot) {
      dot.style.backgroundColor = move ? color : '';
      dot.style.boxShadow = move ? `0 0 8px ${color}` : '';
    }
  }

  function resetCameraDetection() {
    cam.stableMove = null;
    cam.stableCount = 0;
    cam.lastCandidate = null;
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
    if (w && h) {
      // Track the camera's real aspect ratio so the arena shows the full feed
      // width (no side crop from object-cover).
      const ratio = w / h;
      if (Math.abs(ratio - (cam.arenaRatio || 0)) > 0.001) {
        cam.arenaRatio = ratio;
        document.documentElement.style.setProperty('--arena-ar', String(ratio));
      }
    }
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

  function recognizedMoveFromResult(result) {
    const top = result && result.gestures && result.gestures[0] && result.gestures[0][0];
    const name = top ? top.categoryName : null;
    const score = top ? top.score : 0;
    return (name && GESTURE_TO_MOVE[name] && score >= MIN_CONFIDENCE) ? GESTURE_TO_MOVE[name] : null;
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

    // Colour-code the hand skeleton by the gesture currently detected (no glow, so the hand stays visible).
    const strokeColor = gestureColor(recognizedMoveFromResult(result));

    for (const landmarks of landmarksList) {
      cam.drawingUtils.drawConnectors(landmarks, cam.GestureRecognizerClass.HAND_CONNECTIONS, {
        color: strokeColor,
        lineWidth: CAMERA.overlay.connectorLineWidth,
      });
      cam.drawingUtils.drawLandmarks(landmarks, {
        color: (index) => (FINGERTIP_IDS.has(index) ? '#ffffff' : strokeColor),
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
    setCameraStatus('Camera off');
    setText('arenaStatus', 'Ready');
    updateCameraUI();
  }

  async function ensureModelLoaded() {
    if (cam.recognizer) return cam.recognizer;
    if (cam.modelLoading) return cam.modelLoading;
    cam.modelLoading = (async () => {
      setCameraStatus('Loading model...');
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
      setCameraDetection(null, 0, cam.running ? 'No hand detected.' : 'Waiting...');
      updateCameraUI();
      return;
    }

    if (!move) {
      cam.stableMove = null; cam.stableCount = 0; cam.lastCandidate = null;
      const label = name ? name.replace(/_/g, ' ').toLowerCase() : 'unknown';
      setCameraDetection(null, score, 'Show rock/paper/scissors clearly (' + label + ').');
      updateCameraUI();
      return;
    }

    if (cam.lastCandidate === move) cam.stableCount += 1; else { cam.lastCandidate = move; cam.stableCount = 1; }
    const stable = cam.stableCount >= STABLE_FRAMES;
    cam.stableMove = stable ? move : null;

    if (!stable) {
      setCameraDetection(move, score, 'Hold steady... ' + cam.stableCount + '/' + STABLE_FRAMES);
      updateCameraUI();
      return;
    }

    const status = cam.countdownActive ? 'Stable. Hold for SHOOT...' : 'Stable. Ready — press PLAY ROUND or arm auto-play.';
    setCameraDetection(move, score, status);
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
      setCameraStatus('Camera not supported');
      return;
    }
    cam.starting = true;
    say('');
    updateCameraUI();
    try {
      await ensureModelLoaded();
      setCameraStatus('Starting...');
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
      setCameraStatus('Camera on');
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
    const text = $('countdownText');
    const label = $('countdownLabel');
    const hint = $('countdownHint');
    if (overlay) overlay.classList.add('hidden');
    if (text) {
      text.textContent = '3';
      text.className = 'font-display font-black text-6xl sm:text-7xl xl:text-8xl text-cyan-300 glow-cyan-text tracking-widest animate-pop';
    }
    if (label) label.textContent = 'Get ready';
    if (hint) hint.textContent = 'Hold your sign steady at SHOOT';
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
    if (matchComplete()) { showMatchComplete(); return; }
    if (!cam.running) { toast('Start the camera first, then press PLAY ROUND.', 'warn'); return; }
    if (autoMatchEnabled()) auto.active = true; // the pressed START AUTOPLAY officially begins the chain

    SoundFX.unlock();
    cam.countdownActive = true;
    updateLockBadge();
    updateCameraUI();

    const overlay = $('countdownOverlay');
    const text = $('countdownText');
    const label = $('countdownLabel');
    const hint = $('countdownHint');
    const steps = (CAMERA.countdownSteps && CAMERA.countdownSteps.length) ? CAMERA.countdownSteps : ['3', '2', '1', 'SHOOT!'];
    let i = 0;

    const runStep = () => {
      if (!cam.countdownActive) return;
      const step = String(steps[i]);
      const isShoot = step.toUpperCase().includes('SHOOT');
      if (text) {
        text.textContent = step;
        text.className = 'font-display font-black tracking-widest ' + (isShoot
          ? 'text-5xl sm:text-6xl xl:text-7xl text-pink-400 glow-magenta-text'
          : 'text-6xl sm:text-7xl xl:text-8xl text-cyan-300 glow-cyan-text');
        // Retrigger pop animation (reference-style).
        text.classList.remove('animate-pop');
        void text.offsetWidth;
        text.classList.add('animate-pop');
      }
      if (label) {
        label.textContent = isShoot
          ? 'Now!'
          : (autoMatchEnabled() ? `Round ${Math.min(ui.matchHistory.length + 1, ui.matchLength)} of ${ui.matchLength}` : 'Get ready');
      }
      if (hint) hint.textContent = isShoot ? 'Show your sign now' : 'Hold your sign steady at SHOOT';
      if (overlay) overlay.classList.remove('hidden');

      if (isShoot) {
        SoundFX.shoot();
        cam.countdownTimer = setTimeout(async () => {
          const move = getCountdownMove();
          clearCountdown();
          if (!move) {
            toast('No clear hand gesture detected at SHOOT. Hold Rock, Paper, or Scissors steady and try again.', 'warn');
            if (auto.active && autoMatchEnabled()) scheduleAutoNext(GAME.autoRetryDelayMs);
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
    const btnMode = $('modeButtons');
    const camMode = $('modeCamera');
    if (btnMode) {
      btnMode.classList.toggle('active', !isCamera);
      btnMode.classList.toggle('mode-active', !isCamera);
      btnMode.setAttribute('aria-pressed', String(!isCamera));
    }
    if (camMode) {
      camMode.classList.toggle('active', isCamera);
      camMode.classList.toggle('mode-active', isCamera);
      camMode.setAttribute('aria-pressed', String(isCamera));
    }
    setText('arenaStatus', isCamera ? (cam.running ? 'Camera live' : 'Camera ready') : 'Ready');
    updateAutoMatchUI();
  }

  async function setMode(next, options) {
    const opts = options || {};
    mode = next;
    clearCountdown();
    stopAutoMatch();
    const autoToggle = $('autoMatch');
    if (autoToggle) autoToggle.checked = false;
    syncModeUI();
    if (mode !== 'camera') {
      stopCamera();
    } else {
      resetCameraDetection();
      if (opts.autoStartCamera && !cam.running && !cam.starting) {
        void startCamera();
      } else {
        setCameraStatus(cam.running ? 'Camera on' : 'Camera off');
        updateCameraUI();
      }
    }
  }

  function populateMatchOptions() {
    const sel = $('matchLength');
    if (!sel) return;
    sel.textContent = '';
    for (const n of roundsOptions()) {
      const o = document.createElement('option');
      o.value = String(n);
      o.textContent = roundsOptionText(n);
      sel.appendChild(o);
    }
    sel.value = String(clamp(parseInt(ui.matchLength, 10) || 0, 0, 99));
  }

  async function start() {
    try {
      SoundFX.init();
      populateMatchOptions();
      populateAutoMatchRounds();
      renderMatch();

      document.querySelectorAll('[data-move]').forEach((b) => b.addEventListener('click', () => {
        SoundFX.unlock();
        play(b.dataset.move, mode === 'camera' ? 'camera' : 'button');
      }));
      $('newPlayer').addEventListener('click', () => { SoundFX.unlock(); newSession().catch((e) => say(e.message)); });
      $('modeButtons').addEventListener('click', () => setMode('buttons'));
      $('modeCamera').addEventListener('click', () => setMode('camera'));
      const cameraToggle = $('cameraToggle');
      if (cameraToggle) {
        cameraToggle.addEventListener('click', () => {
          SoundFX.unlock();
          if (cam.running || cam.starting) stopCamera();
          else startCamera();
        });
      }
      const overlayStart = $('cameraStartOverlay');
      if (overlayStart) overlayStart.addEventListener('click', () => { SoundFX.unlock(); startCamera(); });
      $('playRoundBtn').addEventListener('click', () => startCountdownRound());
      $('showLandmarks').addEventListener('change', () => { if (!$('showLandmarks').checked) clearOverlay(); });
      $('soundToggle').addEventListener('click', () => SoundFX.toggle());

      const autoMatchToggle = $('autoMatch');
      if (autoMatchToggle) {
        // The checkbox only ARMS auto-play; the match starts when the user
        // presses START AUTOPLAY (Space) — never on checkbox change.
        autoMatchToggle.addEventListener('change', () => {
          if (autoMatchToggle.checked) {
            auto.active = true;
            SoundFX.unlock();
            updateAutoMatchUI();
            if (matchComplete()) { showMatchComplete(); return; }
            if (cam.running && mode === 'camera') {
              toast('Auto-play armed — press START AUTOPLAY.', 'good');
            } else {
              toast('Auto-play armed — start the camera, then press START AUTOPLAY.', 'good');
            }
          } else {
            stopAutoMatch();
            updateAutoMatchUI();
            toast('Auto-play off.', '');
          }
        });
      }

      const autoMatchRounds = $('autoMatchRounds');
      if (autoMatchRounds) {
        autoMatchRounds.addEventListener('change', () => {
          // 0 = endless
          ui.matchLength = clamp(parseInt(autoMatchRounds.value, 10) || 0, 0, 99);
          renderMatch(); // also re-syncs the Match Mode card + labels
          updateLockBadge();
        });
      }

      const matchDismiss = $('matchDismiss');
      if (matchDismiss) matchDismiss.addEventListener('click', () => hideMatchComplete());
      const matchPlayAgain = $('matchPlayAgain');
      if (matchPlayAgain) matchPlayAgain.addEventListener('click', () => {
        hideMatchComplete();
        resetMatch(true);
        if (autoMatchToggle) autoMatchToggle.checked = true;
        auto.active = true; // armed; the user presses START AUTOPLAY to begin
        updateAutoMatchUI();
        toast('Auto-play armed — press START AUTOPLAY.', 'good');
      });
      const matchResetVisitor = $('matchResetVisitor');
      if (matchResetVisitor) matchResetVisitor.addEventListener('click', () => {
        // The visitor is done: return to the title page. The next "TAP TO PLAY"
        // starts a fresh session, so there is nothing to create here.
        stopAutoMatch();
        if (autoMatchToggle) autoMatchToggle.checked = false;
        location.href = '/';
      });

      const matchLength = $('matchLength');
      if (matchLength) {
        matchLength.addEventListener('change', () => {
          // 0 = endless
          ui.matchLength = clamp(parseInt(matchLength.value, 10) || 0, 0, 99);
          renderMatch(); // also re-syncs the auto-play rounds selector + labels
          updateLockBadge();
        });
      }
      $('resetMatch').addEventListener('click', () => { resetMatch(false); });

      // The viewer may start a new session (different AI brain) on the dashboard;
      // adopt it when this page regains focus (plus a light poll as a fallback
      // so both sides stay in sync even if focus events are missed).
      const adoptExternalSession = async () => {
        const savedSession = stored();
        if (!savedSession || savedSession === sid) return;
        sid = savedSession;
        ui.matchHistory = [];
        ui.streak = 0;
        ui.bestStreak = 0;
        ui.lastResult = null;
        resetBanner();
        updateLockBadge();
        try { await refresh(); } catch (e) { /* server may not know it yet */ }
        renderMatch();
        toast('Viewer switched the session — following it now.', 'good');
      };
      window.addEventListener('focus', () => { adoptExternalSession(); });
      document.addEventListener('visibilitychange', () => { if (!document.hidden) adoptExternalSession(); });
      setInterval(() => { adoptExternalSession(); }, 3000);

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

      window.addEventListener('beforeunload', () => { clearAutoNext(); stopCamera(); });
      document.addEventListener('visibilitychange', () => { if (document.hidden && mode !== 'camera') stopCamera(); });

      // Idle timeout: if a visitor stops responding, return to the title page so
      // the next visitor starts clean. Any click/tap/keypress counts as activity,
      // and a round still in progress postpones the check (never interrupt play).
      const idleReturnMs = GAME.idleReturnToTitleMs || 0;
      let idleReturnTimer = null;
      const armIdleReturn = () => {
        if (!idleReturnMs) return;
        clearTimeout(idleReturnTimer);
        idleReturnTimer = setTimeout(() => {
          if (busy || cam.countdownActive) { armIdleReturn(); return; }
          location.href = '/';
        }, idleReturnMs);
      };
      ['click', 'pointerdown', 'keydown'].forEach((type) =>
        document.addEventListener(type, armIdleReturn, { passive: true }));
      armIdleReturn();

      const initialMode = (UI.defaultInputMode === 'buttons' || UI.defaultInputMode === 'camera') ? UI.defaultInputMode : 'camera';
      const shouldAutoStartCamera = !!(initialMode === 'camera' && CAMERA.autoStartOnLoad);
      await setMode(initialMode, { autoStartCamera: shouldAutoStartCamera });
      updateLockBadge();
      updateCameraUI();

      // "TAP TO PLAY" on the title page sets a one-time flag: this visitor starts
      // a fresh session instead of restoring the previous visitor's game.
      let freshStart = false;
      try {
        freshStart = sessionStorage.getItem('rps.freshSession') === '1';
        sessionStorage.removeItem('rps.freshSession');
      } catch (e) { /* sessionStorage unavailable: behave as before */ }

      const old = freshStart ? null : stored();
      if (old) {
        try { sid = old; await refresh(); renderMatch(); updateLockBadge(); return; } catch (e) { /* unknown session: start a new one */ }
      }
      await newSession();
    } catch (e) {
      say('Cannot reach the game server: ' + (e && e.message ? e.message : String(e)));
    }
  }

  start();
})();
