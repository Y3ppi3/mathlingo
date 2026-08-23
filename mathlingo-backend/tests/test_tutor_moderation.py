# tests/test_tutor_moderation.py
# Заявка на репетиторство и её разбор в админке.
#
# Раньше публикация была мгновенной: сохранил профиль — попал в каталог.
# Здесь проверяется, что путь в каталог идёт только через решение админа, и что
# ни одна дыра его не обходит (прямая ссылка, connect в обход каталога).
import pytest

from app.auth import create_access_token, hash_password
from app.models import TutorProfile, User
from tests.conftest import authorization_header

GOOD_BIO = (
    "Преподаю математику десять лет, готовлю к ЕГЭ и ОГЭ, разбираю задачи "
    "с параметрами и стереометрию. Занимаюсь онлайн."
)


def _make_user(db, username: str, email: str) -> User:
    u = User(username=username, email=email, hashed_password=hash_password("password123"))
    db.add(u)
    db.commit()
    db.refresh(u)
    return u


def _auth(client, user: User):
    client.cookies.set("token", create_access_token({"sub": user.email}))
    csrf = client.get("/api/me").headers.get("x-csrf-token", "")
    client.headers["X-CSRF-Token"] = csrf


def _fill_profile(client, **over):
    payload = {
        "headline": "Репетитор по математике, ЕГЭ и ОГЭ",
        "bio": GOOD_BIO,
        "subjects": ["Алгебра", "Производные"],
        "hourly_rate": 1500,
        "is_listed": True,
    }
    payload.update(over)
    return client.put("/api/tutors/me/profile", json=payload)


@pytest.fixture
def tutor_user(db):
    return _make_user(db, "tutor-anna", "tutor-mod@example.com")


@pytest.fixture
def student_user(db):
    return _make_user(db, "student-bob", "student-mod@example.com")


# --- Сторона репетитора ---

def test_saved_profile_is_a_draft_and_stays_out_of_catalog(client, db, tutor_user, student_user):
    _auth(client, tutor_user)
    assert _fill_profile(client).json()["status"] == "draft"

    # Главное свойство: сохранение больше не публикует.
    _auth(client, student_user)
    assert client.get("/api/tutors").json() == []


def test_application_lists_what_is_missing(client, db, tutor_user):
    _auth(client, tutor_user)
    # Профиля ещё нет — недостающим считается всё.
    check = client.get("/api/tutors/me/application").json()
    assert check["can_apply"] is False
    assert len(check["missing"]) == 3

    # Заголовок и направления есть, рассказа о себе нет.
    _fill_profile(client, bio="Коротко")
    check = client.get("/api/tutors/me/application").json()
    assert check["can_apply"] is False
    assert any("себе" in m for m in check["missing"])

    # Отправить незаполненную заявку нельзя и напрямую.
    r = client.post("/api/tutors/me/profile/apply")
    assert r.status_code == 400
    assert "себе" in r.json()["detail"]

    _fill_profile(client)
    assert client.get("/api/tutors/me/application").json() == {"can_apply": True, "missing": []}


def test_apply_locks_editing_until_answer(client, db, tutor_user):
    _auth(client, tutor_user)
    _fill_profile(client)
    assert client.post("/api/tutors/me/profile/apply").json()["status"] == "pending"

    # Пока заявка на рассмотрении, текст не должен меняться под модератором.
    assert _fill_profile(client, headline="Совсем другое").status_code == 409
    # И подать её второй раз тоже нельзя.
    assert client.post("/api/tutors/me/profile/apply").status_code == 409


def test_apply_without_profile_404(client, db, tutor_user):
    _auth(client, tutor_user)
    assert client.post("/api/tutors/me/profile/apply").status_code == 404


# --- Сторона администратора ---

def test_approve_puts_tutor_into_catalog(client, db, admin, tutor_user, student_user):
    _auth(client, tutor_user)
    _fill_profile(client)
    client.post("/api/tutors/me/profile/apply")

    headers = authorization_header(admin)
    queue = client.get("/admin/tutors", params={"status": "pending"}, headers=headers).json()
    assert [r["user_id"] for r in queue] == [tutor_user.id]
    assert queue[0]["email"] == tutor_user.email

    r = client.post(f"/admin/tutors/{tutor_user.id}/approve", json={}, headers=headers)
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "approved"
    assert r.json()["reviewed_by"] == admin.username

    # Только теперь профиль виден ученику.
    _auth(client, student_user)
    assert [c["user_id"] for c in client.get("/api/tutors").json()] == [tutor_user.id]


