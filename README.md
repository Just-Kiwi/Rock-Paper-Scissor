# Scissors-Paper-Stone vs AI: backend, buttons website, and camera mode

An AI that learns your habits while you play. The app includes a **backend API**, a **terminal client**, a **button/keyboard website**, and a **camera mode** (browser hand-sign recognition).

## Run it

You need Python 3.10 or newer.

```
python -m venv .venv
.venv\Scripts\activate          (Windows)      source .venv/bin/activate   (Mac/Linux)
pip install -r requirements-dev.txt
python run.py
```

Open **http://localhost:8000**.
- **Buttons mode:** click the buttons, or press keys **1** (rock), **2** (paper), **3** (scissors).
- **Camera mode:** click **Camera**, then **Start camera**, allow camera permission, show ✊/✋/✌️, and press **Lock & play** (the detected sign is submitted as `source: "camera"`).

Interactive API page (you can try every call without the terminal): **http://localhost:8000/docs**

Rounds are saved in `data/rps.db` (SQLite). Stop with Ctrl+C. Delete the `data` folder to start with a clean database.

## Play from the terminal

Keep the server running in one terminal and open a second one:

```
python cli.py play                      # interactive: type 1, 2 or 3, q to quit
python cli.py new                       # start a session and print its id
python cli.py move rock --session ID    # play one round (1, 2, 3 also work)
python cli.py stats                     # totals for all players
```

The same with curl (Mac/Linux/Git Bash):

```
curl -X POST localhost:8000/api/sessions -H "Content-Type: application/json" -d '{"ai_kind":"ensemble"}'
curl -X POST localhost:8000/api/sessions/ID/moves -H "Content-Type: application/json" -d '{"move":"rock"}'
curl localhost:8000/api/stats
curl localhost:8000/api/export.csv
```

In Windows PowerShell, use `python cli.py ...` or the `/docs` page instead of curl.

## Check that it works

```
python -m pytest
```

The 25 tests cover the game rules, the AI learning a pattern, being unable to beat a random player, input validation, the database, restarting the server without losing the AI's learning, and the "AI commits first" rule.

## API

| Call | What it does |
|---|---|
| `POST /api/sessions` | New player. Body `{"ai_kind": "ensemble"}` (optional). Returns `session_id`. |
| `POST /api/sessions/{id}/moves` | Play a round. Body `{"move": "rock", "source": "button"}`. `source` is `button`, `camera` or `terminal`. |
| `GET /api/sessions/{id}` | Score, habit counts and recent rounds for one player |
| `GET /api/stats` | Totals for all players: rounds, win rates, move and first-move counts |
| `GET /api/export.csv` | Every logged round, for analysis in Colab |
| `GET /api/ai-kinds` | Available AI brains |
| `GET /health` | `{"status": "ok"}` |

Each reply to a move also contains what the AI expected, its confidence, the three probabilities, and which strategy it trusted.

## How it is built

```
rps/ai.py     rules, predictors and the ensemble (no web code, so Colab can import it too)
rps/db.py     SQLite storage and statistics
rps/game.py   sessions, the AI's state per player, logging
rps/main.py   web API and the website
static/       the buttons page
cli.py        terminal client
tests/        automated tests
```

**Fair play:** after every round the server picks the AI's move for the next round. That move is never sent to the page, and the page's move cannot change it. A test checks this.

**Restarts:** the AI's learning is rebuilt from the saved rounds, so a restarted server continues where it stopped.

**Data stored:** a random session id, the moves, the AI's prediction and a timestamp. No names, pictures or video.

## Camera mode (browser hand-sign recognition)

Camera mode uses **MediaPipe Gesture Recognizer** in the browser (on-device). It detects hand gestures from your webcam and maps them to moves:

- ✊ `Closed_Fist` -> `rock`
- ✋ `Open_Palm` -> `paper`
- ✌️ `Victory` -> `scissors`

How to use:
1. Open the app and click **Camera**.
2. Click **Start camera** and allow browser camera permission.
3. Hold a clear hand sign until it shows as **Stable**.
4. Click **Lock & play** to submit that move.

Notes:
- Detection runs locally in your browser (no video/images are uploaded to the server).
- The move is sent to the same API: `POST /api/sessions/{id}/moves` with `{"move":"paper","source":"camera"}`.
- If camera/model loading fails (permissions, no camera, or no internet for model assets), use Buttons mode / keys **1,2,3**.

## Docker (not tested yet)

```
docker compose up --build
```

Then open http://localhost:8000. Please try this on the borrowed laptop early. If Docker is not allowed there, `python run.py` works without it.

## Using the AI in Colab

Upload the `rps` folder to Colab and use `from rps.ai import make_ai, ai_choose, result`. Use `/api/export.csv` to analyse the rounds you collected.
