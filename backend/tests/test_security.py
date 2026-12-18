"""Security checklist regressions: reset codes, rate limits, password rules,
safe profile links, resume file checks, JWT handling and response headers."""

import io
import zipfile

import jwt
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.deps import get_current_admin, get_current_user
from app.core.config import settings
from app.core.rate_limit import limiter
from app.core.security import create_access_token, decode_access_token
from app.db.base import Base
from app.db.session import get_db
from app.main import app
from app.models.user import User

engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
Session = sessionmaker(bind=engine, autoflush=False)


def _db():
    db = Session()
    try:
        yield db
    finally:
        db.close()


@pytest.fixture(autouse=True)
def isolated_app():
    """Real auth and a fresh database for every test; other test modules'
    dependency overrides are put back afterwards."""
    saved = dict(app.dependency_overrides)
    app.dependency_overrides.clear()
    app.dependency_overrides[get_db] = _db
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    limiter.reset()
    yield
    limiter.reset()
    app.dependency_overrides.clear()
    app.dependency_overrides.update(saved)


client = TestClient(app)
PASSWORD = "correct-horse-1"


def register(email="student@test.com", password=PASSWORD, ip="10.0.0.1"):
    return client.post(
        "/api/auth/register",
        json={"email": email, "full_name": "Student", "password": password},
        headers={"X-Forwarded-For": ip},
    )


def auth_headers(email="student@test.com"):
    res = register(email)
    assert res.status_code == 201, res.text
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


# --- Passwords -------------------------------------------------------------

def test_register_rejects_short_password():
    res = register(password="short")
    assert res.status_code == 422
    assert "at least 8" in res.text


def test_existing_short_password_can_still_sign_in():
    # Rules apply to new passwords only; old accounts must not be locked out.
    from app.core.security import hash_password

    db = Session()
    db.add(User(email="old@test.com", full_name="Old", hashed_password=hash_password("abc")))
    db.commit()
    db.close()
    res = client.post("/api/auth/login", json={"email": "old@test.com", "password": "abc"})
    assert res.status_code == 200


# --- Password reset codes --------------------------------------------------

def test_reset_code_is_stored_hashed_and_works_once():
    register()
    otp = client.post("/api/auth/forgot-password", json={"email": "student@test.com"}).json()["dev_otp"]
    db = Session()
    stored = db.query(User).filter_by(email="student@test.com").one().reset_otp
    db.close()
    assert stored and stored != otp and otp not in stored

    res = client.post(
        "/api/auth/reset-password",
        json={"email": "student@test.com", "otp": otp, "new_password": "a-new-password"},
    )
    assert res.status_code == 200
    # Single use
    res = client.post(
        "/api/auth/reset-password",
        json={"email": "student@test.com", "otp": otp, "new_password": "another-password"},
    )
    assert res.status_code == 400
    assert client.post("/api/auth/login", json={"email": "student@test.com", "password": "a-new-password"}).status_code == 200


def test_reset_code_is_burned_after_five_wrong_guesses():
    register()
    otp = client.post("/api/auth/forgot-password", json={"email": "student@test.com"}).json()["dev_otp"]
    wrong = "000000" if otp != "000000" else "111111"
    for i in range(5):
        res = client.post(
            "/api/auth/reset-password",
            json={"email": "student@test.com", "otp": wrong, "new_password": "a-new-password"},
        )
        assert res.status_code == 400
    assert "Too many wrong attempts" in res.json()["detail"]
    # Even the right code no longer works
    res = client.post(
        "/api/auth/reset-password",
        json={"email": "student@test.com", "otp": otp, "new_password": "a-new-password"},
    )
    assert res.status_code == 400


def test_reset_rejects_short_new_password():
    register()
    otp = client.post("/api/auth/forgot-password", json={"email": "student@test.com"}).json()["dev_otp"]
    res = client.post(
        "/api/auth/reset-password", json={"email": "student@test.com", "otp": otp, "new_password": "123"}
    )
    assert res.status_code == 422


def test_forgot_password_is_rate_limited_per_email():
    register()
    for _ in range(3):
        assert client.post("/api/auth/forgot-password", json={"email": "student@test.com"}).status_code == 200
    res = client.post("/api/auth/forgot-password", json={"email": "student@test.com"})
    assert res.status_code == 429
    assert "Retry-After" in res.headers


# --- Rate limits -----------------------------------------------------------

def test_login_is_rate_limited_per_account_across_ips():
    register()
    for i in range(10):
        res = client.post(
            "/api/auth/login",
            json={"email": "student@test.com", "password": "wrong-password"},
            headers={"X-Forwarded-For": f"10.1.0.{i}"},
        )
        assert res.status_code == 401
    res = client.post(
        "/api/auth/login",
        json={"email": "student@test.com", "password": PASSWORD},
        headers={"X-Forwarded-For": "10.9.9.9"},
    )
    assert res.status_code == 429


