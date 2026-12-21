"""Game service: one session per player, the AI state per session, and logging of every round."""
import random
import threading
import uuid
from collections import Counter

from .ai import MOVES, ai_choose, make_ai, result, trusted_name


class SessionState:
    def __init__(self, ai_kind, rng):
        self.ai_kind = ai_kind
        self.rng = rng
        self.predictor = make_ai(ai_kind)
        self.score = Counter()
        self.round_no = 0  # rounds already played
        # The AI's move for the NEXT round is chosen now, before the human moves.
        # It is never sent to the client until the round has been played.
        self.pending = None
        self.choose_next()

    def choose_next(self):
        self.pending = ai_choose(self.predictor, self.rng)


class GameService:
    def __init__(self, db, seed=None):
        self.db = db
        self._lock = threading.RLock()
        self._sessions = {}
        self._seed_rng = random.Random(seed)

    def _new_rng(self):
        return random.Random(self._seed_rng.random())

    def create_session(self, ai_kind="ensemble", rng=None):
        with self._lock:
            make_ai(ai_kind)  # raises ValueError for an unknown kind
            session_id = uuid.uuid4().hex[:8]
            self.db.create_session(session_id, ai_kind)
            self._sessions[session_id] = SessionState(ai_kind, rng or self._new_rng())
            return {"session_id": session_id, "ai_kind": ai_kind, "round": 1}

    def _load(self, session_id):
        """Returns the in-memory state. After a server restart it is rebuilt by replaying the logged rounds."""
        state = self._sessions.get(session_id)
        if state:
            return state
        row = self.db.get_session(session_id)
        if not row:
            raise KeyError(session_id)
        state = SessionState(row["ai_kind"], self._new_rng())
        for r in self.db.rounds_for(session_id):
            state.predictor.update(r["human"], r["ai"])
            state.score[r["result"]] += 1
            state.round_no = r["round_no"]
        state.choose_next()
        self._sessions[session_id] = state
        return state

    def play(self, session_id, human_move, source="button"):
        if human_move not in MOVES:
            raise ValueError("Unknown move: %r" % (human_move,))
        with self._lock:
            state = self._load(session_id)
            ai_move, predicted, probs = state.pending  # already decided before this move arrived
            trusted = trusted_name(state.predictor)
            outcome = result(human_move, ai_move)
            state.round_no += 1
            state.score[outcome] += 1
            self.db.add_round(session_id, state.round_no, human_move, ai_move, predicted, outcome,
                              probs, trusted, source)
            state.predictor.update(human_move, ai_move)
            state.choose_next()
            return {
                "session_id": session_id,
                "round": state.round_no,
                "human": human_move,
                "ai": ai_move,
                "result": outcome,
                "expected_human": predicted,
                "confidence": round(probs[MOVES.index(predicted)], 3),
                "probs": {m: round(p, 3) for m, p in zip(MOVES, probs)},
                "trusted_strategy": trusted,
                "score": self._score(state),
            }

    @staticmethod
    def _score(state):
        return {"human": state.score["human"], "ai": state.score["ai"], "draw": state.score["draw"]}

    def prediction(self, session_id):
        """Prediction for the next human move (transparency view). Does NOT expose the AI's committed next move."""
        with self._lock:
            state = self._load(session_id)
            _ai_move, predicted, probs = state.pending
            return {
                "session_id": session_id,
                "ai_kind": state.ai_kind,
                "rounds_played": state.round_no,
                "next_round": state.round_no + 1,
                "expected_human": predicted,
                "confidence": round(probs[MOVES.index(predicted)], 3),
                "probs": {m: round(p, 3) for m, p in zip(MOVES, probs)},
                "trusted_strategy": trusted_name(state.predictor),
            }

    def state(self, session_id, recent=10):
        try:
            recent_n = int(recent)
        except (TypeError, ValueError):
            recent_n = 10
        recent_n = max(1, min(recent_n, 200))

        with self._lock:
            state = self._load(session_id)
            rounds = self.db.rounds_for(session_id)

        habits = Counter(r["human"] for r in rounds)
        transitions = {m: {n: 0 for n in MOVES} for m in MOVES}
        human_moves = [r["human"] for r in rounds]
        for prev_move, next_move in zip(human_moves, human_moves[1:]):
            if prev_move in transitions and next_move in transitions[prev_move]:
                transitions[prev_move][next_move] += 1

        return {
            "session_id": session_id,
            "ai_kind": state.ai_kind,
            "rounds_played": state.round_no,
            "score": self._score(state),
            "habits": {m: habits.get(m, 0) for m in MOVES},
            "transitions": transitions,
            "recent": [
                {"round": r["round_no"], "human": r["human"], "ai": r["ai"], "result": r["result"],
                 "expected_human": r["predicted"]}
                for r in rounds[-recent_n:]
            ],
        }
