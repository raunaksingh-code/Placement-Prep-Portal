import os
import sys
import threading
import time
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

from app.api import admin, auth, campus, companies, connections, gd_rooms, guides, home, learning, practice, profile, progress, projects, ai, messages, news, notifications
from app.core.config import settings
from app.db.session import SessionLocal
from app.services.news_service import NewsService

# Schema is owned by Alembic - run `alembic upgrade head` to create or update it.
# Nothing here touches the database structure.

# The interactive API docs and schema map every endpoint for an attacker;
# keep them for local development only.
_docs_enabled = not settings.is_production
app = FastAPI(
    title="Placement Mantra API",
    docs_url="/docs" if _docs_enabled else None,
    redoc_url="/redoc" if _docs_enabled else None,
    openapi_url="/openapi.json" if _docs_enabled else None,
)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    # The API only returns JSON and file downloads: forbid sniffing, framing,
    # and any script or embedding if a response is ever opened directly.
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    if request.url.path not in {"/docs", "/redoc"}:  # Swagger UI needs its CDN assets
        response.headers.setdefault("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    response.headers.setdefault("Cross-Origin-Resource-Policy", "same-site")
    if settings.is_production:
        response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
    return response


@app.on_event("startup")
def start_news_scheduler():
    # Only run scheduled background thread in non-test mode
    if "pytest" in sys.modules or "unittest" in sys.modules or settings.ENVIRONMENT == "testing" or os.environ.get("TESTING") == "1":
        return

    def _worker():
        time.sleep(3)
        while True:
            try:
                with SessionLocal() as db:
                    NewsService.sync_news(db)
            except Exception as e:
                print(f"Periodic news sync error: {e}")
            time.sleep(settings.NEWS_REFRESH_MINUTES * 60)

    thread = threading.Thread(target=_worker, daemon=True, name="NewsSyncThread")
    thread.start()

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "Accept", "X-Requested-With"],
    max_age=600,
)

app.include_router(auth.router)
app.include_router(learning.router)
app.include_router(practice.router)
app.include_router(companies.router)
app.include_router(campus.router)
app.include_router(progress.router)
app.include_router(guides.router)
app.include_router(projects.router)
app.include_router(ai.router)
app.include_router(gd_rooms.router)
app.include_router(admin.router)
app.include_router(connections.router)
app.include_router(profile.router)
app.include_router(home.router)
app.include_router(messages.router)
app.include_router(news.router)
app.include_router(notifications.router)

@app.api_route("/api/health", methods=["GET", "HEAD"])
def health():
    return {"status": "ok"}
