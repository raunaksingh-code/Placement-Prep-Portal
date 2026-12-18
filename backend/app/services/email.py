"""Outgoing email.

Render's free plan blocks outbound SMTP ports (25/465/587), so on the hosted
API email has to go through a provider's HTTPS API. Providers are tried in
this order, using whichever is configured:

1. Brevo   - BREVO_API_KEY   (https://app.brevo.com, free 300 emails/day)
2. Resend  - RESEND_API_KEY  (https://resend.com, free 3,000 emails/month)
3. SMTP    - SMTP_SERVER etc. (works locally and on paid Render plans)

EMAIL_FROM must be a sender the provider has verified (a verified single
sender in Brevo, or an address on a domain verified in Resend).
"""

from __future__ import annotations

import logging
import smtplib
from dataclasses import dataclass
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText

import requests

from app.core.config import settings

log = logging.getLogger(__name__)


@dataclass
class EmailResult:
    ok: bool
    provider: str
    error: str = ""


def configured_provider() -> str:
    if settings.BREVO_API_KEY:
        return "brevo"
    if settings.RESEND_API_KEY:
        return "resend"
    if settings.SMTP_SERVER:
        return "smtp"
    return "none"


def _sender() -> tuple[str, str]:
    return settings.EMAIL_FROM or settings.SMTP_FROM_EMAIL, settings.EMAIL_FROM_NAME


def _brevo(to: str, subject: str, text: str, html: str | None) -> EmailResult:
    addr, name = _sender()
    payload = {
        "sender": {"email": addr, "name": name},
        "to": [{"email": to}],
        "subject": subject,
        "textContent": text,
    }
    if html:
        payload["htmlContent"] = html
    r = requests.post(
        "https://api.brevo.com/v3/smtp/email",
        json=payload,
        headers={"api-key": settings.BREVO_API_KEY, "accept": "application/json"},
        timeout=15,
    )
    if r.status_code < 300:
        return EmailResult(True, "brevo")
    return EmailResult(False, "brevo", f"HTTP {r.status_code}: {r.text[:300]}")


def _resend(to: str, subject: str, text: str, html: str | None) -> EmailResult:
    addr, name = _sender()
    payload = {"from": f"{name} <{addr}>", "to": [to], "subject": subject, "text": text}
    if html:
        payload["html"] = html
    r = requests.post(
        "https://api.resend.com/emails",
        json=payload,
        headers={"Authorization": f"Bearer {settings.RESEND_API_KEY}"},
        timeout=15,
    )
    if r.status_code < 300:
        return EmailResult(True, "resend")
    return EmailResult(False, "resend", f"HTTP {r.status_code}: {r.text[:300]}")


def _smtp(to: str, subject: str, text: str, html: str | None) -> EmailResult:
    addr, name = _sender()
    msg = MIMEMultipart("alternative")
    msg["From"] = f"{name} <{addr}>"
    msg["To"] = to
    msg["Subject"] = subject
    msg.attach(MIMEText(text, "plain"))
    if html:
        msg.attach(MIMEText(html, "html"))
    port = settings.SMTP_PORT
    if port == 465:
        server = smtplib.SMTP_SSL(settings.SMTP_SERVER, port, timeout=15)
    else:
        server = smtplib.SMTP(settings.SMTP_SERVER, port, timeout=15)
        server.starttls()
    try:
        if settings.SMTP_USERNAME and settings.SMTP_PASSWORD:
            server.login(settings.SMTP_USERNAME, settings.SMTP_PASSWORD)
        server.send_message(msg)
    finally:
        try:
            server.quit()
        except Exception:
            pass
    return EmailResult(True, "smtp")


def send_email(to: str, subject: str, text: str, html: str | None = None) -> EmailResult:
    """Send one email. Never raises; failures are logged and returned."""
    provider = configured_provider()
    try:
        if provider == "brevo":
            result = _brevo(to, subject, text, html)
        elif provider == "resend":
            result = _resend(to, subject, text, html)
        elif provider == "smtp":
            result = _smtp(to, subject, text, html)
        else:
            result = EmailResult(False, "none", "No email provider is configured")
    except Exception as e:  # network errors, SMTP refusals, timeouts
        result = EmailResult(False, provider, f"{type(e).__name__}: {e}"[:300])
    if not result.ok:
        log.error("Email to %s via %s failed: %s", to.split("@")[-1], result.provider, result.error)
        print(f"[email] send via {result.provider} failed: {result.error}")
    return result
