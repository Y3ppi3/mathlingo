"""
Загрузка учебных наборов пилота Adaptive Learning (content_packs/pilot_*.json):
разделы, навыки, задания, диагностика и группы практики / повторной проверки.

    python scripts/load_pilot_content.py --database-url URL          # только показать
    python scripts/load_pilot_content.py --database-url URL --apply  # записать
    scripts/stand.sh pilot                                           # на стенде

Адрес базы задаётся ТОЛЬКО явно: DATABASE_URL из окружения и .env не берётся, а
база из .env (рабочая) отклоняется. Пароль можно передать через PGPASSWORD.

Повторный запуск ничего не добавляет. Если в базе уже есть задание или
диагностика с другим содержимым, скрипт останавливается, ничего не записав:
правки редактора не перетираются. Задания публикуются сразу, без редакционного
цикла, — перед показом настоящим ученикам набор должен проверить человек.
"""
import argparse
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE)]

from dotenv import dotenv_values  # noqa: E402

from backup import _ident  # noqa: E402

DEFAULT_PACK = HERE.parent / "content_packs" / "pilot_derivatives.json"
ENV_FILE = HERE.parent / ".env"


class Conflict(RuntimeError):
    pass


def load(db, pack: dict) -> dict:
    """Добавляет недостающее в открытой транзакции; commit/rollback — за вызывающим."""
    from app.models import CatalogSkill, Diagnostic, Skill, SkillPrerequisite, Subject, Task, TaskGroup
    from app.services import catalog
    from app.services.pilot import GROUP_SETS, group_name

    created, conflicts, ids = [], [], {}

    def add(row, label):
        db.add(row)
        db.flush()
        created.append(label)
        return row

    spec = pack["subject"]
    subject = db.query(Subject).filter(Subject.code == spec["code"]).first()
    if not subject:
        subject = add(Subject(**spec, is_active=True), f"раздел {spec['code']}")

    for skill_spec in pack["skills"]:
        code, name = skill_spec["code"], skill_spec["name"]
        skill = db.query(Skill).filter(Skill.subject_id == subject.id, Skill.code == code).first()
        if not skill:
            skill = add(Skill(subject_id=subject.id, code=code, name=name, order=skill_spec["order"],
                              is_active=True), f"навык {code}")
        elif skill.name != name or not skill.is_active:
            conflicts.append(f"навык {code}: другое название или выключен")

        entry = ids[code] = {"skill_id": skill.id, "groups": {}, "tasks": {}, "diagnostic_id": None}
        for set_name in GROUP_SETS:
            title = group_name(name, set_name)
            groups = db.query(TaskGroup).filter(TaskGroup.name == title).all()
            if len(groups) > 1:
                conflicts.append(f"несколько групп «{title}»")
            group = groups[0] if groups else add(TaskGroup(name=title), f"группа «{title}»")
            entry["groups"][set_name] = group.id

        diagnostic_ids = []
        for item in skill_spec["tasks"]:
            explanation = item.get("explanation")
            fields = {
                "subject": subject.code, "subject_id": subject.id,
                "task_group_id": entry["groups"].get(item["set"]),
                "content": item["content"],
                "description": Task.EXPLANATION_PREFIX + explanation if explanation else None,
                "answer_type": item["answer_type"], "options": item.get("options"),
                "correct_answer": item["correct_answer"], "level": item["level"],
                "estimated_time_seconds": item["seconds"],
            }
            found = db.query(Task).filter(Task.skill_id == skill.id, Task.title == item["title"]).all()
            if not found:
                task = add(Task(skill_id=skill.id, title=item["title"], status="published",
                                published_at=datetime.now(timezone.utc).replace(tzinfo=None), **fields), f"задание «{item['title']}» ({code})")
            else:
                task = found[0]
                differs = sorted(k for k, v in fields.items() if getattr(task, k) != v)
                if len(found) > 1 or task.status != "published" or task.archived_at:
                    differs.append("статус или дубликат")
                if differs:
                    conflicts.append(f"задание {task.id} «{task.title}»: отличается {', '.join(differs)}")
            entry["tasks"][task.id] = (item["set"], item["subtype"], item["answer_type"], item["title"])
            if item["set"] == "diagnostic":
                diagnostic_ids.append(task.id)

        # API отдаёт самую новую активную диагностику — вторую не создаём.
        existing = db.query(Diagnostic).filter(Diagnostic.skill_id == skill.id).all()
        active = [d for d in existing if d.is_active]
        if len(active) == 1 and active[0].task_ids == diagnostic_ids:
            diagnostic = active[0]
        elif active or any(d.task_ids == diagnostic_ids for d in existing):
            conflicts.append(f"навык {code}: уже есть другая или отключённая диагностика")
            diagnostic = None
        else:
            diagnostic = add(Diagnostic(skill_id=skill.id, task_ids=diagnostic_ids), f"диагностика {code}")
        entry["diagnostic_id"] = diagnostic.id if diagnostic else None

        # Запись каталога заводится один раз: дальше её ведёт редактор в админке.
        if db.get(CatalogSkill, skill.id) is None and not conflicts:
            meta = skill_spec.get("meta") or {}
            row = add(CatalogSkill(
                skill_id=skill.id, practice_group_id=entry["groups"]["practice"],
                recheck_group_id=entry["groups"]["recheck"], min_correct=meta.get("min_correct"),
                # Длительности заданы в наборе для каждого задания.
                durations_confirmed=True,
                meta={k: meta[k] for k in ("prerequisites", "course", "explorer", "criterion", "min_correct")
                      if k in meta} or None,
            ), f"тема каталога {code}")
            for reference in skill_spec.get("requires", []):
                subject_code, required_code = reference.split("/")
                required = (db.query(Skill).join(Subject, Subject.id == Skill.subject_id)
                            .filter(Subject.code == subject_code, Skill.code == required_code).first())
                if required is None:
                    conflicts.append(f"тема {code}: нет предпосылки {reference} (загрузите все наборы)")
                else:
                    db.add(SkillPrerequisite(skill_id=skill.id, requires_skill_id=required.id))
            if not conflicts:
                found = catalog.publish(db, skill, row)
                if found:
                    conflicts.append(f"тема {code}: не опубликована ({', '.join(found)})")

    if conflicts:
        raise Conflict("\n".join(conflicts))
    return {"created": created, "skills": ids}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--database-url", required=True, help="база-получатель (явно, не из .env)")
    ap.add_argument("--apply", action="store_true", help="записать (по умолчанию — только показать)")
    ap.add_argument("--pack", type=Path, help="один набор (по умолчанию — все pilot_*.json)")
    args = ap.parse_args(argv)

    env_url = dotenv_values(ENV_FILE).get("DATABASE_URL")
    if env_url and _ident(env_url) == _ident(args.database_url):
        print("отказ: это база из .env (рабочая); набор грузится только в отдельную", file=sys.stderr)
        return 2

    os.environ["DATABASE_URL"] = args.database_url  # до импорта app: он читает окружение
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    from app.services.pilot import pack_paths

    packs = [json.loads(p.read_text(encoding="utf-8")) for p in ([args.pack] if args.pack else pack_paths())]
    db = sessionmaker(bind=create_engine(args.database_url, hide_parameters=True), autoflush=False)()
    try:
        # Все наборы в одной транзакции: расхождение в одном не оставляет базу наполовину заполненной.
        result = {"created": [], "skills": {}}
        for pack in packs:
            loaded = load(db, pack)
            result["created"] += loaded["created"]
            result["skills"].update(loaded["skills"])
        if args.apply:
            db.commit()
    except Conflict as e:
        print(f"ничего не записано, расхождения с базой:\n{e}", file=sys.stderr)
        return 1
    finally:
        db.rollback()
        db.close()

    verb = "создано" if args.apply else "будет создано (пробный запуск, ничего не записано)"
    print(f"{verb}: {len(result['created'])}")
    if not args.apply:  # без записи id из базы не настоящие
        for label in result["created"]:
            print(f"  + {label}")
        return 0
    for code, entry in result["skills"].items():
        print(f"{code}: skill_id={entry['skill_id']} diagnostic_id={entry['diagnostic_id']} "
              f"group practice={entry['groups']['practice']} recheck={entry['groups']['recheck']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
