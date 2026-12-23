"""Время занятий на PostgreSQL: миграция туда-обратно и одновременные отправки одного визита."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta

from sqlalchemy import create_engine, inspect
from sqlalchemy.orm import sessionmaker

from app.models import LessonVisit, Skill, Subject, User
from app.services import lesson_time
from tests.pg_isolated import isolated_database, requires_pg
from tests.test_worker_schema_pg import _alembic

BEFORE = "a9b0c1d2e3f4"


@requires_pg
def test_migration_goes_both_ways_and_parallel_sends_keep_one_row():
    with isolated_database("mllt") as url:
        engine = create_engine(url, pool_size=12)
        try:
            _alembic(url, "upgrade", "head")
            assert inspect(engine).has_table("lesson_visits")
            _alembic(url, "downgrade", BEFORE)
            assert not inspect(engine).has_table("lesson_visits")
            _alembic(url, "upgrade", "head")

            Session = sessionmaker(bind=engine)
            with Session() as db:
                user = User(username="timer", email="timer@example.com", hashed_password="x")
                subject = Subject(name="Время", code="time")
                db.add_all([user, subject])
                db.commit()
                skill = Skill(name="Тема", code="time_skill", subject_id=subject.id)
                db.add(skill)
                db.commit()
                user_id, skill_id = user.id, skill.id

            start = datetime.utcnow()

            def send(value: int, at: datetime = start):
                with Session() as db:
                    return lesson_time.record(db, db.get(User, user_id), "visit-parallel", skill_id, "practice", value, now=at)

            with ThreadPoolExecutor(8) as pool:
                first = list(pool.map(send, [10_000] * 24))
            assert set(first) == {10_000}
            later = start + timedelta(minutes=10)
            with ThreadPoolExecutor(8) as pool:
                list(pool.map(lambda value: send(value, later), [200_000, 50_000, 400_000, 100_000] * 6))
            with Session() as db:
                (row,) = db.query(LessonVisit).all()
                assert row.active_ms == 400_000
                db.delete(db.get(User, user_id))  # каскад в самой базе
                db.commit()
                assert db.query(LessonVisit).count() == 0
        finally:
            engine.dispose()
