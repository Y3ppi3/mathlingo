"""Оформление: сохраняется в аккаунте ученика и сотрудника, только значения из списков."""
from tests.conftest import authorization_header

GLASS = {"scheme": "dark", "style": "glass", "accent": "teal", "motion": "reduced", "transparency": "system"}


def _uh(client, user):
    from app.auth import create_access_token
    return {"Authorization": f"Bearer {create_access_token({'sub': user.email})}"}


def test_student_appearance_roundtrip_and_isolation(client, user, db):
    from app.models import User
    from app.auth import hash_password
    other = User(username="other_ap", email="other-ap@example.com", hashed_password=hash_password("password123"))
    db.add(other)
    db.commit()
    h, h2 = _uh(client, user), _uh(client, other)
    assert client.get("/api/me", headers=h).json()["appearance"] is None   # не выбиралось
    r = client.put("/api/me/appearance", headers=h, json=GLASS)
    assert r.status_code == 200 and r.json()["appearance"] == GLASS
    assert client.get("/api/me", headers=h).json()["appearance"] == GLASS
    assert client.get("/api/me", headers=h2).json()["appearance"] is None  # у другого — своё
    me = client.get("/api/me", headers=h).json()
    assert me["locale"] == user.locale and me["username"] == user.username  # остальное не тронуто


def test_appearance_rejects_unknown_values_and_css(client, user):
    h = _uh(client, user)
    for bad in ({"style": "neon"}, {"accent": "#ff0000"}, {"scheme": "dark; background:url(x)"},
                {"style": "classic", "css": "body{}"}, {"motion": "full"}):
        assert client.put("/api/me/appearance", headers=h, json=bad).status_code == 422, bad
    # Неуказанное — значения по умолчанию (Classic).
    assert client.put("/api/me/appearance", headers=h, json={"scheme": "light"}).json()["appearance"]["style"] == "classic"


def test_admin_appearance_roundtrip(client, admin, teacher_admin):
    h = authorization_header(admin)
    assert client.get("/admin/me", headers=h).json()["appearance"] is None
    assert client.put("/admin/me/appearance", headers=h, json=GLASS).json()["appearance"] == GLASS
    assert client.get("/admin/me", headers=h).json()["appearance"] == GLASS
    assert client.get("/admin/me", headers=authorization_header(teacher_admin)).json()["appearance"] is None
    assert client.put("/admin/me/appearance", headers=h, json={"accent": "red"}).status_code == 422


def test_appearance_requires_auth(client):
    assert client.put("/api/me/appearance", json=GLASS).status_code == 401
    assert client.put("/admin/me/appearance", json=GLASS).status_code == 401


def test_appearance_can_be_cleared(client, user, admin):
    h = _uh(client, user)
    client.put("/api/me/appearance", headers=h, json=GLASS)
    assert client.delete("/api/me/appearance", headers=h).json() == {"appearance": None}
    assert client.get("/api/me", headers=h).json()["appearance"] is None
    ah = authorization_header(admin)
    client.put("/admin/me/appearance", headers=ah, json=GLASS)
    assert client.delete("/admin/me/appearance", headers=ah).status_code == 200
    assert client.get("/admin/me", headers=ah).json()["appearance"] is None
    assert client.delete("/api/me/appearance").status_code == 401
