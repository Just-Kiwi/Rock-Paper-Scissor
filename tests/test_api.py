import random

import pytest
from fastapi.testclient import TestClient

from rps.ai import MOVES, result
from rps.db import Database
from rps.game import GameService
from rps.main import create_app

CYCLE = ["rock", "paper", "scissors"]


@pytest.fixture()
def client():
    with TestClient(create_app(":memory:", seed=1)) as c:
        yield c


def new_session(client, ai_kind="ensemble"):
    response = client.post("/api/sessions", json={"ai_kind": ai_kind})
    assert response.status_code == 201
    return response.json()["session_id"]


def test_health(client):
    assert client.get("/health").json() == {"status": "ok"}


def test_create_session(client):
    body = client.post("/api/sessions").json()
    assert body["ai_kind"] == "ensemble"
    assert body["round"] == 1
    assert len(body["session_id"]) == 8


def test_play_a_round(client):
    sid = new_session(client)
    r = client.post("/api/sessions/%s/moves" % sid, json={"move": "rock"}).json()
    assert r["round"] == 1 and r["human"] == "rock"
    assert r["ai"] in MOVES
    assert r["result"] == result("rock", r["ai"])
    assert r["expected_human"] in MOVES
    assert abs(sum(r["probs"].values()) - 1) < 0.01
    assert sum(r["score"].values()) == 1
    r2 = client.post("/api/sessions/%s/moves" % sid, json={"move": "paper"}).json()
    assert r2["round"] == 2 and sum(r2["score"].values()) == 2


def test_validation_and_errors(client):
    sid = new_session(client)
    assert client.post("/api/sessions/%s/moves" % sid, json={"move": "lizard"}).status_code == 422
    assert client.post("/api/sessions/%s/moves" % sid, json={}).status_code == 422
    assert client.post("/api/sessions/%s/moves" % sid, json={"move": "rock", "source": "magic"}).status_code == 422
    assert client.post("/api/sessions/nope/moves", json={"move": "rock"}).status_code == 404
    assert client.get("/api/sessions/nope").status_code == 404
    assert client.post("/api/sessions", json={"ai_kind": "magic"}).status_code == 422


def test_state_endpoint(client):
    sid = new_session(client)
    for move in ["rock", "rock", "paper"]:
        client.post("/api/sessions/%s/moves" % sid, json={"move": move})
    state = client.get("/api/sessions/%s" % sid).json()
    assert state["rounds_played"] == 3
    assert state["habits"] == {"rock": 2, "paper": 1, "scissors": 0}
    assert len(state["recent"]) == 3
    assert sum(state["score"].values()) == 3
    # Additive fields for dashboard visualisations (no AI committed move exposed).
    assert state["transitions"]["rock"]["rock"] == 1
    assert state["transitions"]["rock"]["paper"] == 1
    assert state["transitions"]["paper"]["rock"] == 0

    limited = client.get("/api/sessions/%s?recent=2" % sid).json()
    assert len(limited["recent"]) == 2
    assert [r["round"] for r in limited["recent"]] == [2, 3]


def test_ai_learns_a_cycle_through_the_api(client):
    sid = new_session(client)
    wins = 0
    for i in range(60):
        r = client.post("/api/sessions/%s/moves" % sid, json={"move": CYCLE[i % 3]}).json()
        if i >= 30 and r["result"] == "ai":
            wins += 1
    assert wins >= 27  # at least 90% of the last 30 rounds


def test_state_survives_a_server_restart(tmp_path):
    path = str(tmp_path / "rps.db")
    with TestClient(create_app(path, seed=2)) as first:
        sid = new_session(first)
        for i in range(30):
            first.post("/api/sessions/%s/moves" % sid, json={"move": CYCLE[i % 3]})
        before = first.get("/api/sessions/%s" % sid).json()
    with TestClient(create_app(path, seed=3)) as second:  # a "restarted" server using the same database file
        after = second.get("/api/sessions/%s" % sid).json()
        assert after["rounds_played"] == before["rounds_played"] == 30
        assert after["score"] == before["score"]
        wins = 0
        for i in range(30, 40):
            r = second.post("/api/sessions/%s/moves" % sid, json={"move": CYCLE[i % 3]}).json()
            assert r["round"] == i + 1
            wins += r["result"] == "ai"
        assert wins >= 9  # the AI still knows the pattern after the restart


def test_ai_commits_before_it_sees_the_human_move():
    def make(seed):
        service = GameService(Database(":memory:"))
        sid = service.create_session("ensemble", rng=random.Random(seed))["session_id"]
        for i in range(10):
            service.play(sid, CYCLE[i % 3])
        return service, sid

    service_a, sid_a = make(5)
    service_b, sid_b = make(5)
    move_a = service_a.play(sid_a, "rock")["ai"]
    move_b = service_b.play(sid_b, "paper")["ai"]  # a different human move in round 11
    assert move_a == move_b


def test_stats_and_csv_export(client):
    sid = new_session(client)
    client.post("/api/sessions/%s/moves" % sid, json={"move": "rock", "source": "camera"})
    client.post("/api/sessions/%s/moves" % sid, json={"move": "paper"})
    client.post("/api/sessions/%s/moves" % sid, json={"move": "rock"})
    stats = client.get("/api/stats").json()
    assert stats["sessions"] == 1 and stats["rounds"] == 3
    assert abs(stats["ai_win_pct"] + stats["human_win_pct"] + stats["draw_pct"] - 100) < 0.3
    assert stats["human_moves"] == {"rock": 2, "paper": 1, "scissors": 0}
    assert stats["first_moves"]["rock"] == 1
    assert stats["by_source"] == {"camera": 1, "button": 2}
    assert stats["by_ai"]["ensemble"]["rounds"] == 3
    csv_text = client.get("/api/export.csv").text.strip().splitlines()
    assert csv_text[0].startswith("session_id,round_no,human,ai")
    assert len(csv_text) == 4


def test_prediction_endpoint_shows_human_prediction_not_ai_move(client):
    sid = new_session(client)
    client.post("/api/sessions/%s/moves" % sid, json={"move": "rock"})
    client.post("/api/sessions/%s/moves" % sid, json={"move": "paper"})
    body = client.get("/api/sessions/%s/prediction" % sid).json()
    assert body["session_id"] == sid
    assert body["rounds_played"] == 2
    assert body["next_round"] == 3
    assert body["expected_human"] in MOVES
    assert body["trusted_strategy"]
    assert set(body["probs"].keys()) == {"rock", "paper", "scissors"}
    assert abs(sum(body["probs"].values()) - 1) < 0.01
    # Transparency endpoint must not reveal the AI's committed next move.
    assert "ai" not in body
    assert "ai_move" not in body
    assert "planned" not in body


def test_website_and_docs_are_served(client):
    # "/" is the title/hook page; the game itself lives at "/play".
    assert client.get("/").status_code == 200
    assert "TAP TO PLAY" in client.get("/").text
    assert client.get("/play").status_code == 200
    assert "Scissors" in client.get("/play").text
    assert client.get("/static/app.js").status_code == 200
    assert client.get("/static/theme.css").status_code == 200
    assert client.get("/viewer").status_code == 200
    assert "Mind Reader Dashboard" in client.get("/viewer").text
    assert client.get("/static/viewer.js").status_code == 200
    assert client.get("/docs").status_code == 200
