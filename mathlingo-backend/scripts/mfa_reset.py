"""
Аварийный сброс MFA сотрудника (docs/ADMIN_MFA.md) — только с доступом к серверу и
базе, через веб-интерфейс такого действия нет.

    python scripts/mfa_reset.py --email admin@example.com [--yes]

Удаляет второй фактор и завершает все сессии сотрудника; при следующем входе —
только пароль (если для роли MFA обязательна — сотрудника попросят настроить её заново).
Запись в журнал безопасности.
"""
import argparse
import logging
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def main(argv=None, db=None) -> int:
    ap = argparse.ArgumentParser(description="Сбросить MFA сотрудника")
    ap.add_argument("--email", required=True)
    ap.add_argument("--yes", action="store_true", help="не спрашивать подтверждение")
    a = ap.parse_args(argv)
    from app.auth import invalidate_all_sessions
    from app.models import Admin, AdminMFA
    own = db is None
    if own:
        from app.database import SessionLocal
        db = SessionLocal()
    try:
        admin = db.query(Admin).filter(Admin.email == a.email).first()
        if admin is None:
            print("сотрудник не найден", file=sys.stderr)
            return 1
        row = db.query(AdminMFA).filter(AdminMFA.admin_id == admin.id).first()
        if row is None:
            print("MFA у сотрудника не настроена — нечего сбрасывать")
            return 0
        if not a.yes and input(f"Сбросить MFA для {admin.email}? [y/N] ").strip().lower() != "y":
            return 1
        db.delete(row)
        invalidate_all_sessions(admin)
        db.commit()
        logging.getLogger("mathlingo.security").warning("mfa_reset_by_cli admin_id=%s", admin.id)
        print(f"MFA сброшена, сессии {admin.email} завершены")
        return 0
    finally:
        if own:
            db.close()


if __name__ == "__main__":
    raise SystemExit(main())