def test_reject_requires_reason_and_shows_it_to_tutor(client, db, admin, tutor_user):
    _auth(client, tutor_user)
    _fill_profile(client)
    client.post("/api/tutors/me/profile/apply")

    headers = authorization_header(admin)
    # Отказ без причины не проходит: репетитору нечего было бы исправлять.
    assert client.post(f"/admin/tutors/{tutor_user.id}/reject", json={}, headers=headers).status_code == 400
    assert client.post(f"/admin/tutors/{tutor_user.id}/reject",
                       json={"note": "мало"}, headers=headers).status_code == 400

    note = "Добавьте, пожалуйста, опыт и форматы занятий."
    r = client.post(f"/admin/tutors/{tutor_user.id}/reject", json={"note": note}, headers=headers)
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "rejected"

    # Репетитор видит причину и может править профиль снова.
    _auth(client, tutor_user)
    me = client.get("/api/tutors/me/profile").json()
    assert me["status"] == "rejected"
    assert me["review_note"] == note
    assert _fill_profile(client, bio=GOOD_BIO + " Работаю с 8 класса.").status_code == 200


def test_reapply_clears_previous_verdict(client, db, admin, tutor_user):
    _auth(client, tutor_user)
    _fill_profile(client)
    client.post("/api/tutors/me/profile/apply")
    client.post(f"/admin/tutors/{tutor_user.id}/reject",
                json={"note": "Расскажите о себе подробнее."},
                headers=authorization_header(admin))

    _auth(client, tutor_user)
    _fill_profile(client, bio=GOOD_BIO + " Дополнил рассказ о себе.")
    r = client.post("/api/tutors/me/profile/apply")
    assert r.status_code == 200
    # Старая причина отказа не должна висеть на новой заявке.
    assert r.json()["status"] == "pending"
    assert r.json()["review_note"] is None
    assert r.json()["reviewed_at"] is None


def test_unpublish_removes_from_catalog_but_keeps_students(client, db, admin, tutor_user, student_user):
    _auth(client, tutor_user)
    _fill_profile(client)
    client.post("/api/tutors/me/profile/apply")
    headers = authorization_header(admin)
    client.post(f"/admin/tutors/{tutor_user.id}/approve", json={}, headers=headers)

    # Ученик подключился и был принят.
    _auth(client, student_user)
    client.post(f"/api/tutors/{tutor_user.id}/connect", json={"message": "11 класс, ЕГЭ"})
    _auth(client, tutor_user)
    client.post(f"/api/tutors/me/students/{student_user.id}/accept")

    r = client.post(f"/admin/tutors/{tutor_user.id}/unpublish",
                    json={"note": "Жалобы учеников, разбираемся."}, headers=headers)
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "rejected"
    assert r.json()["students_active"] == 1

    # Из каталога исчез...
    _auth(client, student_user)
    assert client.get("/api/tutors").json() == []
    # ...но занятия идущей пары не рвутся.
    assert client.get("/api/me/tutors").json()[0]["status"] == "active"


def test_moderation_is_superadmin_only(client, db, content_manager_admin, teacher_admin, tutor_user):
    for staff in (content_manager_admin, teacher_admin):
        headers = authorization_header(staff)
        assert client.get("/admin/tutors", headers=headers).status_code == 403
        assert client.post(f"/admin/tutors/{tutor_user.id}/approve", json={}, headers=headers).status_code == 403


def test_queue_counts_by_status(client, db, admin, tutor_user, student_user):
    _auth(client, tutor_user)
    _fill_profile(client)
    client.post("/api/tutors/me/profile/apply")
    _auth(client, student_user)
    _fill_profile(client)  # остаётся черновиком

    counts = client.get("/admin/tutors/counts", headers=authorization_header(admin)).json()
    assert counts["pending"] == 1
    assert counts["draft"] == 1
    assert counts["approved"] == 0


# --- Дыры, которые модерация должна закрывать ---

def test_unapproved_profile_is_not_reachable_by_direct_link(client, db, tutor_user, student_user):
    _auth(client, tutor_user)
    _fill_profile(client)
    client.post("/api/tutors/me/profile/apply")

    _auth(client, student_user)
    # Прямая ссылка не должна обходить каталог.
    assert client.get(f"/api/tutors/{tutor_user.id}").status_code == 404
    assert client.post(f"/api/tutors/{tutor_user.id}/connect", json={}).status_code == 403


def test_owner_still_sees_own_unapproved_profile(client, db, tutor_user):
    _auth(client, tutor_user)
    _fill_profile(client)
    r = client.get(f"/api/tutors/{tutor_user.id}")
    assert r.status_code == 200
    assert r.json()["status"] == "draft"


def test_new_profile_defaults_to_draft(client, db, tutor_user):
    """
    Значение по умолчанию — draft, а не approved. Это и делает публикацию
    недостижимой в обход модерации: строку, созданную мимо API, тоже придётся
    проводить через approve. (Профили, заведённые ДО модерации, переводит в
    approved миграция a7c31e5f8d94 — см. её шапку.)
    """
    prof = TutorProfile(user_id=tutor_user.id, headline="Профиль мимо API")
    db.add(prof)
    db.commit()
    db.refresh(prof)
    assert prof.status == "draft"
