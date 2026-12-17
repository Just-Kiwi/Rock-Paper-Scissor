import { APP_CONFIG } from './config.js';

(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const { emojis: EMOJI, moves: MOVES } = APP_CONFIG.ui;
  const POLL_INTERVAL_MS = APP_CONFIG.viewer.pollIntervalMs;
  let sessionId = '';
  let timer = null;
  let busy = false;

  function fmtMove(move) { return move ? (EMOJI[move] || '') + ' ' + move : '-'; }
  function pct(v) { return Math.round((v || 0) * 100); }

  async function api(path) {
    const r = await fetch(path);
    if (!r.ok) {
      let detail = 'HTTP ' + r.status;
      try { const j = await r.json(); if (j.detail) detail = typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail); } catch (e) {}
      const err = new Error(detail); err.status = r.status; throw err;
    }
    return r.json();
  }

  function setStatus(text) { $('status').textContent = text; }
  function setMsg(text) { $('msg').textContent = text || ''; }

  function renderBars(containerId, values, totalBase) {
    const el = $(containerId);
    el.textContent = '';
    const total = totalBase != null ? Math.max(1, totalBase) : 1;
    for (const move of MOVES) {
      const raw = values[move] || 0;
      const isProb = totalBase == null;
      const width = isProb ? Math.round(raw * 100) : Math.round((raw / total) * 100);
      const row = document.createElement('div');
      row.className = 'prob-row';
      const label = document.createElement('span');
      label.textContent = fmtMove(move);
      const track = document.createElement('div');
      track.className = 'track';
      const fill = document.createElement('div');
      fill.className = 'fill';
      fill.style.width = width + '%';
      track.appendChild(fill);
      const val = document.createElement('span');
      val.textContent = isProb ? (pct(raw) + '%') : String(raw);
      row.append(label, track, val);
      el.appendChild(row);
    }
  }

  function render(state, pred) {
    $('nextRound').textContent = pred.next_round;
    $('roundsPlayed').textContent = pred.rounds_played;
    $('aiKind').textContent = pred.ai_kind;
    $('predMove').textContent = fmtMove(pred.expected_human);
    $('predConf').textContent = pct(pred.confidence) + '%';
    $('trusted').textContent = pred.trusted_strategy || '-';
    renderBars('probBars', pred.probs || { rock: 0, paper: 0, scissors: 0 }, null);

    const habits = state.habits || { rock: 0, paper: 0, scissors: 0 };
    const total = (habits.rock || 0) + (habits.paper || 0) + (habits.scissors || 0);
    renderBars('habitBars', habits, total);

    let most = '-';
    if (total > 0) {
      most = MOVES.slice().sort((a, b) => (habits[b] || 0) - (habits[a] || 0))[0];
      most = fmtMove(most) + ' (' + habits[most] + '/' + total + ')';
    }
    $('mostPlayed').textContent = most;

    const recent = state.recent || [];
    const last = recent.length ? recent[recent.length - 1] : null;
    $('lastHuman').textContent = last ? fmtMove(last.human) : '-';
    $('lastResult').textContent = last ? (last.result + ' (round ' + last.round + ')') : '-';
    const s = state.score || { human: 0, ai: 0, draw: 0 };
    $('score').textContent = s.human + ' / ' + s.ai + ' / ' + s.draw;

    const body = $('history');
    body.textContent = '';
    for (const r of recent.slice().reverse()) {
      const tr = document.createElement('tr');
      const cells = [r.round, fmtMove(r.human), fmtMove(r.ai), r.result, fmtMove(r.expected_human)];
      for (const c of cells) { const td = document.createElement('td'); td.textContent = c; tr.appendChild(td); }
      body.appendChild(tr);
    }

    $('lastUpdated').textContent = 'Last updated: ' + new Date().toLocaleTimeString();
  }

  async function refresh() {
    if (!sessionId || busy) return;
    busy = true;
    try {
      const [state, pred] = await Promise.all([
        api('/api/sessions/' + encodeURIComponent(sessionId)),
        api('/api/sessions/' + encodeURIComponent(sessionId) + '/prediction'),
      ]);
      render(state, pred);
      setStatus('Watching ' + sessionId);
      setMsg('');
    } catch (e) {
      setStatus('Error');
      setMsg((e && e.message) ? e.message : String(e));
    } finally {
      busy = false;
    }
  }

  function startWatching(id) {
    sessionId = (id || '').trim();
    $('sessionInput').value = sessionId;
    if (timer) { clearInterval(timer); timer = null; }
    if (!sessionId) {
      setStatus('Idle');
      setMsg('Enter a session ID from the player page.');
      return;
    }
    const url = new URL(location.href);
    url.searchParams.set('session', sessionId);
    history.replaceState(null, '', url.toString());
    setStatus('Connecting...');
    refresh();
    timer = setInterval(refresh, POLL_INTERVAL_MS);
  }

  function init() {
    $('watchBtn').addEventListener('click', () => startWatching($('sessionInput').value));
    $('sessionInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') startWatching($('sessionInput').value); });
    const params = new URLSearchParams(location.search);
    const fromUrl = params.get('session') || '';
    if (fromUrl) startWatching(fromUrl);
    else { setStatus('Idle'); setMsg('Open from the player page link, or paste a session ID.'); }
  }

  init();
})();
