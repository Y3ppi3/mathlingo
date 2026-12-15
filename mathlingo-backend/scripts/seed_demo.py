"""
Наполнение пустой базы для демо-стенда.

Свежая база — это пустой каталог, пустой дашборд и невозможность войти. По
ссылке человек увидит форму логина и всё. Скрипт заводит минимум, при котором
сайт можно посмотреть: разделы с темами, демо-ученика и администратора.

Идемпотентен: ищет по code/email и не плодит дублей, поэтому его безопасно
запускать при каждом деплое.

Пароль демо-аккаунта берётся из DEMO_PASSWORD. Значения по умолчанию нет
намеренно: аккаунт с предсказуемым паролем на публичном стенде — это открытая
дверь, а не удобство.

    docker exec <контейнер> python scripts/seed_demo.py
"""
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.auth import hash_password  # noqa: E402
from app.database import SessionLocal  # noqa: E402
from app.models import Admin, Skill, Subject, User  # noqa: E402

SUBJECTS = [
    dict(code="derivatives", name="Производные", order=10,
         description="Скорость изменения: производная, касательная, точки перегиба."),
    dict(code="integrals", name="Интегралы", order=20,
         description="Накопление и площадь: первообразная, определённый интеграл, суммы Римана."),
    dict(code="series", name="Ряды", order=30,
         description="Бесконечные суммы: сходимость, признаки, остаток ряда."),
]


def main() -> int:
    password = os.getenv("DEMO_PASSWORD", "").strip()
    if len(password) < 8:
        print("DEMO_PASSWORD не задан или короче 8 символов — нечего заводить", flush=True)
        return 1

    db = SessionLocal()
    created = []
    try:
        for spec in SUBJECTS:
            subject = db.query(Subject).filter(Subject.code == spec["code"]).first()
            if subject is None:
                subject = Subject(**spec, is_active=True)
                db.add(subject)
                db.flush()
                created.append(f"subject {spec['code']}")
            # Тема по умолчанию: к ней привязываются попытки и уровень освоения.
            if not db.query(Skill).filter(Skill.subject_id == subject.id).first():
                db.add(Skill(subject_id=subject.id, name="Общее", code="general", is_active=True))
                created.append(f"skill {spec['code']}/general")

        demo_email = os.getenv("DEMO_EMAIL", "demo@mathlingo.space").strip()
        if not db.query(User).filter(User.email == demo_email).first():
            db.add(User(
                username=os.getenv("DEMO_USERNAME", "demo").strip(),
                email=demo_email,
                hashed_password=hash_password(password),
                level="student",
            ))
            created.append(f"user {demo_email}")

        # The demo student's password is meant to be handed out; the admin
        # used to reuse it, so whoever got the demo login also got superadmin
        # (SEC-013). The admin now needs its own, longer password.
        admin_email = os.getenv("DEMO_ADMIN_EMAIL", "").strip()
        admin_password = os.getenv("DEMO_ADMIN_PASSWORD", "").strip()
        if admin_email and (len(admin_password) < 12 or admin_password == password):
            print("DEMO_ADMIN_PASSWORD missing, shorter than 12 or equal to DEMO_PASSWORD: admin not created", flush=True)
        elif admin_email and not db.query(Admin).filter(Admin.email == admin_email).first():
            db.add(Admin(
                username=os.getenv("DEMO_ADMIN_USERNAME", "admin").strip(),
                email=admin_email,
                hashed_password=hash_password(admin_password),
                role="superadmin",
            ))
            created.append(f"admin {admin_email}")

        db.commit()
        print("nothing to do" if not created else "created: " + ", ".join(created), flush=True)
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    raise SystemExit(main())
