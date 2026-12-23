"""
Creates a staff account from the command line.

This is the recommended way to create the first administrator: it needs shell
access to the server instead of an HTTP endpoint that anyone could reach first
(see SEC-002 in docs/audit/SECURITY_AUDIT.md).

    python scripts/create_admin.py --email admin@example.com --username admin [--role superadmin]

The password is read interactively (or from ADMIN_PASSWORD for automation) and
is never printed.
"""
import argparse
import getpass
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.auth import MIN_PASSWORD_LENGTH, hash_password  # noqa: E402
from app.database import SessionLocal  # noqa: E402
from app.models import Admin  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--email", required=True)
    parser.add_argument("--username", required=True)
    parser.add_argument("--role", default="superadmin", choices=Admin.ROLES)
    args = parser.parse_args()

    password = os.getenv("ADMIN_PASSWORD") or getpass.getpass("Password: ")
    if len(password) < MIN_PASSWORD_LENGTH:
        print(f"Password must be at least {MIN_PASSWORD_LENGTH} characters", file=sys.stderr)
        return 1

    db = SessionLocal()
    try:
        if db.query(Admin).filter((Admin.email == args.email) | (Admin.username == args.username)).first():
            print("An admin with this email or username already exists", file=sys.stderr)
            return 1
        db.add(Admin(
            username=args.username,
            email=args.email,
            hashed_password=hash_password(password),
            role=args.role,
        ))
        db.commit()
        print(f"created {args.role} account", flush=True)
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(main())
