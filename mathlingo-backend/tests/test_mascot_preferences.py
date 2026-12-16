"""Настройки внешнего вида Чубзика: PUT /api/me/mascot и поле mascot в /api/me."""
import pytest

from app.auth import create_access_token
from app.models import User


def _hdr(user):
    return {"Authorization": f"Bearer {create_access_token({'sub': user.email})}"}


FULL = {"palette": "ginger", "style": "emo", "animations": False}


def test_saved_preferences_come_back_in_me(client, user):
    r = client.put("/api/me/mascot", headers=_hdr(user), json=FULL)
    assert r.status_code == 200
    assert r.json() == FULL
    assert client.get("/api/me", headers=_hdr(user)).json()["mascot"] == FULL


def test_null_resets_to_defaults(client, user):
    client.put("/api/me/mascot", headers=_hdr(user), json=FULL)
    r = client.put("/api/me/mascot", headers=_hdr(user), json={"palette": None, "style": None, "animations": None})
    assert r.json() == {"palette": None, "style": None, "animations": None}


@pytest.mark.parametrize("palette", User.MASCOT_PALETTES)
def test_every_catalog_palette_is_accepted(client, user, palette):
    assert client.put("/api/me/mascot", headers=_hdr(user), json={"palette": palette}).status_code == 200


@pytest.mark.parametrize("style", User.MASCOT_STYLES)
def test_every_catalog_style_is_accepted(client, user, style):
    assert client.put("/api/me/mascot", headers=_hdr(user), json={"style": style}).status_code == 200


@pytest.mark.parametrize("payload,code", [
    ({"palette": "neon"}, 400),
    ({"style": "pirate"}, 400),
    ({"palette": "<svg onload=alert(1)>"}, 400),
    ({"palette": "x" * 40}, 422),
    ({"animations": "yes please"}, 422),
    ({"palette": "classic", "avatarId": 3}, 422),   # лишние поля отклоняются
    ({"palette": "classic", "email": "x@y.z"}, 422),
])
def test_invalid_input_rejected(client, user, payload, code):
    assert client.put("/api/me/mascot", headers=_hdr(user), json=payload).status_code == code


def test_requires_authentication(client):
    assert client.put("/api/me/mascot", json=FULL).status_code == 401


def test_cookie_session_requires_csrf(client, user):
    client.cookies.set("token", create_access_token({"sub": user.email}))
    assert client.put("/api/me/mascot", json=FULL).status_code == 403
    csrf = client.get("/api/me").headers["x-csrf-token"]
    assert client.put("/api/me/mascot", headers={"X-CSRF-Token": csrf}, json=FULL).status_code == 200


def test_changes_only_mascot_fields(client, user, db):
    """Сохранение внешнего вида не трогает имя, аватар и язык."""
    client.put("/api/me/locale", headers=_hdr(user), json={"locale": "de"})
    before = client.get("/api/me", headers=_hdr(user)).json()
    client.put("/api/me/mascot", headers=_hdr(user), json=FULL)
    after = client.get("/api/me", headers=_hdr(user)).json()
    assert {k: v for k, v in after.items() if k != "mascot"} == {k: v for k, v in before.items() if k != "mascot"}


def test_preferences_are_per_account(client, user, db):
    from app.auth import hash_password
    other = User(username="other", email="other@example.com", hashed_password=hash_password("Other-pass-123"))
    db.add(other)
    db.commit()
    client.put("/api/me/mascot", headers=_hdr(user), json=FULL)
    assert client.get("/api/me", headers=_hdr(other)).json()["mascot"] == {"palette": None, "style": None, "animations": None}
