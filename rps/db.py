"""SQLite storage for sessions and rounds. Only game data is stored: no names, no images, no video."""
import os
import sqlite3
import threading
from datetime import datetime, timezone

SCHEMA = """
CREATE TABLE IF NOT EXISTS sessions (
    id          TEXT PRIMARY KEY,
    ai_kind     TEXT NOT NULL,
    created_at  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS rounds (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id  TEXT NOT NULL REFERENCES sessions(id),
    round_no    INTEGER NOT NULL,
    human       TEXT NOT NULL,
    ai          TEXT NOT NULL,
    predicted   TEXT NOT NULL,
    result      TEXT NOT NULL,
    p_rock      REAL NOT NULL,
    p_paper     REAL NOT NULL,
    p_scissors  REAL NOT NULL,
    trusted     TEXT NOT NULL,
    source      TEXT NOT NULL,
    created_at  TEXT NOT NULL,
    UNIQUE (session_id, round_no)
);
"""

ROUND_COLUMNS = ["session_id", "round_no", "human", "ai", "predicted", "result",
                 "p_rock", "p_paper", "p_scissors", "trusted", "source", "created_at"]


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def pct(part, whole):
    return round(100.0 * part / whole, 1) if whole else 0.0


class Database:
    def __init__(self, path):
        if path != ":memory:":
            folder = os.path.dirname(os.path.abspath(path))
            os.makedirs(folder, exist_ok=True)
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(path, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        with self._lock:
            self._conn.executescript(SCHEMA)
            self._conn.commit()

    def close(self):
        with self._lock:
            self._conn.close()

    # ---- sessions ----
    def create_session(self, session_id, ai_kind):
        with self._lock:
            self._conn.execute("INSERT INTO sessions (id, ai_kind, created_at) VALUES (?, ?, ?)",
                               (session_id, ai_kind, now_iso()))
            self._conn.commit()

    def get_session(self, session_id):
        with self._lock:
            row = self._conn.execute("SELECT * FROM sessions WHERE id = ?", (session_id,)).fetchone()
        return dict(row) if row else None

    # ---- rounds ----
    def add_round(self, session_id, round_no, human, ai, predicted, result, probs, trusted, source):
        with self._lock:
            self._conn.execute(
                "INSERT INTO rounds (session_id, round_no, human, ai, predicted, result, "
                "p_rock, p_paper, p_scissors, trusted, source, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                (session_id, round_no, human, ai, predicted, result,
                 round(probs[0], 4), round(probs[1], 4), round(probs[2], 4), trusted, source, now_iso()))
            self._conn.commit()

    def rounds_for(self, session_id):
        with self._lock:
            rows = self._conn.execute("SELECT * FROM rounds WHERE session_id = ? ORDER BY round_no",
                                      (session_id,)).fetchall()
        return [dict(r) for r in rows]

    def all_rounds(self):
        with self._lock:
            rows = self._conn.execute("SELECT %s FROM rounds ORDER BY id" % ", ".join(ROUND_COLUMNS)).fetchall()
        return [dict(r) for r in rows]

    # ---- statistics for the dashboard ----
    def stats(self):
        with self._lock:
            c = self._conn
            sessions = c.execute("SELECT COUNT(*) FROM sessions").fetchone()[0]
            total = c.execute("SELECT COUNT(*) FROM rounds").fetchone()[0]
            by_result = {r["result"]: r["n"] for r in
                         c.execute("SELECT result, COUNT(*) AS n FROM rounds GROUP BY result")}
            moves = {r["human"]: r["n"] for r in
                     c.execute("SELECT human, COUNT(*) AS n FROM rounds GROUP BY human")}
            first = {r["human"]: r["n"] for r in
                     c.execute("SELECT human, COUNT(*) AS n FROM rounds WHERE round_no = 1 GROUP BY human")}
            sources = {r["source"]: r["n"] for r in
                       c.execute("SELECT source, COUNT(*) AS n FROM rounds GROUP BY source")}
            per_ai = c.execute(
                "SELECT s.ai_kind AS kind, COUNT(*) AS n, SUM(r.result = 'ai') AS ai_wins "
                "FROM rounds r JOIN sessions s ON s.id = r.session_id GROUP BY s.ai_kind").fetchall()
        ai_wins, human_wins, draws = by_result.get("ai", 0), by_result.get("human", 0), by_result.get("draw", 0)
        return {
            "sessions": sessions,
            "rounds": total,
            "ai_win_pct": pct(ai_wins, total),
            "human_win_pct": pct(human_wins, total),
            "draw_pct": pct(draws, total),
            "human_moves": {m: moves.get(m, 0) for m in ("rock", "paper", "scissors")},
            "first_moves": {m: first.get(m, 0) for m in ("rock", "paper", "scissors")},
            "by_source": sources,
            "by_ai": {r["kind"]: {"rounds": r["n"], "ai_win_pct": pct(r["ai_wins"] or 0, r["n"])} for r in per_ai},
        }
