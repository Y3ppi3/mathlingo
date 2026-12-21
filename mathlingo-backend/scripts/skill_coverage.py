"""
Сверка покрытия навыков для пилота Adaptive Learning — только чтение.

Пакет 2 плана (docs/roadmap/ARCHITECTURE_PLAN.md): для каждого навыка-кандидата
проверить, есть ли все три шага пилота — диагностика, опубликованная практика и
отдельный вариант для повторной проверки, — и можно ли отличить самостоятельный
ответ от ответа с подсказкой.

Скрипт ничего не пишет: соединение открывается в режиме только чтения
(PostgreSQL — default_transaction_read_only, SQLite — mode=ro), в конце —
откат. Персональные данные не выводятся: по попыткам только агрегаты.

    DATABASE_URL=... python scripts/skill_coverage.py --match производн
    DATABASE_URL=... python scripts/skill_coverage.py --subject derivatives --json

Что считается (по каждому навыку):
  • задания: опубликованные (status=published, не в архиве) — всего и по уровням;
  • диагностика: активная последняя (её отдаёт /skills/{id}/diagnostic), сколько
    в ней заданий и сколько из них сейчас не опубликованы — такие задания API
    диагностики всё равно отдаст ученику;
  • практика и повторная проверка: опубликованные задания вне диагностики —
    нужно хотя бы 2 (одно на практику, другое на новый вариант);
  • игровые сценарии с этим навыком: опубликованные; их попытки пишутся с
    hints_used=0, поэтому для оценки самостоятельности не годятся;
  • попытки: число по источникам, доля с подсказкой (есть ли вообще сигнал).
Тренажёр ЕГЭ/ОГЭ к навыкам не привязан (ExamTask без skill_id, попытка без
skill_id) — задания тренажёра по теме выводятся отдельно, как кандидаты.
"""
import argparse
import json
import os
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy import create_engine  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402

from app.models import Attempt, Diagnostic, ExamTask, GameScenario, Skill, Subject, Task  # noqa: E402

MIN_OUTSIDE_DIAGNOSTIC = 2


def read_only_engine(url: str):
    if url.startswith("sqlite"):
        path = url.split("///", 1)[1] if "///" in url else ""
        if not path or path == ":memory:":
            raise SystemExit("нужен файл SQLite, не :memory:")
        import sqlite3
        uri = f"file:{Path(path).resolve()}?mode=ro"
        return create_engine("sqlite://", creator=lambda: sqlite3.connect(uri, uri=True))
    return create_engine(url, connect_args={"options": "-c default_transaction_read_only=on"},
                         hide_parameters=True)


def published(q):
    return q.filter(Task.status == "published", Task.archived_at.is_(None))


