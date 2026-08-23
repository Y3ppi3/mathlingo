"""
Приведение разделов математики в порядок.

Зачем скрипт, а не миграция: это правка КОНТЕНТА конкретной базы, а не схемы.
Миграция с такими UPDATE'ами выполнилась бы на любом окружении и переписала бы
там чужие названия разделов.

Что делает (идемпотентно, по code — можно запускать повторно):

1. `e2e-dashboard-test` → «Ряды». Раздел завёл автотест дашборда 14.07.2026 и не
   убрал за собой, но внутри уже живёт настоящая тема с попыткой ученика.
   Поэтому раздел переименовывается, а не удаляется: данные реальные, врёт
   только вывеска. Заодно тема «E2E Skill» становится «Общее», как у соседей.
2. Коды приводятся к слагам: было `Derivatives`/`Integrals` вперемешку с
   `e2e-dashboard-test`.
3. Проставляются описания и `order`. Порядок карточек на /dashboard берётся
   именно из `order`; пока он у всех был 0, порядок определяла СУБД.

Запуск:
    docker exec mathlingo-backend python scripts/tidy_subjects.py          # показать
    docker exec mathlingo-backend python scripts/tidy_subjects.py --apply  # записать
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.database import SessionLocal  # noqa: E402
from app.models import Skill, Subject  # noqa: E402
from app.routes.subjects import SUBJECTS_LIST_CACHE_PREFIX  # noqa: E402
from app.services import cache  # noqa: E402

# code, по которому ищем -> целевое состояние.
PLAN = {
    "Derivatives": dict(
        code="derivatives", name="Производные", order=10,
        description="Скорость изменения: производная, касательная, точки перегиба.",
    ),
    "Integrals": dict(
        code="integrals", name="Интегралы", order=20,
        description="Накопление и площадь: первообразная, определённый интеграл, суммы Римана.",
    ),
    "e2e-dashboard-test": dict(
        code="series", name="Ряды", order=30,
        description="Бесконечные суммы: сходимость, признаки, остаток ряда.",
    ),
}

# Темы, чьи служебные названия остались от тестов.
SKILL_PLAN = {"e2e-skill": dict(code="general", name="Общее")}


def main() -> int:
    apply = "--apply" in sys.argv
    db = SessionLocal()
    changes: list[str] = []
    try:
        for code, target in PLAN.items():
            subject = db.query(Subject).filter(Subject.code == code).first()
            if subject is None:
                # Уже переименован (повторный запуск) или раздела здесь нет.
                continue
            for field, value in target.items():
                if getattr(subject, field) != value:
                    changes.append(f"subject#{subject.id}.{field}: {getattr(subject, field)!r} -> {value!r}")
                    setattr(subject, field, value)

        for code, target in SKILL_PLAN.items():
            skill = db.query(Skill).filter(Skill.code == code).first()
            if skill is None:
                continue
            for field, value in target.items():
                if getattr(skill, field) != value:
                    changes.append(f"skill#{skill.id}.{field}: {getattr(skill, field)!r} -> {value!r}")
                    setattr(skill, field, value)

        if not changes:
            print("nothing to change")
            return 0

        for line in changes:
            print(("APPLY  " if apply else "DRY    ") + line)

        if apply:
            db.commit()
            # Список разделов кэшируется на 120 с. Админские роуты сбрасывают
            # кэш сами, а скрипт идёт мимо них — сбрасываем руками, иначе
            # правка «не видна» и выглядит как несработавшая.
            cache.delete_prefix(f"{SUBJECTS_LIST_CACHE_PREFIX}:")
            print(f"\ncommitted: {len(changes)} change(s); cache flushed")
        else:
            db.rollback()
            print(f"\ndry run: {len(changes)} change(s); rerun with --apply")
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    raise SystemExit(main())
