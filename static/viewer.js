import { APP_CONFIG } from './config.js';

(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const { emojis: EMOJI, labels: LABELS, moves: MOVES } = APP_CONFIG.ui;
  const POLL_INTERVAL_MS = APP_CONFIG.viewer.pollIntervalMs;
  const RECENT_LIMIT = APP_CONFIG.viewer.recentLimit || 60;
  const RIBBON_LIMIT = APP_CONFIG.viewer.recentRibbonLimit || 12;
  const BRAINS = APP_CONFIG.viewer.brains || [];
  const BRAIN_BY_ID = Object.fromEntries(BRAINS.map((b) => [b.id, b]));
  const SESSION_KEY = APP_CONFIG.storage.sessionKey;
  const BRAIN_KEY = APP_CONFIG.storage.brainKey;
  let sessionId = '';
  let timer = null;
  let busy = false;
  let stickyNote = ''; // persistent status note (e.g. "session switched") that survives polling

  function brainLabel(kind) {
    const brain = BRAIN_BY_ID[kind];
    return brain ? brain.label : (kind || '-');
  }
  function brainDesc(kind) {
    const brain = BRAIN_BY_ID[kind];
    return brain ? brain.desc : 'Custom brain selected through the API.';
  }

  function fmtMove(move) {
    if (!move) return '-';
    const label = LABELS && LABELS[move] ? LABELS[move] : move;
    return (EMOJI[move] || '') + ' ' + label;
  }
  function pct(v) { return Math.round((v || 0) * 100); }

  async function api(path, options) {
    const r = await fetch(path, options);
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

  function renderMarkovHeatmap(state) {
    const recent = (state.recent || []).slice().sort((a, b) => (a.round || 0) - (b.round || 0));
    const transitions = state.transitions || computeTransitionsFromRecent(recent);
    const lastMove = recent.length > 0 ? recent[recent.length - 1].human : null;

    for (const prev of MOVES) {
      // Highlight the row corresponding to the player's most recent move
      const rowEl = $('row-' + prev);
      if (rowEl) {
        if (prev === lastMove) {
          rowEl.classList.add('bg-cyan-500/10', 'ring-1', 'ring-cyan-400/50');
        } else {
          rowEl.classList.remove('bg-cyan-500/10', 'ring-1', 'ring-cyan-400/50');
        }
      }

      const rowCounts = transitions[prev] || { rock: 0, paper: 0, scissors: 0 };
      const rowTotal = (rowCounts.rock || 0) + (rowCounts.paper || 0) + (rowCounts.scissors || 0);

      for (const next of MOVES) {
        const cell = $('cell-' + prev + '-' + next);
        if (!cell) continue;

        const count = rowCounts[next] || 0;
        const prob = rowTotal > 0 ? count / rowTotal : 0;
        const pctVal = Math.round(prob * 100);

        const pctDiv = cell.children[0];
        const cntDiv = cell.children[1];
        pctDiv.textContent = `${pctVal}%`;
        cntDiv.textContent = `${count}/${rowTotal}`;

        if (rowTotal === 0) {
          cell.style.backgroundColor = 'rgba(15, 23, 42, 0.72)';
          cell.style.borderColor = 'rgba(51, 65, 85, 0.6)';
          pctDiv.className = 'font-mono font-bold text-xs sm:text-sm text-slate-400';
          cntDiv.className = 'font-mono text-[10px] text-slate-500';
        } else {
          // Glow stronger magenta/cyan as probability approaches 100%
          const alpha = (0.1 + prob * 0.55).toFixed(2);
          const isDominant = prob >= 0.5 && count > 0;
          cell.style.backgroundColor = isDominant
            ? `rgba(255, 0, 127, ${alpha})`
            : `rgba(0, 240, 255, ${(0.08 + prob * 0.4).toFixed(2)})`;
          cell.style.borderColor = isDominant
            ? `rgba(255, 0, 127, ${Math.min(1, 0.35 + prob * 0.65).toFixed(2)})`
            : `rgba(0, 240, 255, ${Math.min(1, 0.25 + prob * 0.55).toFixed(2)})`;
          pctDiv.className = isDominant
            ? 'font-mono font-bold text-xs sm:text-sm text-white glow-magenta'
            : 'font-mono font-bold text-xs sm:text-sm text-cyan-200';
          cntDiv.className = 'font-mono text-[10px] text-slate-200/80';
        }
      }
    }
  }

  function renderHistoryRibbon(state) {
    const ribbon = $('historyRibbon');
    if (!ribbon) return;
    setText('historyRibbonLabel', 'LAST ' + RIBBON_LIMIT);
    const recent = (state.recent || []).slice().sort((a, b) => (a.round || 0) - (b.round || 0)).slice(-RIBBON_LIMIT).reverse();
    if (recent.length === 0) {
      ribbon.innerHTML = '<span class="text-xs text-slate-500 italic">No rounds played yet...</span>';
      return;
    }

    ribbon.innerHTML = recent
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

  function render(state, pred) {
    setText('nextRound', pred.next_round);
    setText('roundsPlayed', pred.rounds_played);
    setText('aiKind', brainLabel(pred.ai_kind));
    setText('predMove', (LABELS && LABELS[pred.expected_human]) ? LABELS[pred.expected_human] : (pred.expected_human || '-'));
    setText('predEmoji', EMOJI[pred.expected_human] || '❔');
    setText('predConf', pct(pred.confidence) + '%');
    setText('trusted', pred.trusted_strategy || '-');
    renderBars('probBars', pred.probs || { rock: 0, paper: 0, scissors: 0 }, null);
    syncBrainSelect(pred.ai_kind);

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

    renderMarkovHeatmap(state);
    renderHistoryRibbon(state);

    setText('lastUpdated', 'Last updated: ' + new Date().toLocaleTimeString());
  }

  function setText(id, value) { const el = $(id); if (el) el.textContent = String(value); }

  // ---------- AI brain selector (the viewer controls the model) ----------
  function syncBrainSelect(kind) {
    const sel = $('aiBrain');
    if (!sel) return;
    if (BRAIN_BY_ID[kind] && sel.value !== kind) sel.value = kind;
    setText('aiBrainDesc', brainDesc(sel.value || kind));
  }

  async function switchBrain(kind) {
    const brain = BRAIN_BY_ID[kind];
    setStatus('Switching...');
    setMsg('');
    const created = await api('/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ai_kind: kind }),
    });
    // Hand the new session (and brain choice) to the player page.
    try {
      localStorage.setItem(SESSION_KEY, created.session_id);
      localStorage.setItem(BRAIN_KEY, kind);
    } catch (e) { /* ignore storage errors */ }
    startWatching(created.session_id);
    stickyNote = 'New session started with ' + (brain ? brain.label : kind) + '. Score and history reset.';
    setMsg(stickyNote);
  }

  function populateBrainSelect() {
    const sel = $('aiBrain');
    if (!sel) return;
    sel.textContent = '';
    for (const brain of BRAINS) {
      const option = document.createElement('option');
      option.value = brain.id;
      option.textContent = brain.label;
      sel.appendChild(option);
    }
    try {
      const saved = localStorage.getItem(BRAIN_KEY);
      if (saved && BRAIN_BY_ID[saved]) sel.value = saved;
    } catch (e) { /* ignore */ }
    setText('aiBrainDesc', brainDesc(sel.value));
    sel.addEventListener('change', () => {
      const kind = sel.value;
      setText('aiBrainDesc', brainDesc(kind));
      switchBrain(kind).catch((e) => {
        setStatus('Error');
        setMsg('Could not switch brain: ' + ((e && e.message) || e));
        refresh();
      });
    });
  }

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
      setMsg(stickyNote);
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
    populateBrainSelect();
    const params = new URLSearchParams(location.search);
    const fromUrl = params.get('session') || '';
    if (fromUrl) startWatching(fromUrl);
    else { setStatus('Idle'); setMsg('Open this dashboard from the player page link to follow the active local session.'); }
  }

  init();
})();
