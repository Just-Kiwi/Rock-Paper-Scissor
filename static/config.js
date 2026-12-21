// Centralised frontend configuration (edit values here).
// This file is imported by static/app.js and static/viewer.js.

export const APP_CONFIG = {
  storage: {
    sessionKey: 'rps_session_id',
  },

  ui: {
    // Keyboard shortcuts for moves (Person 1 / player page).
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
    defaultMatchRounds: 10,
    matchRoundOptions: [5, 10, 15],
    // Milestone streak banner (every N wins in a row).
    streakCelebrationEvery: 3,
    // Delay before camera auto-next round in a match (ms).
    autoNextRoundDelayMs: 900,
    // Reveal banner duration before controls unlock (ms).
    revealDurationMs: 1400,

    // Compact history display (prevents long sessions from stretching the page).
    historyRibbonLimit: 12,
    historyTableLimit: 12,
    historyLogMaxHeightPx: 220,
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
    minConfidence: 0.6,
    stableFrames: 6,
    submitCooldownMs: 1500,

    // Auto-lock: when a gesture stays stable long enough, submit it automatically.
    // During an active countdown, countdown owns the round and auto-lock submission is paused.
    autoLockEnabled: true,
    autoLockDelayMs: 1200,

    // Start camera/model automatically on page load when camera mode is the default.
    // false = select webcam mode first but wait for "Start camera" (no immediate permission prompt).
    autoStartOnLoad: false,

    // Countdown "Play round" flow (camera mode).
    countdownEnabled: true,
    countdownSteps: ['3', '2', '1', 'SHOOT!'],
    countdownStepMs: 700,
    shootHoldMs: 220,
    // Accept a recently detected gesture if the exact SHOOT frame flickers.
    recentGestureGraceMs: 450,

    // MediaPipe model/assets
    visionBundleUrl: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/+esm',
    wasmRootUrl: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm',
    modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task',
    numHands: 1,
    delegate: 'GPU',

    // getUserMedia video constraints
    video: {
      facingMode: 'user',
      width: { ideal: 960 },
      height: { ideal: 720 },
    },

    // Landmark overlay styling (canvas pixels). Increase connectorLineWidth for thicker lines.
    overlay: {
      connectorColor: '#00E5A8',
      connectorLineWidth: 7,
      landmarkColor: '#FFFA72',
      landmarkLineWidth: 1,
      landmarkRadius: 3,
    },
  },

  viewer: {
    pollIntervalMs: 1500,
    // How many recent rounds to fetch for the dashboard table/ribbon/heatmap.
    recentLimit: 60,
    // Fixed-height scroll area for the recent rounds table (prevents long sessions from stretching the page).
    historyLogMaxHeightPx: 260,
  },
};
