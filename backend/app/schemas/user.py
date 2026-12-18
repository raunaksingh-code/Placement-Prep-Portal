from datetime import datetime
from typing import Annotated
from urllib.parse import urlparse

from pydantic import AfterValidator, BaseModel, EmailStr, Field, field_validator

from app.schemas.education import EducationOut
from app.schemas.experience import ExperienceOut
from app.schemas.resume import ResumeOut
from app.schemas.skill import SkillOut


PASSWORD_MIN_LENGTH = 8
# bcrypt only reads the first 72 bytes; cap well below anything abusive.
PASSWORD_MAX_LENGTH = 128


def _check_password(value: str) -> str:
    if len(value) < PASSWORD_MIN_LENGTH:
        raise ValueError(f"Password must be at least {PASSWORD_MIN_LENGTH} characters long.")
    if len(value) > PASSWORD_MAX_LENGTH:
        raise ValueError(f"Password must be at most {PASSWORD_MAX_LENGTH} characters long.")
    if value.strip() == "":
        raise ValueError("Password cannot be blank.")
    return value


PasswordField = Annotated[str, AfterValidator(_check_password)]


def safe_profile_url(value: str | None) -> str | None:
    """Accept only http(s) links with a host. Anything else - notably
    `javascript:` or `data:` URLs, which would run script when clicked - is
    rejected. A bare domain such as linkedin.com/in/x gets https:// added."""
    if value is None:
        return None
    value = value.strip()
    if not value:
        return None
    if len(value) > 500:
        raise ValueError("Link is too long.")
    if "://" not in value and ":" not in value.split("/")[0]:
        value = "https://" + value
    parsed = urlparse(value)
    if parsed.scheme.lower() not in {"http", "https"} or not parsed.netloc:
        raise ValueError("Link must be a web address starting with https://")
    if any(ch.isspace() for ch in value) or "<" in value or ">" in value or '"' in value:
        raise ValueError("Link contains characters that are not allowed.")
    return value


def _display_safe_url(value: str | None) -> str | None:
    # For responses: never hand an unsafe stored link back to a browser.
    try:
        return safe_profile_url(value)
    except ValueError:
        return None


class UserRegister(BaseModel):
    email: EmailStr
    full_name: str = Field(min_length=1, max_length=120)
    password: PasswordField


class UserLogin(BaseModel):
    email: EmailStr
    password: str


class GoogleAuth(BaseModel):
    credential: str


class UserOut(BaseModel):
    id: int
    email: EmailStr
    full_name: str
    headline: str | None = None
    bio: str | None = None
    domain: str | None = None
    linkedin_url: str | None = None
    github_url: str | None = None
    is_admin: bool = False

    model_config = {"from_attributes": True}

    @field_validator("linkedin_url", "github_url", mode="before")
    @classmethod
    def _drop_unsafe_links(cls, v):
        return _display_safe_url(v)


class UserUpdate(BaseModel):
    full_name: str | None = Field(default=None, max_length=120)
    headline: str | None = Field(default=None, max_length=200)
    bio: str | None = Field(default=None, max_length=2000)
    domain: str | None = Field(default=None, max_length=100)
    linkedin_url: str | None = None
    github_url: str | None = None

    @field_validator("linkedin_url", "github_url")
    @classmethod
    def _safe_links(cls, v):
        return safe_profile_url(v)


class AdminUserUpdate(BaseModel):
    is_admin: bool


class AdminUserOut(UserOut):
    """UserOut plus the signup/activity timestamps only admins should see."""

    created_at: datetime
    last_login_at: datetime | None = None


class UserProfileOut(UserOut):
    """UserOut plus the sections shown on the public profile page.

    Used only by the single-user detail endpoint - list endpoints (Network,
    admin) keep the plain UserOut to avoid an N+1 fan-out over these tables.
    """

    experiences: list[ExperienceOut] = []
    education: list[EducationOut] = []
    skills: list[SkillOut] = []
    resume: ResumeOut | None = None
    connection_count: int = 0
    # "self" | "none" | "pending_outgoing" | "pending_incoming" | "connected"
    connection_status: str = "none"
    connection_id: int | None = None
    # Only meaningful on your own profile: whether deleting the account asks
    # for a password (password accounts) or a typed confirmation (Google-only).
    has_password: bool | None = None


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut
