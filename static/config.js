// Centralized frontend configuration (edit values here).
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
    resultLabels: { draw: 'Draw', ai: 'AI wins', human: 'You win' },
  },

  camera: {
    // Gesture -> move mapping from MediaPipe Gesture Recognizer labels.
    gestureToMove: { Closed_Fist: 'rock', Open_Palm: 'paper', Victory: 'scissors' },
    minConfidence: 0.6,
    stableFrames: 6,
    submitCooldownMs: 1500,

    // Auto-lock: when a gesture stays stable long enough, submit it automatically.
    autoLockEnabled: true,
    autoLockDelayMs: 1200,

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
  },
};
