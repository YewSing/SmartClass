import base64
import json
from urllib.parse import parse_qs, urlsplit

import pytest
from sqlalchemy import update

from app.core.config import settings
from app.core.security import create_access_token
from app.models.user import User
from app.services import moodle_sso


def _claims(ticket: str) -> dict:
    payload = ticket.split(".")[1]
    payload += "=" * (-len(payload) % 4)
    return json.loads(base64.urlsafe_b64decode(payload))


def _configure(monkeypatch, *, base="http://moodle.test:8080"):
    monkeypatch.setattr(settings, "MOODLE_URL", base)
    monkeypatch.setattr(settings, "MOODLE_PUBLIC_URL", "")
    monkeypatch.setattr(settings, "MOODLE_SSO_SECRET", "test-sso-secret-" + "x" * 40)


def test_handoff_ticket_binds_moodle_user_and_local_target(monkeypatch):
    _configure(monkeypatch)

    handoff = moodle_sso.create_handoff_url(
        42, "http://moodle.test:8080/mod/assign/view.php?id=17#submission"
    )
    parsed = urlsplit(handoff)
    ticket = parse_qs(parsed.query)["ticket"][0]
    claims = _claims(ticket)

    assert parsed.path == "/local/smartclass_sso/login.php"
    assert claims["sub"] == 42
    assert claims["to"] == "/mod/assign/view.php?id=17#submission"
    assert claims["aud"] == "smartclass-moodle"
    assert claims["exp"] - claims["iat"] == 60


@pytest.mark.parametrize("target", [
    "https://attacker.test/steal",
    "http://moodle.test:8080//attacker.test",
    "http://moodle.test:8080/course/../admin",
    "javascript:alert(1)",
])
def test_handoff_rejects_non_moodle_or_unsafe_targets(monkeypatch, target):
    _configure(monkeypatch)
    with pytest.raises(moodle_sso.InvalidMoodleTarget):
        moodle_sso.create_handoff_url(42, target)


def test_handoff_supports_moodle_installed_in_a_subdirectory(monkeypatch):
    _configure(monkeypatch, base="https://moodle.test/learning")
    handoff = moodle_sso.create_handoff_url(42, "https://moodle.test/learning/course/view.php?id=7")
    ticket = parse_qs(urlsplit(handoff).query)["ticket"][0]
    assert _claims(ticket)["to"] == "/course/view.php?id=7"


def test_handoff_requires_a_separate_signing_secret(monkeypatch):
    _configure(monkeypatch)
    monkeypatch.setattr(settings, "MOODLE_SSO_SECRET", "")
    with pytest.raises(moodle_sso.MoodleSsoNotConfigured):
        moodle_sso.create_handoff_url(42, "http://moodle.test:8080/course/view.php?id=7")


@pytest.mark.db
async def test_ticket_endpoint_issues_for_current_moodle_user(client, db_session, users, monkeypatch):
    _configure(monkeypatch)
    await db_session.execute(
        update(User).where(User.id == users["student"].id).values(moodle_user_id=420)
    )
    await db_session.commit()
    access = create_access_token(users["student"].id, "student")

    response = await client.post(
        "/auth/moodle-sso-ticket",
        headers={"Authorization": f"Bearer {access}"},
        json={"url": "http://moodle.test:8080/course/view.php?id=7"},
    )

    assert response.status_code == 200, response.text
    ticket = parse_qs(urlsplit(response.json()["handoff_url"]).query)["ticket"][0]
    assert _claims(ticket)["sub"] == 420


@pytest.mark.db
async def test_ticket_endpoint_rejects_unlinked_and_admin_users(client, db_session, users, monkeypatch):
    _configure(monkeypatch)
    for key in ("student", "admin"):
        access = create_access_token(users[key].id, users[key].role)
        response = await client.post(
            "/auth/moodle-sso-ticket",
            headers={"Authorization": f"Bearer {access}"},
            json={"url": "http://moodle.test:8080/course/view.php?id=7"},
        )
        assert response.status_code == 403


@pytest.mark.db
async def test_ticket_endpoint_requires_secret_and_rejects_external_target(client, db_session, users, monkeypatch):
    _configure(monkeypatch)
    await db_session.execute(
        update(User).where(User.id == users["student"].id).values(moodle_user_id=420)
    )
    await db_session.commit()
    access = create_access_token(users["student"].id, "student")
    headers = {"Authorization": f"Bearer {access}"}

    monkeypatch.setattr(settings, "MOODLE_SSO_SECRET", "")
    missing_secret = await client.post(
        "/auth/moodle-sso-ticket", headers=headers,
        json={"url": "http://moodle.test:8080/course/view.php?id=7"},
    )
    assert missing_secret.status_code == 503

    _configure(monkeypatch)
    external_target = await client.post(
        "/auth/moodle-sso-ticket", headers=headers,
        json={"url": "https://attacker.test/course/view.php"},
    )
    assert external_target.status_code == 422
