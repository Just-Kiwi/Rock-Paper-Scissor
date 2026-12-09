# Build:  docker build -t rps-game .
# Run:    docker run --rm -p 8000:8000 -v rps-data:/app/data rps-game
FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
ENV HOST=0.0.0.0 PORT=8000 RPS_DB=/app/data/rps.db
EXPOSE 8000
CMD ["python", "run.py"]
