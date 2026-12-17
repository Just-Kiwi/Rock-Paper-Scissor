"""Start the game server:  python run.py
Then open http://localhost:8000  (API documentation and a try-it page: http://localhost:8000/docs)"""
import uvicorn

from rps.config import HOST, PORT

if __name__ == "__main__":
    uvicorn.run(
        "rps.main:create_app",
        factory=True,
        host=HOST,
        port=PORT,
    )
