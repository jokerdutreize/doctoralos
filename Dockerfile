# One image: React build served by Django (same origin) + API.
# Works on Render (runtime: docker) and any container host that sets $PORT.

# ── 1. Frontend ───────────────────────────────────────────────────────────────
FROM node:22-alpine AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
# Same origin as the API, so a relative base URL.
ENV VITE_API_BASE_URL=/api
RUN npx vite build

# ── 2. Backend ────────────────────────────────────────────────────────────────
FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
WORKDIR /app/core
COPY core/requirements.txt ./
RUN pip install -r requirements.txt
COPY core/ ./
# The mortality model is loaded from ../ml-service/models (model_loader.MODEL_PATH).
COPY ml-service/models/ /app/ml-service/models/
COPY --from=web /web/dist ./frontend_dist
# collectstatic needs settings to load, not a real database or the real key.
RUN DJANGO_DEBUG=False DJANGO_SECRET_KEY=build-only-not-used-at-runtime DJANGO_ALLOW_SQLITE=True \
    python manage.py collectstatic --noinput

RUN useradd --create-home app && chown -R app /app
USER app
EXPOSE 8000
# Migrations run at start (free plans have no pre-deploy step). They are idempotent.
CMD ["sh", "-c", "python manage.py migrate --noinput && exec gunicorn config.wsgi:application --bind 0.0.0.0:${PORT:-8000} --workers 2 --timeout 120 --access-logfile -"]
