(function () {
  'use strict';

  const KEY = 'rps_session_id';
  const KEYS = { r: 'rock', p: 'paper', s: 'scissors' };
  const WHO = { draw: 'Draw', ai: 'AI wins', human: 'You win' };
  const EMOJI = { rock: '✊', paper: '✋', scissors: '✌️' };
  const $ = (id) => document.getElementById(id);

  let sid = null;
  let busy = false;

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
  function store(value) { try { localStorage.setItem(KEY, value); } catch (e) { /* page still works without it */ } }
  function say(text) { $('message').textContent = text || ''; }

  function renderState(state) {
    $('sid').textContent = state.session_id;
    const s = state.score;
    $('score').textContent = 'Score: You ' + s.human + ' | AI ' + s.ai + ' | Draws ' + s.draw;

    const total = Math.max(1, state.habits.rock + state.habits.paper + state.habits.scissors);
    const habits = $('habits');
    habits.textContent = '';
    for (const move of ['rock', 'paper', 'scissors']) {
      const row = document.createElement('div');
      row.className = 'bar-row';
      const name = document.createElement('span');
      name.textContent = EMOJI[move] + ' ' + move;
      const track = document.createElement('div');
      track.className = 'bar-track';
      const fill = document.createElement('div');
      fill.className = 'bar-fill';
      fill.style.width = Math.round((100 * state.habits[move]) / total) + '%';
      track.appendChild(fill);
      const count = document.createElement('span');
      count.textContent = state.habits[move];
      row.append(name, track, count);
      habits.appendChild(row);
    }

    const body = $('history');
    body.textContent = '';
    for (const r of state.recent.slice().reverse()) {
      const tr = document.createElement('tr');
      for (const text of [r.round, r.human, r.ai, WHO[r.result]]) {
        const td = document.createElement('td');
        td.textContent = text;
        tr.appendChild(td);
      }
      body.appendChild(tr);
    }
  }

  async function renderGlobal() {
    try {
      const g = await api('/api/stats');
      $('global').textContent = g.rounds
        ? g.sessions + ' players, ' + g.rounds + ' rounds. AI wins ' + g.ai_win_pct + '%, people win ' + g.human_win_pct + '%, draws ' + g.draw_pct + '%.'
        : 'No rounds played yet.';
    } catch (e) { $('global').textContent = '-'; }
  }

  async function refresh() {
    renderState(await api('/api/sessions/' + sid));
    renderGlobal();
  }

  async function newSession() {
    const created = await api('/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ai_kind: $('aiKind').value || 'ensemble' }),
    });
    sid = created.session_id;
    store(sid);
    $('result').textContent = 'Pick your move.';
    $('expect').textContent = '';
    say('');
    await refresh();
  }

  async function play(move) {
    if (busy) return;
    busy = true;
    document.querySelectorAll('.choice').forEach((b) => (b.disabled = true));
    say('');
    try {
      let r;
      try {
        r = await api('/api/sessions/' + sid + '/moves', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ move: move, source: 'button' }),
        });
      } catch (e) {
        if (e.status !== 404) throw e;
        await newSession(); // the server no longer knows this session
        r = await api('/api/sessions/' + sid + '/moves', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ move: move, source: 'button' }),
        });
      }
      $('result').textContent = WHO[r.result] + ': you ' + r.human + ', AI ' + r.ai;
      $('expect').textContent = 'The AI expected you to play ' + r.expected_human + ' (' + Math.round(r.confidence * 100) + '%) using: ' + r.trusted_strategy;
      await refresh();
    } catch (e) {
      say('Something went wrong: ' + e.message);
    } finally {
      busy = false;
      document.querySelectorAll('.choice').forEach((b) => (b.disabled = false));
    }
  }

  async function start() {
    try {
      const kinds = await api('/api/ai-kinds');
      const select = $('aiKind');
      for (const kind of kinds.ai_kinds) {
        const option = document.createElement('option');
        option.value = kind;
        option.textContent = kind;
        select.appendChild(option);
      }
      select.value = 'ensemble';
      select.addEventListener('change', () => newSession().catch((e) => say(e.message)));

      document.querySelectorAll('.choice').forEach((b) => b.addEventListener('click', () => play(b.dataset.move)));
      $('newPlayer').addEventListener('click', () => newSession().catch((e) => say(e.message)));
      document.addEventListener('keydown', (event) => {
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        if (event.target && (event.target.tagName === 'SELECT' || event.target.tagName === 'INPUT')) return;
        const move = KEYS[event.key.toLowerCase()];
        if (move) play(move);
      });

      const old = stored();
      if (old) {
        try { sid = old; await refresh(); return; } catch (e) { /* unknown session: start a new one */ }
      }
      await newSession();
    } catch (e) {
      say('Cannot reach the game server: ' + e.message);
    }
  }

  start();
})();
