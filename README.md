# Rock-Paper-Scissors vs AI (2-page web app + camera + CLI)

An AI that learns your habits while you play Rock-Paper-Scissors.

This project includes:
- **Player page (Person 1):** gamified arcade-style play screen (buttons / keyboard / camera), with score, streak, best-of-N match mode, round history, sound effects, and camera countdown/auto-lock.
- **Prediction dashboard (Person 2):** live read-only gamified dashboard showing the model's next-move prediction and pattern signals (probabilities, habits, transition heatmap, recent rounds).
- **FastAPI backend + SQLite logging** (server-side AI/game state is the source of truth).
- **Terminal CLI client**

## Prerequisites

- **Python 3.10+** (tested with Python 3.12)
- `pip`
- Optional: a webcam + browser camera permission (for camera mode)
- Optional: internet access on the first camera-model load (MediaPipe model assets load from CDN in the browser)

## Quick start (Windows PowerShell, recommended)

Open PowerShell in the project folder:

```powershell
python -m venv .venv
```

### Option A (recommended): run without activating the venv

This avoids PowerShell execution-policy issues (`Activate.ps1 cannot be loaded...`).

```powershell
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.\.venv\Scripts\python.exe run.py
```

### Option B: activate the venv in PowerShell

If script execution is blocked, allow scripts for **this PowerShell window only**:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\.venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt
python run.py
```

### Mac/Linux

```bash
cd /path/to/Rock-Paper-Scissor
python -m venv .venv
source .venv/bin/activate
pip install -r requirements-dev.txt
python run.py
```

## Start the server (details)

`run.py` starts the FastAPI app with these defaults:

- Host: `127.0.0.1` (override with `HOST`)
- Port: `8000` (override with `PORT`)
- Database: `data/rps.db` (override with `RPS_DB`)

Example (custom port, PowerShell):

```powershell
$env:PORT="8001"
.\.venv\Scripts\python.exe run.py
```

Stop the server with `Ctrl+C`.

## Open the 2 pages

After the server starts, open:

- **Player page (Person 1):** `http://127.0.0.1:8000/` (or `http://localhost:8000/`)
- **Prediction dashboard (Person 2):** `http://127.0.0.1:8000/viewer?session=<SESSION_ID>`
- **API docs (Swagger):** `http://127.0.0.1:8000/docs`
- **Health check:** `http://127.0.0.1:8000/health`

### Recommended 2-person demo flow

1. Person 1 opens the **Player page** (`/`) and starts playing.
2. Person 1 opens the **Person 2 dashboard** from the "Two Players" panel on the Player page (the link includes the session ID).
3. Person 2 opens that link in another tab/browser/device.
4. Person 2 sees live prediction transparency (predicted **human next move**, confidence, probabilities, trusted strategy, habit patterns, transition heatmap) and can **switch the AI brain** (Ensemble / Markov-1 / Random baseline) — the player page follows the new session automatically.
5. The AI's committed next move is **not** revealed on the viewer page (fair-play design).

## How to play (Player page)

### Buttons / keyboard

- Click the on-screen buttons, or press:
  - `1` = Rock
  - `2` = Paper
  - `3` = Scissors

### Camera mode (browser hand-sign recognition)

The player page opens in **Webcam (Camera)** mode by default, with **Buttons / Keyboard** as the second option (configurable in `static/config.js`).

1. On the Player page, click **Start camera** and allow browser camera permission.
2. Show a clear hand sign:
   - ✊ `Closed_Fist` = rock
   - ✋ `Open_Palm` = paper
   - ✌️ `Victory` = scissors
3. Use one of these round flows:
   - **Play round (countdown):** press **Play round** (or `Space`) for a 3-2-1-SHOOT countdown, then hold your sign at **SHOOT**.
   - **Auto-lock (default):** hold a stable sign and it auto-plays after the configured delay.

Notes:
- By default the app selects webcam mode first but does **not** auto-start the camera on page load (`camera.autoStartOnLoad: false`), so there is no immediate permission prompt.
- The **Start camera** button appears in the camera area for quick access; detection runs **locally in your browser** (on-device) and no video/images are uploaded to the backend.
- The **Show landmark** toggle displays hand landmarks for debugging/visibility.
- The **Auto-lock** toggle enables/disables automatic submission after a stable gesture.
- During an active countdown, the countdown owns the round (auto-lock submission is paused to prevent double-submits).
- Camera rounds are submitted to the same API with `source: "camera"`.
- If camera/model loading fails (no camera, permission denied, or no internet for model assets), switch to **Buttons / Keyboard** and use buttons/keys `1,2,3`.

### Gamified match features

- **Scoreboard:** You / AI / Draws, rounds played, and AI win rate (decisive rounds).
- **Streaks:** current win streak and best streak (session-based UI feedback).
- **Best-of-N match mode:** default 10 rounds (configurable in `static/config.js`), with progress and end-of-match summary.
- **Auto-play match:** arm it in the controls row (with its own rounds selector) and the 3-2-1-SHOOT countdown rounds chain automatically; an arena `MATCH: X / N` badge and a round-aware countdown announce progress, and a full-screen summary ends the match.
- **Sound effects:** Web Audio tones for countdown/result events, with a mute toggle (saved in browser local storage).
- **Reference-style history:** a compact "Last 12" recent-rounds ribbon on the player page, and on the Person 2 dashboard a 3x3 Markov chain heatmap (human-move transitions) plus the same Last 12 ribbon.
- **Last-round result:** win, loss and draw outcomes appear in the right-hand status panel, so the result never covers the webcam view.
- **Fair-play indicator:** the player page shows that the AI move is locked before the round resolves, but it does **not** reveal the AI's committed move. Prediction details remain on the viewer dashboard.

