# tests/test_subjects_listing.py
# Порядок разделов на /dashboard.
#
# Раньше список отдавался без ORDER BY: порядок карточек выбирала СУБД и он мог
# меняться между запросами. Поле order в админке при этом редактировалось и ни
# на что не влияло.
from app.models import Subject
from tests.conftest import authorization_header


def _make(db, name: str, code: str, order: int, active: bool = True) -> Subject:
    item = Subject(name=name, code=code, order=order, is_active=active)
    db.add(item)
    db.commit()
    db.refresh(item)
    return item


def test_subjects_sorted_by_order(client, db):
    # Создаём в обратном порядке — если сортировки нет, выдача пойдёт по id.
    _make(db, "Ряды", "series", 30)
    _make(db, "Интегралы", "integrals", 20)
    _make(db, "Производные", "derivatives", 10)

    names = [s["name"] for s in client.get("/api/subjects/").json()]
    assert names == ["Производные", "Интегралы", "Ряды"]


def test_equal_order_falls_back_to_id(client, db):
    """Пока order у всех 0 (как было в реальной базе), выдача должна быть хотя
    бы устойчивой — иначе карточки прыгают между перезагрузками."""
    first = _make(db, "Первый", "first", 0)
    second = _make(db, "Второй", "second", 0)

    ids = [s["id"] for s in client.get("/api/subjects/").json()]
    assert ids == [first.id, second.id]


def test_inactive_subject_hidden_from_students(client, db):
    _make(db, "Виден", "visible", 10)
    _make(db, "Скрыт", "hidden", 20, active=False)

    codes = [s["code"] for s in client.get("/api/subjects/").json()]
    assert codes == ["visible"]


def test_admin_sees_same_order_as_student(client, db, admin):
    """Админ правит order и должен видеть результат ровно так, как ученик."""
    _make(db, "Третий", "third", 30)
    _make(db, "Первый", "first", 10)
    _make(db, "Второй", "second", 20)

    admin_codes = [s["code"] for s in client.get("/admin/subjects", headers=authorization_header(admin)).json()]
    student_codes = [s["code"] for s in client.get("/api/subjects/").json()]
    assert admin_codes == ["first", "second", "third"]
    assert admin_codes == student_codes
