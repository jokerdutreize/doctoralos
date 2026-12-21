"""
Serve the built React app from Django, so the API and the UI share one origin
(no CORS, no backend URL baked into the frontend build).

The Docker image puts `vite build` output in core/frontend_dist. WhiteNoise
serves its files (assets/, favicon...) via WHITENOISE_ROOT; every other
non-API path gets index.html so client-side routes like /patients/3 work on reload.
"""
from django.conf import settings
from django.db import connection
from django.http import FileResponse, Http404, JsonResponse


def spa_index(request, path=""):
    index = settings.FRONTEND_DIST / "index.html"
    if not index.is_file():
        raise Http404("Frontend build not present (run the Docker build, or use the Vite dev server).")
    resp = FileResponse(open(index, "rb"), content_type="text/html")
    resp["Cache-Control"] = "no-cache"  # hashed assets are cached; index.html must not be
    return resp


def healthz(request):
    """Liveness and database check for the hosting platform's health probe."""
    try:
        with connection.cursor() as c:
            c.execute("SELECT 1")
    except Exception:
        return JsonResponse({"status": "db_unavailable"}, status=503)
    return JsonResponse({"status": "ok"})
