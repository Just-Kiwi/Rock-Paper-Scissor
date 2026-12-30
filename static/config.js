// Centralised frontend configuration (edit values here).
// This file is imported by static/app.js and static/viewer.js.

export const APP_CONFIG = {
  storage: {
    sessionKey: 'rps_session_id',
    // AI brain chosen on the viewer dashboard; the player page follows it.
    brainKey: 'rps_ai_kind',
  },

  ui: {
    // Keyboard shortcuts for moves (player page).
    keyToMove: { '1': 'rock', '2': 'paper', '3': 'scissors' },
    moves: ['rock', 'paper', 'scissors'],
    emojis: { rock: '✊', paper: '✋', scissors: '✌️' },
    labels: { rock: 'Rock', paper: 'Paper', scissors: 'Scissors' },
    resultLabels: { draw: 'Draw', ai: 'AI wins', human: 'You win' },
    resultHeadlines: {
      draw: 'STALEMATE!',
      ai: 'THE AI WINS THIS ROUND!',
      human: 'YOU OUTSMARTED THE AI!',
    },

    // Default player input mode on page load. Webcam is first to mimic the reference UI.
    defaultInputMode: 'camera', // 'camera' | 'buttons'
    // Display/order preference for mode controls.
    inputModeOrder: ['camera', 'buttons'],
  },

  game: {
    // Best-of-N match mode. Set enabled to false to hide match flow.
    matchEnabled: true,
    // 0 = endless play (default): the tally keeps counting and play never locks.
    defaultMatchRounds: 0,
    matchRoundOptions: [5, 10, 15],
    // Milestone streak banner (every N wins in a row).
    streakCelebrationEvery: 3,
    // Delay before next countdown round in an auto-play match (ms).
    autoNextRoundDelayMs: 700,
    // Delay before retrying a round when no gesture is detected at SHOOT (ms).
    autoRetryDelayMs: 1600,
    // Reveal banner duration before controls unlock (ms).
    revealDurationMs: 1400,
    // Inactivity timeout on the player page (ms): any click/tap/keypress resets
    // the timer; after this long without activity the page returns to the title
    // page (/) so the next visitor starts clean. 0 disables the timeout.
    idleReturnToTitleMs: 90000,

    // Compact "Last N" history ribbon (reference-style).
    historyRibbonLimit: 12,
  },

  sound: {
    // Default sound state (user can toggle in UI; stored in localStorage).
    enabledByDefault: true,
    storageKey: 'rps_sound_enabled',
    volume: 0.12,
  },

  camera: {
    // Gesture -> move mapping from MediaPipe Gesture Recognizer labels.
    gestureToMove: { Closed_Fist: 'rock', Open_Palm: 'paper', Victory: 'scissors' },
    // Gesture assigned colours (used for both hand landmarks and the "Detected" text/badge).
    // Matches the reference: Rock = magenta, Paper = emerald, Scissors = cyan.
    gestureColors: { rock: '#ff007f', paper: '#00ff9d', scissors: '#00f0ff' },
    minConfidence: 0.6,
    stableFrames: 6,

    // Start camera/model automatically on page load when camera mode is the default.
    // true = the permission prompt (or, once granted, a live camera) happens on
    // entering /play — no "Start camera" click needed.
    autoStartOnLoad: true,

    // Countdown "Play round" flow (camera mode).
    countdownEnabled: true,
    countdownSteps: ['3', '2', '1', 'SHOOT!'],
    countdownStepMs: 680,
    shootHoldMs: 220,
    // Accept a recently detected gesture if the exact SHOOT frame flickers.
    recentGestureGraceMs: 450,

    // MediaPipe model/assets
    visionBundleUrl: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/+esm',
    wasmRootUrl: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm',
    modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task',
    numHands: 1,
    delegate: 'GPU',

    // getUserMedia video constraints (16:9 wide FOV like the reference, so
    // hand gestures stay in frame).
    video: {
      facingMode: 'user',
      width: { ideal: 1280 },
      height: { ideal: 720 },
    },

    // Landmark overlay styling (canvas pixels). Colours are overridden per gesture by gestureColors above.
    // No glow/shadow so the skeleton stays clear without covering the user's hand.
    overlay: {
      connectorColor: '#00E5A8',
      connectorLineWidth: 3,
      landmarkColor: '#FFFA72',
      landmarkLineWidth: 1,
      landmarkRadius: 3,
    },
  },

  viewer: {
    pollIntervalMs: 1500,
    // How many recent rounds to fetch for the dashboard heatmap/transparency.
    recentLimit: 60,
    // Compact "Last N" history ribbon (reference-style).
    recentRibbonLimit: 12,
    // Curated AI brains shown in the dashboard selector (backend offers more
    // kinds via /api/ai-kinds; these three tell the full showcase story).
    brains: [
      { id: 'ensemble', label: 'Ensemble (recommended)', desc: 'Runs frequency + pattern models and trusts whichever predicts you best right now.' },
      { id: 'markov1', label: 'Pattern: last move (Markov-1)', desc: 'Predicts your next move from your last move — exactly the heatmap below.' },
      { id: 'random', label: 'Random (fairness baseline)', desc: 'Pure chance — about 33% AI win rate. Proves the AI is not cheating.' },
    ],
  },
};
