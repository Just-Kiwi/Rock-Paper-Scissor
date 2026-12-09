"""Game rules and the AI predictors. No web or database code lives here,
so the notebook, the backend and (later) the camera mode can all import it."""
import random
from collections import defaultdict, deque

MOVES = ["rock", "paper", "scissors"]  # "stone" in the local name of the game
BEATS = {"rock": "paper", "paper": "scissors", "scissors": "rock"}  # BEATS[x] is the move that beats x


def result(human, ai):
    """Returns "draw", "ai" (the AI wins) or "human" (the human wins)."""
    if human == ai:
        return "draw"
    return "ai" if BEATS[human] == ai else "human"


class Predictor:
    """Base class. Every predictor gives a probability for the human's NEXT move
    and learns from each finished round."""

    name = "Random guess"

    def __init__(self):
        self.hist = []  # list of (human, ai)

    def probs(self):
        return [1 / 3, 1 / 3, 1 / 3]  # no information: all moves equally likely

    def update(self, human, ai):
        self.hist.append((human, ai))


class Frequency(Predictor):
    """Predicts the move the human plays most often (optionally only the last `window` moves)."""

    def __init__(self, window=None):
        super().__init__()
        self.recent = deque(maxlen=window) if window else deque()
        self.name = "Frequency (last %d)" % window if window else "Frequency (all moves)"

    def probs(self):
        counts = [self.recent.count(m) + 1 for m in MOVES]  # +1 smoothing
        total = sum(counts)
        return [c / total for c in counts]

    def update(self, human, ai):
        self.recent.append(human)
        super().update(human, ai)


class Markov(Predictor):
    """Looks at the last `order` rounds and learns what the human tends to play next."""

    def __init__(self, order=1, use_ai=False):
        super().__init__()
        self.order = order
        self.use_ai = use_ai  # also look at the AI's moves (captures "after I lose I switch")
        self.counts = defaultdict(lambda: [1, 1, 1])
        if use_ai:
            self.name = "Pattern: last result"
        else:
            self.name = "Pattern: last move" if order == 1 else "Pattern: last %d moves" % order

    def _context(self):
        last = self.hist[-self.order:]
        return tuple(last) if self.use_ai else tuple(h for h, _ in last)

    def probs(self):
        if len(self.hist) < self.order:
            return [1 / 3, 1 / 3, 1 / 3]
        counts = self.counts[self._context()]
        total = sum(counts)
        return [c / total for c in counts]

    def update(self, human, ai):
        if len(self.hist) >= self.order:
            self.counts[self._context()][MOVES.index(human)] += 1
        super().update(human, ai)


class Ensemble(Predictor):
    """Runs several predictors and trusts whichever has predicted best recently."""

    name = "Ensemble"

    def __init__(self, members, decay=0.9):
        super().__init__()
        self.members = members
        self.decay = decay
        self.scores = [0.0] * len(members)

    def best(self):
        return max(range(len(self.members)), key=lambda i: self.scores[i])

    def trusted(self):
        return self.members[self.best()].name

    def probs(self):
        return self.members[self.best()].probs()

    def update(self, human, ai):
        index = MOVES.index(human)
        for i, member in enumerate(self.members):
            # reward = the probability the member gave to the move that really happened
            self.scores[i] = self.decay * self.scores[i] + member.probs()[index]
            member.update(human, ai)
        super().update(human, ai)


def make_ensemble():
    return Ensemble([Frequency(), Frequency(window=10), Markov(1), Markov(2), Markov(1, use_ai=True)])


AI_KINDS = {
    "ensemble": make_ensemble,
    "random": Predictor,
    "frequency": lambda: Frequency(),
    "frequency_recent": lambda: Frequency(10),
    "markov1": lambda: Markov(1),
    "markov2": lambda: Markov(2),
    "last_result": lambda: Markov(1, use_ai=True),
}


def make_ai(kind):
    if kind not in AI_KINDS:
        raise ValueError("Unknown AI kind: %r (choose from %s)" % (kind, ", ".join(AI_KINDS)))
    return AI_KINDS[kind]()


def trusted_name(predictor):
    return predictor.trusted() if isinstance(predictor, Ensemble) else predictor.name


def ai_choose(predictor, rng):
    """The AI commits to its move BEFORE it sees the human's move.
    Returns (ai_move, predicted_human_move, probabilities)."""
    probs = predictor.probs()
    top = max(probs)
    best = [i for i, p in enumerate(probs) if abs(p - top) < 1e-9]  # ties are broken randomly
    predicted = MOVES[rng.choice(best)]
    return BEATS[predicted], predicted, probs
