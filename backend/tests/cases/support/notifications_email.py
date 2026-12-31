

import pytest


from app.core.config import settings





PASSWORD = "smtp-pass-very-secret"


@pytest.fixture
def smtp_on(monkeypatch, fake_smtp):
    monkeypatch.setattr(settings, "SMTP_HOST", "smtp.test.local")
    monkeypatch.setattr(settings, "SMTP_PORT", 587)
    monkeypatch.setattr(settings, "SMTP_SECURITY", "starttls")
    monkeypatch.setattr(settings, "SMTP_USERNAME", "mailer@test.local")
    monkeypatch.setattr(settings, "SMTP_PASSWORD", PASSWORD)
    monkeypatch.setattr(settings, "SMTP_FROM", "SmartClass <no-reply@test.local>")
    monkeypatch.setattr(settings, "EMAIL_MAX_RETRIES", 3)
    monkeypatch.setattr(settings, "EMAIL_RETRY_DELAY_SECONDS", 0.0)
    monkeypatch.setattr(settings, "EMAIL_LINK_BASE_URL", "")
    return fake_smtp
