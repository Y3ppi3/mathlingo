"""Отдельные временные базы на сервере из TEST_DATABASE_URL (только PostgreSQL).

Для проверок, которым нужна собственная база: миграции «с нуля», атомарность
восстановления. Рабочие и общие тестовые базы не трогаются: база создаётся с
уникальным именем и удаляется после теста. Без TEST_DATABASE_URL=postgresql://…
тесты пропускаются.
"""
import contextlib
import os
import uuid

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL", "")
requires_pg = pytest.mark.skipif(not TEST_DATABASE_URL.startswith("postgresql"),
                                 reason="нужен TEST_DATABASE_URL=postgresql://… (отдельный сервер для тестов)")


def _admin_engine():
    url = make_url(TEST_DATABASE_URL).set(database="postgres")
    return create_engine(url, isolation_level="AUTOCOMMIT")


@contextlib.contextmanager
def isolated_database(prefix: str):
    """Пустая база `<prefix>_<случайный суффикс>`; отдаёт её URL (str с паролем)."""
    name = f"{prefix}_{uuid.uuid4().hex[:10]}"
    admin = _admin_engine()
    with admin.connect() as c:
        c.execute(text(f'CREATE DATABASE "{name}"'))
    try:
        yield make_url(TEST_DATABASE_URL).set(database=name).render_as_string(hide_password=False)
    finally:
        with admin.connect() as c:
            c.execute(text("select pg_terminate_backend(pid) from pg_stat_activity where datname = :n and pid <> pg_backend_pid()"),
                      {"n": name})
            c.execute(text(f'DROP DATABASE IF EXISTS "{name}"'))
        admin.dispose()
