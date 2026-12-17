"""Project configuration loaded from environment variables (and optional .env)."""
from __future__ import annotations

import os
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
ENV_FILE = PROJECT_ROOT / ".env"


def _load_dotenv(path: Path) -> None:
    """Minimal .env loader (no external dependency). Does not override existing env vars."""
    if not path.exists():
        return
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        if key.startswith("export "):
            key = key[7:].strip()
        value = value.strip()
        if not key:
            continue
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ('"', "'"):
            value = value[1:-1]
        os.environ.setdefault(key, value)


_load_dotenv(ENV_FILE)


def _get_int(name: str, default: int) -> int:
    raw = os.environ.get(name)
    if raw is None or raw == "":
        return default
    try:
        return int(raw)
    except ValueError:
        return default


def _get_float(name: str, default: float) -> float:
    raw = os.environ.get(name)
    if raw is None or raw == "":
        return default
    try:
        return float(raw)
    except ValueError:
        return default


HOST = os.environ.get("HOST", "127.0.0.1")
PORT = _get_int("PORT", 8000)
RPS_DB = os.environ.get("RPS_DB", "data/rps.db")
CLI_BASE_URL = os.environ.get("CLI_BASE_URL", f"http://{HOST}:{PORT}")
CLI_TIMEOUT_SECONDS = _get_float("CLI_TIMEOUT_SECONDS", 10.0)
