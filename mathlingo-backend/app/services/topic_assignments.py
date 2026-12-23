"""
Назначения тем каталога (ВКР-14, docs/ROLES.md). Отдельных отметок о выполнении
нет: оно считается из тех же попыток, что и учебный план, поэтому решённое по
назначению идёт в план, а решённое раньше — засчитывается в назначение.
Тема выполнена, когда сдана самостоятельная проверка (сразу или при пересдаче).
"""
from typing import Iterable

from sqlalchemy.orm import Session

from app.models import Assignment, Attempt, CatalogSkill, Skill, Task
from app.services import catalog, pilot

STEPS = ("diagnostic", "practice", "recheck")
TITLES = {"diagnostic": "Диагностика", "practice": "Практика", "recheck": "Проверка"}
UNAVAILABLE = {"code": "topic_unavailable", "message": "Тема сейчас недоступна"}


def _skill_id(a: Assignment) -> int:
    return int(a.content_id) if a.content_id.isdigit() else -1


class Topics:
    """
    Темы из списка назначений и ответы учеников по ним, загруженные разом: число
    запросов зависит от числа тем, а не учеников.
    """

    def __init__(self, db: Session, assignments: Iterable[Assignment], user_ids: Iterable[int]):
        wanted = {_skill_id(a) for a in assignments if a.content_type == "topic"}
        users = list(set(user_ids))
        self._topics = {}
        if not wanted:
            return
        offered = {skill.id for skill, _, _, _ in catalog.available(db)}
        for skill_id in wanted:
            self._topics[skill_id] = self._load(db, skill_id, users, skill_id in offered)

    @staticmethod
    def _load(db: Session, skill_id: int, users: list[int], offered: bool) -> dict:
        skill, entry = db.get(Skill, skill_id), db.get(CatalogSkill, skill_id)
        diagnostic = catalog.active_diagnostic(db, skill_id) if skill else None
        sets = {
            name: (group_id, catalog.published_task_ids(db, Task.task_group_id == group_id) if group_id else [])
            for name, group_id in (("practice", entry.practice_group_id if entry else None),
                                   ("recheck", entry.recheck_group_id if entry else None))
        }
        topic = {"subject_id": skill.subject_id if skill else None, "offered": offered,
                 "problem": None if offered else UNAVAILABLE, "answers": {}, "diagnosed": set(), "times": {}}
        # Посчитать выполнение можно и у снятой темы, пока целы её наборы:
        # сделанное остаётся за учеником.
        if not (diagnostic and entry and entry.min_correct and all(ids for _, ids in sets.values())):
            topic["problem"] = UNAVAILABLE
            return topic
        topic.update(sets=sets, min_correct=entry.min_correct)
        topic["diagnosed"] = {user_id for (user_id,) in db.query(Attempt.user_id).filter(
            Attempt.user_id.in_(users), Attempt.content_type == "diagnostic",
            Attempt.content_id == diagnostic.id).distinct()}
        task_ids = [i for _, ids in sets.values() for i in ids]
        rows = (db.query(Attempt.user_id, Attempt.id, Attempt.content_id, Attempt.is_correct, Attempt.created_at)
                .filter(Attempt.user_id.in_(users), Attempt.content_type == "task", Attempt.content_id.in_(task_ids))
                .order_by(Attempt.id).all())
        for user_id, attempt_id, task_id, correct, at in rows:
            topic["answers"].setdefault(user_id, []).append((attempt_id, task_id, correct))
            topic["times"][attempt_id] = at
        return topic

    def required(self, a: Assignment) -> tuple[list[dict], dict | None]:
        """Этапы темы без статусов и причина недоступности."""
        topic = self._topics[_skill_id(a)]
        stages = [{"key": key, "title": TITLES[key], "requires": list(STEPS[i - 1:i]),
                   "content": {"type": "topic", "id": _skill_id(a), "subject_id": topic["subject_id"], "retry": False},
                   "game": None} for i, key in enumerate(STEPS)]
        return stages, topic["problem"]

    def progress(self, a: Assignment, user_id: int) -> dict:
        """
        state: not_started | in_progress | failed (проверка не сдана) | completed;
        done — пройденные этапы, retry — идёт пересдача, completed_at.
        """
        topic = self._topics[_skill_id(a)]
        if "sets" not in topic:
            return {"state": "not_started", "done": set(), "retry": False, "completed_at": None}
        rows = topic["answers"].get(user_id, [])
        practice, check = (
            (group_id, ids, [row for row in rows if row[1] in set(ids)])
            for group_id, ids in (topic["sets"]["practice"], topic["sets"]["recheck"]))
        practised, _, retry, passed_at = pilot.steps_of(practice, check, topic["min_correct"])
        diagnosed = user_id in topic["diagnosed"]
        done = {"diagnostic"} if diagnosed else set()
        if passed_at is not None:
            state = "completed"
            done.add("recheck")
        else:
            state = "failed" if retry else "in_progress" if diagnosed or rows else "not_started"
        if (retry["practice"] if retry and passed_at is None else practised)["done"]:
            done.add("practice")
        return {"state": state, "done": done, "retry": bool(retry) and passed_at is None,
                "completed_at": topic["times"].get(passed_at)}

    def stages(self, a: Assignment, progress: dict) -> list[dict]:
        """Этапы со статусами для ученика: следующий открыт после предыдущего."""
        stages, problem = self.required(a)
        previous = True
        for stage in stages:
            done = stage["key"] in progress["done"]
            stage["status"] = ("done" if done else "unavailable" if problem and not self._topics[_skill_id(a)]["offered"]
                               else "available" if previous else "locked")
            stage["content"]["retry"] = progress["retry"] and stage["key"] != "diagnostic"
            previous = done
        return stages
