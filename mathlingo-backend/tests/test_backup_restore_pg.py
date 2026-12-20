"""Восстановление атомарно: ошибка посреди pg_restore не оставляет полубазу.

Только на ОТДЕЛЬНЫХ временных базах (tests/pg_isolated.py); нужен клиент
PostgreSQL (pg_dump/pg_restore/psql — PATH или PG_BIN).

Ошибка воспроизводится детерминированно и именно «посередине»: индекс по
функции создаётся в post-data, ПОСЛЕ таблиц и загрузки данных. В исходной базе
функцию переопределили так, что на одной из строк она делит на ноль, — создание
индекса при восстановлении падает, когда таблицы с данными уже созданы.
"""
import json
import os
import subprocess
from pathlib import Path

import pytest
from sqlalchemy import create_engine, text

from scripts import backup as bk
from tests.pg_isolated import isolated_database, requires_pg


def _have_client() -> bool:
    try:
        bk._bin("pg_restore")
        bk._bin("pg_dump")
        bk._bin("psql")
        return True
    except bk.BackupError:
        return False


# PG_CLIENT_REQUIRED=1 (CI, job backend-postgres): отсутствие сервера или клиента —
# ошибка, а не пропуск: иначе атомарность восстановления молча не проверялась бы.
_REQUIRED = os.getenv("PG_CLIENT_REQUIRED") == "1"
if _REQUIRED:
    pytestmark = []
else:
    pytestmark = [requires_pg, pytest.mark.skipif(not _have_client(), reason="нет pg_dump/pg_restore/psql (PG_BIN)")]


@pytest.fixture(autouse=True)
def _require_pg_client():
    if _REQUIRED:
        if not os.getenv("TEST_DATABASE_URL", "").startswith("postgresql"):
            pytest.fail("PG_CLIENT_REQUIRED=1, но TEST_DATABASE_URL не указывает на PostgreSQL")
        if not _have_client():
            pytest.fail("PG_CLIENT_REQUIRED=1, но pg_dump/pg_restore/psql не найдены (PG_BIN)")


def _sql(url: str, *stmts: str) -> None:
    e = create_engine(url)
    try:
        with e.begin() as c:
            for s in stmts:
                c.execute(text(s))
    finally:
        e.dispose()


def _seed_source(url: str, poisoned: bool) -> None:
    _sql(url,
         "create table subjects (id serial primary key, name text not null)",
         "insert into subjects(name) select 'subject ' || g from generate_series(1, 50) g",
         "create function f(x int) returns int language sql immutable as 'select x'",
         "create table t (x int)",
         "insert into t values (0), (1), (2)",
         "create index t_fx on t (f(x))")
    if poisoned:  # индекс уже построен; при восстановлении он строится заново — и падает на x = 0
        _sql(url, "create or replace function f(x int) returns int language sql immutable as 'select 1 / x'")


def test_failed_restore_leaves_target_empty_and_retry_succeeds(tmp_path: Path, monkeypatch):
    with isolated_database("mlbk_src_bad") as bad_src, isolated_database("mlbk_src_good") as good_src, \
            isolated_database("ml_restore_test") as target, isolated_database("ml_restore_ctrl") as control:
        monkeypatch.setenv("DATABASE_URL", bad_src)           # «рабочая» база — не цель
        _seed_source(bad_src, poisoned=True)
        _seed_source(good_src, poisoned=False)
        bad = bk.create(tmp_path / "bad", encrypt=False, source_url=bad_src)
        good = bk.create(tmp_path / "good", encrypt=False, source_url=good_src)

        # Контроль: без --single-transaction та же ошибка оставляет таблицы с данными —
        # то есть она действительно случается посреди восстановления.
        r = subprocess.run([bk._bin("pg_restore"), "--no-owner", "--no-acl", "--exit-on-error",
                            "--dbname", bk._libpq_url(control), str(bad)], capture_output=True, text=True)
        assert r.returncode != 0 and "CREATE INDEX t_fx" in r.stderr      # язык сообщения зависит от локали сервера
        assert bk.target_object_count(control) > 0
        assert int(bk._psql(control, "select count(*) from subjects")) == 50

        # Атомарное восстановление: ошибка — и цель пустая.
        with pytest.raises(bk.BackupError, match="pg_restore"):
            bk.restore(bad, target)
        assert bk.target_object_count(target) == 0
        record = json.loads((tmp_path / "bad" / bk.RESULTS).read_text().splitlines()[-1])
        assert record["ok"] is False and record["target_objects_after_failure"] == 0
        assert "CREATE INDEX t_fx" in record["error"]

        # Повторная попытка в ту же базу проходит (проверки цели не мешают: она пустая).
        res = bk.restore(good, target)
        assert res["ok"] and res["row_counts"]["subjects"] == 50
        assert bk.target_object_count(target) > 0

        # Проверки цели сохранены: теперь непустая — повторное восстановление запрещено.
        with pytest.raises(bk.BackupError, match="не пустая"):
            bk.restore(good, target)
        # И в рабочую базу (DATABASE_URL) восстановить нельзя.
        with pytest.raises(bk.BackupError):
            bk.restore(good, bad_src)
