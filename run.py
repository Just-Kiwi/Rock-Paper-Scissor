"""Start the game server:  python run.py
Then open http://localhost:8000  (API documentation and a try-it page: http://localhost:8000/docs)"""
import os

import uvicorn

if __name__ == "__main__":
    uvicorn.run(
        "rps.main:create_app",
        factory=True,
        host=os.environ.get("HOST", "127.0.0.1"),
        port=int(os.environ.get("PORT", "8000")),
    )