def skill_report(db, skill: Skill) -> dict:
    tasks = published(db.query(Task).filter(Task.skill_id == skill.id)).all()
    task_ids = {t.id for t in tasks}

    diag = (db.query(Diagnostic)
            .filter(Diagnostic.skill_id == skill.id, Diagnostic.is_active.is_(True))
            .order_by(Diagnostic.id.desc()).first())
    diag_ids = list(diag.task_ids or []) if diag else []
    diag_unpublished = [tid for tid in diag_ids if tid not in task_ids]
    outside = sorted(task_ids - set(diag_ids))

    scenarios = (db.query(GameScenario)
                 .filter(GameScenario.skill_id == skill.id, GameScenario.status == "published").all())

    attempts = db.query(Attempt.source, Attempt.content_type, Attempt.hints_used).filter(Attempt.skill_id == skill.id).all()
    by_kind = Counter(f"{a.content_type}/{a.source}" for a in attempts)
    task_attempts = [a for a in attempts if a.content_type in ("task", "diagnostic")]
    with_hints = sum(1 for a in task_attempts if (a.hints_used or 0) > 0)

    gaps = []
    if not tasks:
        gaps.append("нет опубликованных заданий")
    if not diag:
        gaps.append("нет активной диагностики")
    elif not diag_ids:
        gaps.append("диагностика пустая")
    if diag_unpublished:
        gaps.append(f"в диагностике неопубликованные задания: {diag_unpublished}")
    if len(outside) < MIN_OUTSIDE_DIAGNOSTIC:
        gaps.append(f"вне диагностики опубликованных заданий {len(outside)} — нужно ≥ {MIN_OUTSIDE_DIAGNOSTIC} (практика + новый вариант)")
    if task_attempts and with_hints == 0:
        gaps.append("ни в одной попытке по заданиям нет подсказки — сигнал «самостоятельно» не проверен")

    return {
        "skill_id": skill.id, "code": skill.code, "name": skill.name, "active": bool(skill.is_active),
        "published_tasks": len(tasks),
        "by_level": dict(Counter(t.level for t in tasks)),
        "by_answer_type": dict(Counter(t.answer_type for t in tasks)),
        "diagnostic": {"id": diag.id, "tasks": len(diag_ids), "unpublished": diag_unpublished} if diag else None,
        "outside_diagnostic": len(outside),
        "game_scenarios": [{"id": s.id, "template": s.template_key} for s in scenarios],
        "attempts": dict(by_kind),
        "task_attempts_with_hints": with_hints,
        "ready": not gaps,
        "gaps": gaps,
    }


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--subject", help="code раздела (например, derivatives)")
    ap.add_argument("--match", help="подстрока в названии раздела или навыка (без учёта регистра)")
    ap.add_argument("--json", action="store_true", help="вывести JSON")
    args = ap.parse_args(argv)

    url = os.getenv("DATABASE_URL")
    if not url:
        raise SystemExit("нужен DATABASE_URL")
    db = sessionmaker(bind=read_only_engine(url))()
    try:
        q = db.query(Skill, Subject).join(Subject, Subject.id == Skill.subject_id)
        if args.subject:
            q = q.filter(Subject.code == args.subject)
        rows = q.order_by(Subject.order, Skill.order, Skill.id).all()
        if args.match:
            m = args.match.lower()
            rows = [(s, sub) for s, sub in rows if m in s.name.lower() or m in sub.name.lower() or m in s.code.lower()]

        report = []
        for skill, subject in rows:
            item = skill_report(db, skill)
            item["subject"] = subject.code
            report.append(item)

        exam = []
        if args.match:
            m = args.match.lower()
            exam = [{"id": e.id, "exam": e.exam, "track": e.track, "number": e.task_number, "topic": e.topic}
                    for e in db.query(ExamTask).all() if e.topic and m in e.topic.lower()]
    finally:
        db.rollback()
        db.close()

    if args.json:
        print(json.dumps({"skills": report, "exam_tasks_unlinked": exam}, ensure_ascii=False, indent=2))
        return 0

    if not report:
        print("навыков по фильтру не найдено")
    for r in report:
        mark = "ГОТОВ" if r["ready"] else "ПРОБЕЛЫ"
        print(f"[{mark}] {r['subject']}/{r['code']} — {r['name']} (id {r['skill_id']}{'' if r['active'] else ', выключен'})")
        d = r["diagnostic"]
        print(f"    задания: {r['published_tasks']} опубл. {r['by_level'] or ''}; диагностика: "
              f"{'нет' if not d else str(d['tasks']) + ' зад.'}; вне диагностики: {r['outside_diagnostic']}; "
              f"игровых сценариев: {len(r['game_scenarios'])}")
        print(f"    попытки: {r['attempts'] or 'нет'}; с подсказкой (задания): {r['task_attempts_with_hints']}")
        for g in r["gaps"]:
            print(f"    − {g}")
    if exam:
        sample = ", ".join("{} №{}".format(e["exam"], e["number"]) for e in exam[:5])
        print(f"\nЗадания тренажёра по теме без привязки к навыку: {len(exam)} (напр. {sample})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