def test_register_is_rate_limited_per_ip():
    for i in range(5):
        assert register(email=f"s{i}@test.com", ip="10.2.0.1").status_code == 201
    assert register(email="s9@test.com", ip="10.2.0.1").status_code == 429
    assert register(email="s10@test.com", ip="10.2.0.2").status_code == 201


def test_contact_form_is_rate_limited():
    body = {"name": "A", "email": "a@test.com", "message": "hi"}
    for _ in range(5):
        assert client.post("/api/contact", json=body).status_code == 200
    assert client.post("/api/contact", json=body).status_code == 429


def test_ai_coach_is_rate_limited_per_user(monkeypatch):
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "")  # use the offline fallback
    headers = auth_headers()
    body = {"messages": [{"role": "user", "content": "hello"}]}
    for _ in range(40):
        assert client.post("/api/ai/chat", json=body, headers=headers).status_code == 200
    res = client.post("/api/ai/chat", json=body, headers=headers)
    assert res.status_code == 429


# --- Profile links (stored XSS) ----------------------------------------------

@pytest.mark.parametrize(
    "link",
    ["javascript:alert(document.cookie)", "JaVaScRiPt:alert(1)", "data:text/html,<script>x</script>", "vbscript:x"],
)
def test_unsafe_profile_links_are_rejected(link):
    headers = auth_headers()
    res = client.put("/api/auth/me", json={"linkedin_url": link}, headers=headers)
    assert res.status_code == 422


def test_bare_domain_link_gets_https():
    headers = auth_headers()
    res = client.put("/api/auth/me", json={"github_url": "github.com/someone"}, headers=headers)
    assert res.status_code == 200
    assert res.json()["github_url"] == "https://github.com/someone"


def test_unsafe_link_already_in_database_is_not_served():
    headers = auth_headers()
    db = Session()
    user = db.query(User).filter_by(email="student@test.com").one()
    user.linkedin_url = "javascript:alert(1)"
    db.commit()
    db.close()
    res = client.get("/api/auth/me", headers=headers)
    assert res.status_code == 200
    assert res.json()["linkedin_url"] is None


# --- Resume uploads ----------------------------------------------------------

def _upload(headers, content: bytes, name="cv.pdf", ctype="application/pdf"):
    return client.post("/api/profile/resume", files={"file": (name, content, ctype)}, headers=headers)


def test_resume_must_really_be_a_pdf():
    headers = auth_headers()
    res = _upload(headers, b"<html><script>alert(1)</script></html>")
    assert res.status_code == 400


def test_real_pdf_and_docx_are_accepted_with_clean_names(tmp_path, monkeypatch):
    from app.core import storage as storage_module

    saved = {}
    monkeypatch.setattr(storage_module.storage, "save", lambda data, key, ct: saved.setdefault(key, data))
    monkeypatch.setattr(storage_module.storage, "delete", lambda key: None)
    headers = auth_headers()

    res = _upload(headers, b"%PDF-1.7\n...", name='../../evil"name.pdf')
    assert res.status_code == 200, res.text
    name = res.json()["filename"]
    assert name.endswith(".pdf") and name.startswith("evil")
    assert not any(c in name for c in '"/\\') and ".." not in name

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("word/document.xml", "<w:document/>")
    docx = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    res = _upload(headers, buf.getvalue(), name="My CV.docx", ctype=docx)
    assert res.status_code == 200, res.text


# --- Tokens and headers --------------------------------------------------------

def test_jwt_round_trip_and_tampering():
    token = create_access_token("someone@test.com")
    assert decode_access_token(token) == "someone@test.com"
    assert decode_access_token(token[:-2] + "xx") is None
    unsigned = jwt.encode({"sub": "admin@test.com", "exp": 9999999999}, key=None, algorithm="none")
    assert decode_access_token(unsigned) is None
    forged = jwt.encode({"sub": "admin@test.com", "exp": 9999999999}, "wrong-secret", algorithm="HS256")
    assert decode_access_token(forged) is None


def test_security_headers_present():
    res = client.get("/api/health")
    assert res.headers["X-Content-Type-Options"] == "nosniff"
    assert res.headers["X-Frame-Options"] == "DENY"
    assert "default-src 'none'" in res.headers["Content-Security-Policy"]


def test_cors_rejects_unknown_origin():
    res = client.options(
        "/api/auth/login",
        headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "POST"},
    )
    assert res.headers.get("access-control-allow-origin") != "https://evil.example"


def test_docs_hidden_in_production(monkeypatch):
    import importlib

    import app.main as main_module

    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    monkeypatch.setattr(settings, "SECRET_KEY", "x" * 48)
    try:
        prod_app = importlib.reload(main_module).app
        prod_client = TestClient(prod_app)
        assert prod_client.get("/openapi.json").status_code == 404
        assert prod_client.get("/docs").status_code == 404
    finally:
        monkeypatch.undo()
        importlib.reload(main_module)