## Play from the terminal (CLI)

Keep the server running in one terminal, then open a second terminal in the same project folder.

PowerShell (no venv activation):

```powershell
.\.venv\Scripts\python.exe cli.py play
.\.venv\Scripts\python.exe cli.py new
.\.venv\Scripts\python.exe cli.py move 1 --session <SESSION_ID>
.\.venv\Scripts\python.exe cli.py stats
```

If the venv is activated:

```bash
python cli.py play                      # interactive: type 1, 2 or 3, q to quit
python cli.py new                       # start a session and print its id
python cli.py move rock --session ID    # play one round (1, 2, 3 also work)
python cli.py stats                     # totals for all players
```

## API (main endpoints)

| Call | What it does |
|---|---|
| `POST /api/sessions` | Create a new session. Body: `{"ai_kind":"ensemble"}` (optional). |
| `POST /api/sessions/{id}/moves` | Play a round. Body: `{"move":"rock","source":"button"}` (`source`: `button`, `camera`, `terminal`). |
| `GET /api/sessions/{id}?recent=10` | Session score, habits, recent rounds, and human move transitions (for visualisation). `recent` is optional (1-200). |
| `GET /api/sessions/{id}/prediction` | Prediction transparency (Person 2): predicted **human** next move, confidence, probabilities, trusted strategy. Does **not** reveal the AI's committed next move. |
| `GET /api/stats` | Aggregate stats across players. |
| `GET /api/export.csv` | Export all logged rounds as CSV. |
| `GET /api/ai-kinds` | List available AI strategies. |
| `GET /health` | Health check (`{"status":"ok"}`). |

## Configuration (centralised)

This project uses two config layers:

- **Backend/runtime settings:** `.env` (local) + `rps/config.py` (single loader/defaults source)
- **Frontend tuning settings (browser):** `static/config.js`

### 1) Backend/runtime config (`.env`)

Create a local `.env` from the template:

```powershell
Copy-Item .env.example .env
```

Available values (`.env.example`):

```env
# Server
HOST=127.0.0.1
PORT=8000

# Database (SQLite path; relative to project root or absolute)
RPS_DB=data/rps.db

# CLI defaults
CLI_BASE_URL=http://127.0.0.1:8000
CLI_TIMEOUT_SECONDS=10
```

Notes:
- `.env` is optional; defaults are used if it is missing.
- `.env` is gitignored (do not commit secrets/local machine settings). Commit `.env.example` instead.
- `run.py`, `rps/main.py`, and `cli.py` read settings via `rps/config.py`.

### 2) Frontend tuning config (`static/config.js`)

Edit `static/config.js` to change browser-side behaviour in one place, including:

- **UI:** key mappings, move labels/emojis, result labels/headlines, `defaultInputMode`, `inputModeOrder`
- **Game (new):** `matchEnabled`, `defaultMatchRounds`, `matchRoundOptions`, `streakCelebrationEvery`, `autoNextRoundDelayMs`, `revealDurationMs`, `historyRibbonLimit` (Last N ribbon on the player page)
- **Sound (new):** `enabledByDefault`, `storageKey`, `volume`
- **Camera:** gesture mapping, confidence/stability/cooldown, auto-lock (`autoLockEnabled`, `autoLockDelayMs`), `autoStartOnLoad`
- **Camera countdown (new):** `countdownEnabled`, `countdownSteps`, `countdownStepMs`, `shootHoldMs`, `recentGestureGraceMs`
- **Camera model/assets:** MediaPipe vision bundle/wasm/model URLs, delegate, video constraints
- **Camera overlay:** connector/landmark colours, line width, radius
- **Viewer (new):** `pollIntervalMs`, `recentLimit` (how many recent rounds to fetch for the dashboard/heatmap), `recentRibbonLimit` (Last N ribbon)

Example: hand landmark connector thickness is controlled by:

```js
overlay: {
  connectorLineWidth: 7,
}
```

After changing `static/*.js`, do a hard refresh in the browser (`Ctrl+F5`) to avoid cached JS.

## Check that it works (tests)

```powershell
.\.venv\Scripts\python.exe -m pytest -q
```

## Project structure

Folder names (kept as common conventions):
- `rps/` = Python backend package named after the game (**R**ock-**P**aper-**S**cissors). Contains game/AI logic, API, DB, and backend config.
- `static/` = frontend web files served by FastAPI (HTML/CSS/JS for the browser pages).

```text
rps/          Backend Python package (game/AI/API)
  ai.py       rules, predictors, and ensemble logic
  config.py   centralised backend/runtime config loader (.env defaults)
  db.py       SQLite storage and statistics
  game.py     session/game service and AI state
  main.py     FastAPI app and routes
static/       Frontend web files (served by FastAPI)
  index.html  player page (Person 1)
  app.js      player page logic
  viewer.html prediction dashboard (Person 2, includes the AI-brain selector)
  viewer.js   viewer dashboard logic
  config.js   centralised frontend tuning config
  theme.css   shared neon theme for both pages
cli.py        terminal client
tests/        automated tests
```

## Notes

- **Fair play:** the server chooses the AI's move for the next round before the human move is submitted.
- **Transparency:** the viewer page shows the model's prediction of the human's next move (not the AI's hidden next move).
- **Privacy:** no names, images, or video are stored. Camera recognition runs in the browser.
