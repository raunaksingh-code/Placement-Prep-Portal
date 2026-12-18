"""Company JDs and interview questions are only served on the campus network."""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.core.rate_limit import limiter
from app.core.security import create_access_token
from app.db.base import Base
from app.db.session import get_db
from app.main import app
from app.models.company import Company, InterviewQuestion
from app.models.guide import InterviewGuide
from app.models.user import User

engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
Session = sessionmaker(bind=engine, autoflush=False)
CAMPUS_IP = "47.247.223.186"
OTHER_IP = "49.36.10.20"


def _db():
    db = Session()
    try:
        yield db
    finally:
        db.close()


@pytest.fixture(autouse=True)
def isolated_app(monkeypatch):
    saved = dict(app.dependency_overrides)
    app.dependency_overrides.clear()
    app.dependency_overrides[get_db] = _db
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    limiter.reset()
    monkeypatch.setattr(settings, "CAMPUS_ONLY", True)
    monkeypatch.setattr(settings, "CAMPUS_NETWORKS", "47.247.223.186,117.252.4.49")
    db = Session()
    db.add_all([User(email="s@test.com", full_name="S"), User(email="a@test.com", full_name="A", is_admin=True)])
    company = Company(name="Acme", slug="acme")
    db.add(company)
    db.flush()
    db.add(InterviewQuestion(company_id=company.id, text="Why Acme?", category="HR", role="Analyst", round_name="HR"))
    db.add(InterviewGuide(slug="hr", title="HR", category="HR", summary="s", question_category="HR"))
    db.commit()
    db.close()
    yield
    app.dependency_overrides.clear()
    app.dependency_overrides.update(saved)


client = TestClient(app)


def headers(email="s@test.com", ip=CAMPUS_IP):
    return {"Authorization": f"Bearer {create_access_token(email)}", "X-Forwarded-For": ip}


@pytest.mark.parametrize("path", ["/api/companies", "/api/companies/acme", "/api/jds", "/api/question-bank"])
def test_campus_only_endpoints(path):
    blocked = client.get(path, headers=headers(ip=OTHER_IP))
    assert blocked.status_code == 403
    assert "GLIMG-NET" in blocked.json()["detail"]
    assert client.get(path, headers=headers(ip=CAMPUS_IP)).status_code != 403
    assert client.get(path, headers=headers(ip="117.252.4.49")).status_code != 403


def test_admins_are_not_restricted():
    assert client.get("/api/companies", headers=headers("a@test.com", OTHER_IP)).status_code == 200


def test_guide_questions_hidden_off_campus():
    off = client.get("/api/guides/hr", headers=headers(ip=OTHER_IP)).json()
    assert off["questions_locked"] is True and off["questions"] == [] and off["top_companies"] == []
    on = client.get("/api/guides/hr", headers=headers(ip=CAMPUS_IP)).json()
    assert on["questions_locked"] is False and on["questions"][0]["text"] == "Why Acme?"


def test_status_endpoint():
    off = client.get("/api/campus/status", headers=headers(ip=OTHER_IP)).json()
    assert off["allowed"] is False and off["on_campus"] is False and off["ip"] == OTHER_IP
    on = client.get("/api/campus/status", headers={"X-Forwarded-For": CAMPUS_IP}).json()
    assert on["allowed"] is True and on["on_campus"] is True


def test_restriction_can_be_switched_off(monkeypatch):
    monkeypatch.setattr(settings, "CAMPUS_ONLY", False)
    assert client.get("/api/companies", headers=headers(ip=OTHER_IP)).status_code == 200
