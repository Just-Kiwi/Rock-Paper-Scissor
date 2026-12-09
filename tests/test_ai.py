import random

import pytest

from rps.ai import AI_KINDS, BEATS, MOVES, Frequency, ai_choose, make_ai, result, trusted_name


def test_result_table():
    expected = {
        ("rock", "rock"): "draw", ("paper", "paper"): "draw", ("scissors", "scissors"): "draw",
        ("rock", "paper"): "ai", ("paper", "scissors"): "ai", ("scissors", "rock"): "ai",
        ("rock", "scissors"): "human", ("paper", "rock"): "human", ("scissors", "paper"): "human",
    }
    for (human, ai), outcome in expected.items():
        assert result(human, ai) == outcome


def play(kind, player, rounds, seed=0):
    rng = random.Random(seed)
    predictor = make_ai(kind)
    history, outcomes = [], []
    for _ in range(rounds):
        ai_move, _, _ = ai_choose(predictor, rng)  # AI commits first
        human = player(history, rng)
        outcomes.append(result(human, ai_move))
        predictor.update(human, ai_move)
        history.append((human, ai_move))
    return outcomes, predictor


def cycler(history, rng):
    if not history:
        return "rock"
    return MOVES[(MOVES.index(history[-1][0]) + 1) % 3]


def random_player(history, rng):
    return rng.choice(MOVES)


@pytest.mark.parametrize("kind", ["markov1", "markov2", "ensemble"])
def test_learns_a_simple_cycle(kind):
    outcomes, _ = play(kind, cycler, 80)
    late = outcomes[20:]
    assert late.count("ai") / len(late) > 0.9


def test_cannot_beat_a_random_player():
    outcomes, _ = play("ensemble", random_player, 3000, seed=3)
    rate = outcomes.count("ai") / len(outcomes)
    assert 0.28 < rate < 0.38


def test_ai_counters_the_move_it_predicts():
    predictor = Frequency()
    for _ in range(10):
        predictor.update("rock", "scissors")
    ai_move, predicted, probs = ai_choose(predictor, random.Random(0))
    assert predicted == "rock"
    assert ai_move == BEATS["rock"] == "paper"
    assert probs[0] > probs[1] and probs[0] > probs[2]


def test_ensemble_trusts_a_pattern_model_against_a_cycle():
    _, predictor = play("ensemble", cycler, 60)
    name = trusted_name(predictor)
    assert name.startswith("Pattern")


@pytest.mark.parametrize("kind", list(AI_KINDS))
def test_probabilities_are_valid(kind):
    _, predictor = play(kind, random_player, 50, seed=7)
    probs = predictor.probs()
    assert len(probs) == 3
    assert abs(sum(probs) - 1) < 1e-9
    assert all(p > 0 for p in probs)


def test_unknown_ai_kind_is_rejected():
    with pytest.raises(ValueError):
        make_ai("magic")
