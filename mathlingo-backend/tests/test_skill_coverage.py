"""Сверка покрытия навыков для пилота (scripts/skill_coverage.py): находит
пробелы трёх шагов и ничего не пишет в базу."""
import importlib.util
import json
from pathlib import Path

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import Attempt, Diagnostic, ExamTask, GameScenario, Skill, Subject, Task, User

SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "skill_coverage.py"
spec = importlib.util.spec_from_file_location("skill_coverage", SCRIPT)
skill_coverage = importlib.util.module_from_spec(spec)
spec.loader.exec_module(skill_coverage)


@pytest.fixture
def db_file(tmp_path):
    path = tmp_path / "coverage.db"
    engine = create_engine(f"sqlite:///{path}")
    Base.metadata.create_all(engine)
    s = sessionmaker(bind=engine)()
    subj = Subject(name="Производные", code="derivatives", order=10)
    s.add(subj)
    s.flush()
    full = Skill(subject_id=subj.id, name="Производная степенной функции", code="power", order=1)
    thin = Skill(subject_id=subj.id, name="Касательная", code="tangent", order=2)
    s.add_all([full, thin])
    s.flush()

    def task(skill, status="published", level="standard"):
        t = Task(title="t", subject="Производные", subject_id=subj.id, skill_id=skill.id,
                 status=status, level=level, content="?", correct_answer="1")
        s.add(t)
        s.flush()
        return t

    d1, d2, p1, p2 = task(full), task(full), task(full, level="basic"), task(full)
    s.add(Diagnostic(skill_id=full.id, task_ids=[d1.id, d2.id], is_active=True))
    hidden = task(thin, status="archived")
    only = task(thin)
    s.add(Diagnostic(skill_id=thin.id, task_ids=[only.id, hidden.id], is_active=True))
    s.add(GameScenario(template_key="derivfall", config={}, status="published", skill_id=full.id))
    u = User(username="u", email="u@example.test", hashed_password="x")
    s.add(u)
    s.flush()
    s.add_all([
        Attempt(user_id=u.id, content_type="task", content_id=p1.id, skill_id=full.id, is_correct=False, hints_used=2),
        Attempt(user_id=u.id, content_type="task", content_id=p2.id, skill_id=full.id, is_correct=True, hints_used=0),
        Attempt(user_id=u.id, content_type="task", content_id=only.id, skill_id=thin.id, is_correct=True, hints_used=0),
    ])
    s.add(ExamTask(exam="ege", track="profile", task_number=7, topic="Производная", statement="f'(3)?", answer="6"))
    s.commit()
    s.close()
    engine.dispose()
    return path


def run(monkeypatch, capsys, db_file, *args):
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_file}")
    assert skill_coverage.main(list(args)) == 0
    return capsys.readouterr().out


def test_ready_skill_and_gaps(monkeypatch, capsys, db_file):
    out = json.loads(run(monkeypatch, capsys, db_file, "--match", "производн", "--json"))
    skills = {s["code"]: s for s in out["skills"]}

    power = skills["power"]
    assert power["ready"] is True
    assert power["published_tasks"] == 4 and power["outside_diagnostic"] == 2
    assert power["by_level"] == {"standard": 3, "basic": 1}
    assert power["game_scenarios"] == [{"id": power["game_scenarios"][0]["id"], "template": "derivfall"}]
    assert power["task_attempts_with_hints"] == 1

    tangent = skills["tangent"]
    assert tangent["ready"] is False
    gaps = " | ".join(tangent["gaps"])
    assert "неопубликованные" in gaps            # архивное задание в диагностике
    assert "вне диагностики опубликованных заданий 0" in gaps
    assert "ни в одной попытке" in gaps          # сигнал подсказок не проверен

    assert [e["number"] for e in out["exam_tasks_unlinked"]] == [7]


def test_text_output_and_filters(monkeypatch, capsys, db_file):
    out = run(monkeypatch, capsys, db_file, "--subject", "derivatives")
    assert "[ГОТОВ] derivatives/power" in out
    assert "[ПРОБЕЛЫ] derivatives/tangent" in out
    assert "навыков по фильтру не найдено" in run(monkeypatch, capsys, db_file, "--subject", "integrals")


def test_connection_is_read_only(db_file):
    engine = skill_coverage.read_only_engine(f"sqlite:///{db_file}")
    with engine.connect() as conn:
        assert conn.execute(text("select count(*) from skills")).scalar() == 2
        with pytest.raises(OperationalError):
            conn.execute(text("delete from skills"))
    engine.dispose()
