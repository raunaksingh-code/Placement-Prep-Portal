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


# --- Account deletion (DPDP right to erasure) ------------------------------------

def _seed_activity(user_email: str, other_email: str):
    """Give the user a resume, skill (endorsed by someone else), connection,
    messages both ways and a test attempt - every table tied to a user."""
    from app.models.connection import Connection
    from app.models.message import Message
    from app.models.resume import Resume
    from app.models.skill import Skill, SkillEndorsement
    from app.models.test import Test, TestAttempt

    db = Session()
    me = db.query(User).filter_by(email=user_email).one()
    other = db.query(User).filter_by(email=other_email).one()
    db.add(Resume(user_id=me.id, filename="cv.pdf", content_type="application/pdf", data=b"%PDF-1.4"))
    skill = Skill(user_id=me.id, name="Excel")
    db.add(skill)
    db.flush()
    db.add(SkillEndorsement(skill_id=skill.id, endorser_id=other.id))
    db.add(Connection(requester_id=me.id, addressee_id=other.id, status="accepted"))
    db.add(Message(sender_id=me.id, receiver_id=other.id, content="hi"))
    db.add(Message(sender_id=other.id, receiver_id=me.id, content="hello"))
    test = Test(title="Mock 1")
    db.add(test)
    db.flush()
    db.add(TestAttempt(user_id=me.id, test_id=test.id, total=10))
    db.commit()
    ids = (me.id, other.id)
    db.close()
    return ids


def _remaining_rows(user_id: int) -> int:
    from sqlalchemy import or_

    from app.models.connection import Connection
    from app.models.message import Message
    from app.models.resume import Resume
    from app.models.skill import Skill
    from app.models.test import TestAttempt

    db = Session()
    try:
        return sum(
            [
                db.query(User).filter_by(id=user_id).count(),
                db.query(Resume).filter_by(user_id=user_id).count(),
                db.query(Skill).filter_by(user_id=user_id).count(),
                db.query(TestAttempt).filter_by(user_id=user_id).count(),
                db.query(Message).filter(or_(Message.sender_id == user_id, Message.receiver_id == user_id)).count(),
                db.query(Connection)
                .filter(or_(Connection.requester_id == user_id, Connection.addressee_id == user_id))
                .count(),
            ]
        )
    finally:
        db.close()


def test_user_can_delete_own_account_with_password():
    headers = auth_headers("me@test.com")
    register("friend@test.com", ip="10.3.0.1")
    me_id, friend_id = _seed_activity("me@test.com", "friend@test.com")

    wrong = client.request("DELETE", "/api/auth/me", json={"password": "not-it"}, headers=headers)
    assert wrong.status_code == 403
    assert _remaining_rows(me_id) > 0

    res = client.request("DELETE", "/api/auth/me", json={"password": PASSWORD}, headers=headers)
    assert res.status_code == 204
    assert _remaining_rows(me_id) == 0
    # The other user is untouched and the old token no longer works.
    db = Session()
    assert db.query(User).filter_by(id=friend_id).count() == 1
    db.close()
    assert client.get("/api/auth/me", headers=headers).status_code == 401


def test_google_only_account_confirms_with_delete():
    db = Session()
    db.add(User(email="g@test.com", full_name="G", google_id="g-123"))
    db.commit()
    db.close()
    headers = {"Authorization": f"Bearer {create_access_token('g@test.com')}"}
    me = client.get("/api/auth/me", headers=headers).json()
    assert me["has_password"] is False
    assert client.request("DELETE", "/api/auth/me", json={"confirm": "nope"}, headers=headers).status_code == 400
    assert client.request("DELETE", "/api/auth/me", json={"confirm": "DELETE"}, headers=headers).status_code == 204


def test_admin_delete_removes_messages_and_attempts():
    register("victim@test.com", ip="10.4.0.1")
    register("friend@test.com", ip="10.4.0.2")
    victim_id, _ = _seed_activity("victim@test.com", "friend@test.com")
    db = Session()
    db.add(User(email="boss@test.com", full_name="Boss", is_admin=True))
    db.commit()
    db.close()
    headers = {"Authorization": f"Bearer {create_access_token('boss@test.com')}"}
    res = client.delete(f"/api/admin/users/{victim_id}", headers=headers)
    assert res.status_code == 204
    assert _remaining_rows(victim_id) == 0


# --- Password-reset email delivery --------------------------------------------

def test_forgot_password_matches_email_case_insensitively():
    register("case@test.com", ip="10.5.0.1")
    res = client.post("/api/auth/forgot-password", json={"email": "  Case@Test.COM "})
    assert res.status_code == 200
    assert "dev_otp" in res.json()


def test_reset_email_goes_through_brevo_api(monkeypatch):
    from app.api import auth as auth_api
    from app.services import email as email_service

    sent = {}

    class Resp:
        status_code = 201
        text = "{}"

    def fake_post(url, json=None, headers=None, timeout=None):
        sent.update(url=url, json=json, headers=headers)
        return Resp()

    monkeypatch.setattr(email_service.settings, "BREVO_API_KEY", "test-key")
    monkeypatch.setattr(email_service.settings, "EMAIL_FROM", "no-reply@placementmantra.shop")
    monkeypatch.setattr(email_service.requests, "post", fake_post)

    assert auth_api.send_otp_email("student@greatlakes.edu.in", "123456") is True
    assert sent["url"] == "https://api.brevo.com/v3/smtp/email"
    assert sent["headers"]["api-key"] == "test-key"
    assert sent["json"]["sender"]["email"] == "no-reply@placementmantra.shop"
    assert sent["json"]["to"] == [{"email": "student@greatlakes.edu.in"}]
    assert "123456" in sent["json"]["textContent"]


def test_email_failure_is_reported_not_raised(monkeypatch):
    from app.services import email as email_service

    class Resp:
        status_code = 401
        text = '{"message":"Key not found"}'

    monkeypatch.setattr(email_service.settings, "BREVO_API_KEY", "bad-key")
    monkeypatch.setattr(email_service.requests, "post", lambda *a, **k: Resp())
    result = email_service.send_email("x@test.com", "s", "t")
    assert result.ok is False and result.provider == "brevo" and "401" in result.error
