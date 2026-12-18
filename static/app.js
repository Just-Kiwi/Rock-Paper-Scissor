import { APP_CONFIG } from './config.js';

(function () {
  'use strict';

  const { keyToMove: KEYS, emojis: EMOJI, resultLabels: WHO, moves: MOVES } = APP_CONFIG.ui;
  const KEY = APP_CONFIG.storage.sessionKey;
  const CAMERA = APP_CONFIG.camera;
  const GESTURE_TO_MOVE = CAMERA.gestureToMove;
  const MIN_CONFIDENCE = CAMERA.minConfidence;
  const STABLE_FRAMES = CAMERA.stableFrames;
  const SUBMIT_COOLDOWN_MS = CAMERA.submitCooldownMs;
  const $ = (id) => document.getElementById(id);

  let sid = null;
  let busy = false;
  let mode = 'buttons';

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
  };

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

  function updateViewerLink() {
    const link = $('viewerLink');
    if (!link) return;
    const href = sid ? ('/viewer?session=' + encodeURIComponent(sid)) : '/viewer';
    link.href = href;
    link.textContent = sid ? ('open prediction view (' + sid + ')') : 'open prediction view';
  }

  async function copyViewerLink() {
    const href = sid ? (location.origin + '/viewer?session=' + encodeURIComponent(sid)) : (location.origin + '/viewer');
    const status = $('copyStatus');
    try {
      await navigator.clipboard.writeText(href);
      if (status) status.textContent = 'Viewer link copied.';
    } catch (e) {
      if (status) status.textContent = 'Copy failed. Link: ' + href;
    }
  }

  function renderState(state) {
    $('sid').textContent = state.session_id;
    updateViewerLink();
    const s = state.score;
    $('score').textContent = 'Score: You ' + s.human + ' | AI ' + s.ai + ' | Draws ' + s.draw;

    const total = Math.max(1, state.habits.rock + state.habits.paper + state.habits.scissors);
    const habits = $('habits');
    habits.textContent = '';
    for (const move of MOVES) {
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
    updateViewerLink();
    $('result').textContent = 'Pick your move.';
    $('expect').textContent = '';
    say('');
    const copyStatus = $('copyStatus');
    if (copyStatus) copyStatus.textContent = '';
    await refresh();
  }

  function setChoicesDisabled(disabled) {
    document.querySelectorAll('.choice').forEach((b) => (b.disabled = disabled));
  }

  function updateCameraUI() {
    const startBtn = $('cameraStart');
    const stopBtn = $('cameraStop');
    const lockBtn = $('cameraLock');
    startBtn.disabled = cam.starting || cam.running;
    stopBtn.disabled = !cam.running && !cam.starting;
    const canLock = cam.running && !!cam.stableMove && !busy && Date.now() >= cam.cooldownUntil;
    lockBtn.disabled = !canLock;
    lockBtn.textContent = busy ? 'Playing...' : 'Lock & play';
  }

  function maybeAutoLockStableMove(move, score) {
    if (!autoLockEnabled() || busy || !cam.running) return;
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
    void play(move, 'camera');
  }

  function setCameraStatus(text) { $('cameraStatus').textContent = text; }
  function setCameraDetection(move, confidence, note) {
    $('cameraDetected').textContent = move ? (EMOJI[move] + ' ' + move) : '-';
    $('cameraConfidence').textContent = Math.round((confidence || 0) * 100) + '%';
    $('cameraStability').textContent = note || 'Waiting...';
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
    setCameraDetection(null, 0, 'Waiting...');
    updateCameraUI();
  }

  function stopCameraLoop() {
    if (cam.rafId) { cancelAnimationFrame(cam.rafId); cam.rafId = null; }
  }

  function syncOverlaySize() {
    const video = $('cameraVideo');
    const canvas = $('cameraOverlay');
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
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width || 0, canvas.height || 0);
  }

  function drawLandmarks(result) {
    const { canvas } = syncOverlaySize();
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const show = $('showLandmarks');
    if (!show || !show.checked) {
      ctx.restore();
      return;
    }

    const landmarksList = result && result.landmarks ? result.landmarks : [];
    if (!landmarksList.length || !cam.drawingUtils) {
      ctx.restore();
      return;
    }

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
    video.srcObject = null;
    cam.lastVideoTime = -1;
    clearOverlay();
    resetCameraDetection();
    setCameraStatus('Camera off.');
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
          baseOptions: {
            modelAssetPath: CAMERA.modelAssetPath,
            delegate: CAMERA.delegate,
          },
          runningMode: 'VIDEO',
          numHands: CAMERA.numHands,
        });
      } catch (e) {
        // Fallback for browsers/devices without GPU delegate support.
        cam.recognizer = await GestureRecognizer.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath: CAMERA.modelAssetPath,
          },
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

    setCameraDetection(move, score, autoLockEnabled() ? 'Stable. Preparing auto-lock...' : 'Stable. Ready to lock.');
    maybeAutoLockStableMove(move, score);
    updateCameraUI();
  }

  function detectLoop() {
    if (!cam.running) return;
    const video = $('cameraVideo');
    if (cam.recognizer && video.readyState >= 2 && video.currentTime !== cam.lastVideoTime) {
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

  async function play(move, source) {
    if (busy) return;
    busy = true;
    setChoicesDisabled(true);
    updateCameraUI();
    say('');
    try {
      let r;
      try {
        r = await api('/api/sessions/' + sid + '/moves', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ move: move, source: source || 'button' }),
        });
      } catch (e) {
        if (e.status !== 404) throw e;
        await newSession(); // the server no longer knows this session
        r = await api('/api/sessions/' + sid + '/moves', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ move: move, source: source || 'button' }),
        });
      }
      $('result').textContent = WHO[r.result] + ': you ' + r.human + ', AI ' + r.ai;
      $('expect').textContent = 'Prediction transparency is shown on the viewer dashboard (Person 2).';
      await refresh();
      if (source === 'camera') {
        cam.cooldownUntil = Date.now() + SUBMIT_COOLDOWN_MS;
        cam.stableMove = null;
        cam.stableCount = 0;
        cam.lastCandidate = null;
        cam.autoLockDeadline = null;
        cam.autoLockMove = null;
        cam.autoLockArmed = false; // require gesture to change/clear before auto-locking again
        setCameraDetection(null, 0, 'Move played. Show next sign...');
      }
    } catch (e) {
      say('Something went wrong: ' + e.message);
    } finally {
      busy = false;
      setChoicesDisabled(false);
      updateCameraUI();
    }
  }

  async function lockCameraMove() {
    if (!cam.running || !cam.stableMove || busy) return;
    const move = cam.stableMove;
    cam.autoLockArmed = false;
    cam.autoLockDeadline = null;
    cam.autoLockMove = null;
    await play(move, 'camera');
  }

  async function setMode(next) {
    mode = next;
    const isCamera = mode === 'camera';
    $('cameraPanel').classList.toggle('hidden', !isCamera);
    $('buttonChoices').classList.toggle('hidden', isCamera);
    $('modeButtons').classList.toggle('active', !isCamera);
    $('modeCamera').classList.toggle('active', isCamera);
    $('modeButtons').setAttribute('aria-pressed', String(!isCamera));
    $('modeCamera').setAttribute('aria-pressed', String(isCamera));
    $('result').textContent = isCamera ? 'Start the camera and show your move.' : 'Pick your move.';
    if (!isCamera) {
      stopCamera();
    } else {
      setCameraStatus('Camera off. Press Start camera.');
      resetCameraDetection();
      updateCameraUI();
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

      document.querySelectorAll('.choice').forEach((b) => b.addEventListener('click', () => play(b.dataset.move, 'button')));
      $('newPlayer').addEventListener('click', () => newSession().catch((e) => say(e.message)));
      $('copyViewerLink').addEventListener('click', () => copyViewerLink());
      $('modeButtons').addEventListener('click', () => setMode('buttons'));
      $('modeCamera').addEventListener('click', () => setMode('camera'));
      $('cameraStart').addEventListener('click', () => startCamera());
      $('cameraStop').addEventListener('click', () => stopCamera());
      $('cameraLock').addEventListener('click', () => lockCameraMove().catch((e) => say(e.message)));
      $('showLandmarks').addEventListener('change', () => { if (!$('showLandmarks').checked) clearOverlay(); });
      const autoLockToggle = $('autoLock');
      if (autoLockToggle) {
        autoLockToggle.checked = !!CAMERA.autoLockEnabled;
        autoLockToggle.addEventListener('change', () => {
          cam.autoLockDeadline = null;
          cam.autoLockMove = null;
          cam.autoLockArmed = true;
          if (cam.running && cam.stableMove && !busy) {
            handleDetectionResult({ gestures: [[{ categoryName: Object.keys(GESTURE_TO_MOVE).find(k => GESTURE_TO_MOVE[k] === cam.stableMove) || '', score: 1 }]] });
          } else {
            updateCameraUI();
          }
        });
      }
      $('cameraVideo').addEventListener('loadedmetadata', syncOverlaySize);
      document.addEventListener('keydown', (event) => {
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        if (event.target && (event.target.tagName === 'SELECT' || event.target.tagName === 'INPUT')) return;
        const move = KEYS[event.key.toLowerCase()];
        if (move) play(move, mode === 'camera' ? 'camera' : 'button');
      });
      window.addEventListener('beforeunload', stopCamera);
      document.addEventListener('visibilitychange', () => { if (document.hidden && mode !== 'camera') stopCamera(); });

      await setMode('buttons');
      updateCameraUI();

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
