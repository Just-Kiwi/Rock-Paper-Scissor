"""Web API and website. Start it with:  python run.py   (or: uvicorn rps.main:create_app --factory)"""
import csv
import io
import os
from typing import Literal

from fastapi import FastAPI, HTTPException, Response
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .ai import AI_KINDS
from .config import RPS_DB
from .db import ROUND_COLUMNS, Database
from .game import GameService

STATIC_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "static")


class NewSession(BaseModel):
    ai_kind: str = "ensemble"


class MoveIn(BaseModel):
    move: Literal["rock", "paper", "scissors"]
    # Where the move came from. The camera mode will send "camera".
    source: Literal["button", "camera", "terminal"] = "button"


def create_app(db_path=None, seed=None):
    db = Database(db_path or RPS_DB)
    service = GameService(db, seed=seed)
    app = FastAPI(title="Scissors-Paper-Stone AI", version="0.1.0",
                  description="Play against an AI that learns your habits. Every round is logged for the dashboard.")
    app.state.service = service
    app.state.db = db

    @app.get("/health")
    def health():
        return {"status": "ok"}

    @app.get("/v1/models", include_in_schema=False)
    def v1_models():
        # Benign response for local tools that probe OpenAI-compatible endpoints.
        return {"object": "list", "data": []}

    @app.post("/api/sessions", status_code=201)
    def create_session(body: NewSession = NewSession()):
        if body.ai_kind not in AI_KINDS:
            raise HTTPException(422, "Unknown ai_kind. Choose from: " + ", ".join(AI_KINDS))
        return service.create_session(body.ai_kind)

    @app.post("/api/sessions/{session_id}/moves")
    def play_move(session_id: str, body: MoveIn):
        try:
            return service.play(session_id, body.move, body.source)
        except KeyError:
            raise HTTPException(404, "Unknown session")

    @app.get("/api/sessions/{session_id}")
    def session_state(session_id: str, recent: int = 10):
        # recent is bounded by the service; this keeps the endpoint flexible for UI views.
        recent = max(1, min(recent, 200))
        try:
            return service.state(session_id, recent=recent)
        except KeyError:
            raise HTTPException(404, "Unknown session")

    @app.get("/api/sessions/{session_id}/prediction")
    def session_prediction(session_id: str):
        try:
            return service.prediction(session_id)
        except KeyError:
            raise HTTPException(404, "Unknown session")

    @app.get("/api/ai-kinds")
    def ai_kinds():
        return {"ai_kinds": list(AI_KINDS)}

    @app.get("/api/stats")
    def stats():
        return db.stats()

    @app.get("/api/export.csv")
    def export_csv():
        buffer = io.StringIO()
        writer = csv.DictWriter(buffer, fieldnames=ROUND_COLUMNS)
        writer.writeheader()
        writer.writerows(db.all_rounds())
        return Response(buffer.getvalue(), media_type="text/csv",
                        headers={"Content-Disposition": "attachment; filename=rounds.csv"})

    @app.get("/", include_in_schema=False)
    def index():
        # Title/hook page: what the game is, then into the real game.
        return FileResponse(os.path.join(STATIC_DIR, "title.html"))

    @app.get("/play", include_in_schema=False)
    def play():
        return FileResponse(os.path.join(STATIC_DIR, "index.html"))

    @app.get("/viewer", include_in_schema=False)
    def viewer():
        return FileResponse(os.path.join(STATIC_DIR, "viewer.html"))

    @app.middleware("http")
    async def no_cache_static(request, call_next):
        """Keep /static responses revalidating so browser edits show up on reload
        (heuristic caching would otherwise serve stale JS/HTML during development)."""
        response = await call_next(request)
        if request.url.path.startswith("/static"):
            response.headers["Cache-Control"] = "no-cache"
        return response

    app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")
    return app
