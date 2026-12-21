import { APP_CONFIG } from './config.js';

(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const { emojis: EMOJI, labels: LABELS, moves: MOVES } = APP_CONFIG.ui;
  const POLL_INTERVAL_MS = APP_CONFIG.viewer.pollIntervalMs;
  const RECENT_LIMIT = APP_CONFIG.viewer.recentLimit || 60;
  let sessionId = '';
  let timer = null;
  let busy = false;

  function fmtMove(move) {
    if (!move) return '-';
    const label = LABELS && LABELS[move] ? LABELS[move] : move;
    return (EMOJI[move] || '') + ' ' + label;
  }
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

  function setStatus(text) { const el = $('status'); if (el) el.textContent = text; }
  function setMsg(text) { const el = $('msg'); if (el) el.textContent = text || ''; }

  function renderBars(containerId, values, totalBase) {
    const el = $(containerId);
    if (!el) return;
    el.textContent = '';
    const total = totalBase != null ? Math.max(1, totalBase) : 1;
    for (const move of MOVES) {
      const raw = values && values[move] ? values[move] : 0;
      const isProb = totalBase == null;
      const width = isProb ? Math.round(raw * 100) : Math.round((raw / total) * 100);
      const row = document.createElement('div');
      row.className = 'prob-row';
      const label = document.createElement('span');
      label.textContent = fmtMove(move);
      const track = document.createElement('div');
      track.className = 'track';
      const fill = document.createElement('div');
      fill.className = 'fill' + (isProb ? '' : ' alt');
      fill.style.width = width + '%';
      track.appendChild(fill);
      const val = document.createElement('span');
      val.textContent = isProb ? (pct(raw) + '%') : String(raw);
      row.append(label, track, val);
      el.appendChild(row);
    }
  }

  function computeTransitionsFromRecent(recent) {
    const t = { rock: { rock: 0, paper: 0, scissors: 0 }, paper: { rock: 0, paper: 0, scissors: 0 }, scissors: { rock: 0, paper: 0, scissors: 0 } };
    for (let i = 0; i < recent.length - 1; i++) {
      const prev = recent[i] && recent[i].human;
      const next = recent[i + 1] && recent[i + 1].human;
      if (t[prev] && typeof t[prev][next] === 'number') t[prev][next] += 1;
    }
    return t;
  }

  function renderHeatmap(state) {
    const container = $('heatmapRows');
    if (!container) return;
    container.textContent = '';

    const recent = (state.recent || []).slice().sort((a, b) => (a.round || 0) - (b.round || 0));
    const transitions = state.transitions || computeTransitionsFromRecent(recent);
    const lastHuman = recent.length ? recent[recent.length - 1].human : null;

    for (const prev of MOVES) {
      const row = document.createElement('div');
      row.className = 'hm-row' + (prev === lastHuman ? ' active' : '');

      const moveCell = document.createElement('div');
      moveCell.className = 'hm-move';
      moveCell.textContent = fmtMove(prev);
      row.appendChild(moveCell);

      const counts = (transitions[prev] || {});
      const total = MOVES.reduce((sum, m) => sum + (counts[m] || 0), 0);

      for (const next of MOVES) {
        const count = counts[next] || 0;
        const p = total > 0 ? (count / total) : 0;
        const cell = document.createElement('div');
        const hot = total > 0 && p >= 0.5 && count > 0;
        const warm = !hot && total > 0 && p >= 0.25 && count > 0;
        cell.className = 'hm-cell' + (hot ? ' hot' : (warm ? ' warm' : ''));
        const pctEl = document.createElement('div');
        pctEl.className = 'pct';
        pctEl.textContent = Math.round(p * 100) + '%';
        const cntEl = document.createElement('div');
        cntEl.className = 'cnt';
        cntEl.textContent = count + '/' + total;
        cell.append(pctEl, cntEl);
        row.appendChild(cell);
      }

      container.appendChild(row);
    }
  }

  function render(state, pred) {
    setText('nextRound', pred.next_round);
    setText('roundsPlayed', pred.rounds_played);
    setText('aiKind', pred.ai_kind);
    setText('predMove', (LABELS && LABELS[pred.expected_human]) ? LABELS[pred.expected_human] : (pred.expected_human || '-'));
    setText('predEmoji', EMOJI[pred.expected_human] || '❔');
    setText('predConf', pct(pred.confidence) + '%');
    setText('trusted', pred.trusted_strategy || '-');
    renderBars('probBars', pred.probs || { rock: 0, paper: 0, scissors: 0 }, null);

    const habits = state.habits || { rock: 0, paper: 0, scissors: 0 };
    const total = (habits.rock || 0) + (habits.paper || 0) + (habits.scissors || 0);
    renderBars('habitBars', habits, total);

    let most = '-';
    if (total > 0) {
      const top = MOVES.slice().sort((a, b) => (habits[b] || 0) - (habits[a] || 0))[0];
      most = fmtMove(top) + ' (' + (habits[top] || 0) + '/' + total + ')';
    }
    setText('mostPlayed', most);

    const recent = (state.recent || []).slice().sort((a, b) => (a.round || 0) - (b.round || 0));
    const last = recent.length ? recent[recent.length - 1] : null;
    setText('lastHuman', last ? fmtMove(last.human) : '-');
    setText('lastResult', last ? ((last.result || '-') + ' (round ' + last.round + ')') : '-');
    const s = state.score || { human: 0, ai: 0, draw: 0 };
    setText('score', (s.human || 0) + ' / ' + (s.ai || 0) + ' / ' + (s.draw || 0));

    renderHeatmap(state);

    const body = $('history');
    if (body) {
      body.textContent = '';
      for (const r of recent.slice().reverse()) {
        const tr = document.createElement('tr');
        const cells = [r.round, fmtMove(r.human), fmtMove(r.ai), r.result, fmtMove(r.expected_human)];
        for (const c of cells) { const td = document.createElement('td'); td.textContent = c; tr.appendChild(td); }
        body.appendChild(tr);
      }
    }

    setText('lastUpdated', 'Last updated: ' + new Date().toLocaleTimeString());
  }

  function setText(id, value) { const el = $(id); if (el) el.textContent = String(value); }

  async function refresh() {
    if (!sessionId || busy) return;
    busy = true;
    try {
      const [state, pred] = await Promise.all([
        api('/api/sessions/' + encodeURIComponent(sessionId) + '?recent=' + encodeURIComponent(String(RECENT_LIMIT))),
        api('/api/sessions/' + encodeURIComponent(sessionId) + '/prediction'),
      ]);
      render(state, pred);
      setStatus('Live');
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
    if (timer) { clearInterval(timer); timer = null; }
    if (!sessionId) {
      setStatus('Idle');
      setMsg('Open this dashboard from the player page link to follow the active local session.');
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
    const poll = $('pollMs');
    if (poll) poll.textContent = (POLL_INTERVAL_MS / 1000).toFixed(1) + 's';
    const wrap = $('viewerHistoryWrap');
    const maxH = APP_CONFIG.viewer && APP_CONFIG.viewer.historyLogMaxHeightPx;
    if (wrap && maxH) wrap.style.maxHeight = String(maxH) + 'px';
    const params = new URLSearchParams(location.search);
    const fromUrl = params.get('session') || '';
    if (fromUrl) startWatching(fromUrl);
    else { setStatus('Idle'); setMsg('Open this dashboard from the player page link to follow the active local session.'); }
  }

  init();
})();
