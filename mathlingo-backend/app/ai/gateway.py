"""
AI Gateway: единая точка вызова LLM для всей платформы.

    chat(db, purpose, request, actor) -> GatewayResult | AIUnavailable

Порядок (docs/AI_GATEWAY.md, docs/AI_ROUTING.md):
1. Маршрут назначения (ai_routes): включён? есть цепочка моделей?
2. Входные ограничения: размер запроса, лимит вывода.
3. Для каждого шага цепочки (не больше max_chain):
   * модель и подключение активны, провайдер виден на этом сервере;
   * политика данных: allow_external=False — только локальные провайдеры;
   * circuit breaker не разомкнут;
   * стоимость: при лимитах по деньгам цена должна быть известна;
   * резерв бюджета (atomic) — исчерпан → отказ без fallback;
   * запрос с ограниченным числом повторов (экспоненциальная задержка + jitter);
   * итог бюджета, журнал, состояние breaker.
4. Все шаги не удались → AIUnavailable; вызывающий код обязан иметь
   детерминированный запасной путь (обучение работает без AI).

Ответ модели — недоверенные данные: длина ограничена, JSON проверяется,
HTML/код вызывающий код не исполняет.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import random
import threading
import time
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any, Callable, Dict, List, Optional

import httpx
from sqlalchemy.orm import Session, sessionmaker

from app.ai import breaker, budget, netguard
from app.ai import secrets as secretbox
from app.ai import settings as ai_settings
from app.ai.providers import build_adapter
from app.ai.providers.catalog import get as get_spec
from app.ai.redact import redact
from app.ai.types import ChatRequest, ChatResult, ProviderError

MAX_OUTPUT_CHARS = 20000
NO_RETRY = {"auth", "permission", "model_unavailable", "tls", "bad_request", "config", "blocked", "quota",
            "bad_response", "cancelled"}

_semaphores: Dict[int, threading.BoundedSemaphore] = {}
_sem_lock = threading.Lock()


@dataclass
class Actor:
    kind: str  # student | admin | system
    id: Optional[int] = None

    def ref(self) -> Optional[str]:
        if self.id is None:
            return None
        if self.kind == "admin":
            return f"admin:{self.id}"
        # Ученик в журнале — псевдоним (HMAC), а не id: журнал не раскрывает,
        # кто именно спрашивал, но позволяет посчитать уникальных.
        key = (os.getenv("SECRET_KEY") or "mathlingo").encode()
        return "u:" + hmac.new(key, str(self.id).encode(), hashlib.sha256).hexdigest()[:16]


@dataclass
class HopRecord:
    provider: Optional[str]
    model: Optional[str]
    status: str
    error_kind: Optional[str] = None
    message: Optional[str] = None

    def as_dict(self) -> dict:
        return self.__dict__.copy()


@dataclass
class GatewayResult:
    text: str
    provider: str
    model: str
    model_db_id: int
    input_tokens: Optional[int]
    output_tokens: Optional[int]
    cost: Optional[Decimal]
    currency: Optional[str]
    latency_ms: int
    fallback_used: bool
    is_test: bool
    hops: List[HopRecord] = field(default_factory=list)


class AIUnavailable(Exception):
    """reason: disabled | no_route | budget | busy | too_large | all_failed | cancelled"""

    def __init__(self, reason: str, message: str, hops: Optional[List[HopRecord]] = None):
        super().__init__(message)
        self.reason = reason
        self.message = message
        self.hops = hops or []


def _semaphore(limit: int) -> threading.BoundedSemaphore:
    with _sem_lock:
        sem = _semaphores.get(limit)
        if sem is None:
            sem = _semaphores[limit] = threading.BoundedSemaphore(limit)
        return sem


def connection_secrets(conn) -> Dict[str, str]:
    """
    Расшифрованные секреты подключения. Для полей без сохранённого секрета —
    переменная окружения AI_<PROVIDER>_<FIELD> (совместимость с настройкой
    через окружение). Ошибка расшифровки → ProviderError(config).
    """
    out: Dict[str, str] = {}
    spec = get_spec(conn.provider)
    fields = [f.name for f in spec.fields if f.secret] if spec else []
    for name in fields:
        token = (conn.secrets or {}).get(name)
        if token:
            try:
                out[name] = secretbox.decrypt(token, conn.uid, name)
            except secretbox.SecretsUnavailable as e:
                raise ProviderError("config", str(e))
        else:
            env = os.getenv(f"AI_{conn.provider.upper()}_{name.upper()}", "")
            if env:
                from app.ai.redact import register_secret
                register_secret(env)
                out[name] = env
    return out


def price_known(model) -> bool:
    return model.input_price_per_mtok is not None and model.output_price_per_mtok is not None


def estimate_cost(model, input_chars: int, max_tokens: int) -> Optional[Decimal]:
    """Верхняя оценка для резерва (≈4 символа на токен на входе + весь лимит вывода)."""
    if not price_known(model):
        return None
    tin = Decimal(input_chars // 3 + 1)  # с запасом: кириллица дробится сильнее
    return (tin * Decimal(model.input_price_per_mtok) + Decimal(max_tokens) * Decimal(model.output_price_per_mtok)) / Decimal(1_000_000)


def actual_cost(model, result: ChatResult) -> Optional[Decimal]:
    u = result.usage
    if not price_known(model) or u.input_tokens is None or u.output_tokens is None:
        return None
    return (Decimal(u.input_tokens) * Decimal(model.input_price_per_mtok)
            + Decimal(u.output_tokens) * Decimal(model.output_price_per_mtok)) / Decimal(1_000_000)


class Gateway:
    def __init__(self, transport: Optional[httpx.BaseTransport] = None,
                 resolver: netguard.Resolver = netguard.system_resolver,
                 sleep: Callable[[float], None] = time.sleep):
        self.transport = transport
        self.resolver = resolver
        self.sleep = sleep

    # ------------------------------------------------------------------
    def _limits(self, cfg: Dict[str, Any], purpose: str, actor: Actor) -> List[budget.Limit]:
        day, month = budget.period_keys()
        dec = lambda v: None if v is None else Decimal(str(v))  # noqa: E731
        limits = [
            budget.Limit("global", day, cfg["global_daily_requests"], dec(cfg["global_daily_cost"])),
            budget.Limit("global", month, cfg["global_monthly_requests"], dec(cfg["global_monthly_cost"])),
            budget.Limit(f"purpose:{purpose}", day, (cfg.get("per_purpose_daily_requests") or {}).get(purpose)),
        ]
        if actor.id is not None and actor.kind == "student":
            limits.append(budget.Limit(f"user:{actor.id}", day, cfg["per_user_daily_requests"]))
        elif actor.id is not None and actor.kind == "admin":
            limits.append(budget.Limit(f"admin:{actor.id}", day, cfg["per_admin_daily_requests"]))
        return limits

    def _log(self, s: Session, **kw) -> None:
        from app.models import AIRequestLog
        if kw.get("error_message"):
            kw["error_message"] = redact(kw["error_message"])[:500]
        s.add(AIRequestLog(**kw))
        s.commit()

    def resolve_chain(self, db: Session, purpose: str):
        """[(AIModel, AIConnection, spec, step)] — без проверок бюджета; для UI и тестов."""
        from app.models import AIConnection, AIModel, AIRoute
        route = db.query(AIRoute).filter_by(purpose=purpose).first()
        if route is None or not route.enabled or not route.chain:
            return route, []
        res_cfg = ai_settings.get(db, "resilience")
        steps = list(route.chain)[: int(res_cfg["max_chain"])]
        if not route.allow_fallback:
            steps = steps[:1]
        out = []
        for step in steps:
            if not isinstance(step, dict):
                continue
            model = db.get(AIModel, step.get("model"))
            if model is None:
                continue
            conn = db.get(AIConnection, model.connection_id)
            out.append((model, conn, get_spec(conn.provider) if conn else None, step))
        return route, out

    # ------------------------------------------------------------------
    def chat(self, db: Session, purpose: str, req: ChatRequest, actor: Actor, *,
             request_id: Optional[str] = None, cancel: Optional[threading.Event] = None,
             only_model_id: Optional[int] = None) -> GatewayResult:
        if purpose not in ai_settings.PURPOSES and purpose != "playground":
            raise AIUnavailable("no_route", "Неизвестное назначение")
        if request_id is None:
            from app.services.observability import request_id_var
            request_id = request_id_var.get()
        s = sessionmaker(bind=db.get_bind(), autoflush=False)()
        try:
            return self._chat(s, purpose, req, actor, request_id, cancel, only_model_id)
        finally:
            s.close()

    def _chat(self, s: Session, purpose, req: ChatRequest, actor: Actor, request_id, cancel, only_model_id):
        from app.models import AIConnection, AIModel
        cfg = ai_settings.get(s, "limits")
        res_cfg = ai_settings.get(s, "resilience")

        input_chars = len(req.system or "") + sum(len(m.content) for m in req.messages)
        if input_chars > int(cfg["max_input_chars"]):
            raise AIUnavailable("too_large", "Запрос длиннее допустимого")
        req.max_tokens = max(16, min(int(req.max_tokens), int(cfg["max_output_tokens"])))

        if only_model_id is not None:  # «Тестирование» и Playground: конкретная модель без маршрута
            model = s.get(AIModel, only_model_id)
            if model is None:
                raise AIUnavailable("no_route", "Модель не найдена")
            conn = s.get(AIConnection, model.connection_id)
            route = None
            chain = [(model, conn, get_spec(conn.provider) if conn else None, {})]
        else:
            route, chain = self.resolve_chain(s, purpose)
            if not chain:
                raise AIUnavailable("disabled" if route is None or not route.enabled else "no_route",
                                    "Для этого назначения AI не настроен")

        limits = self._limits(cfg, purpose, actor)
        money_limited = any(l.max_cost is not None for l in limits)
        deadline = time.monotonic() + float(res_cfg["total_deadline_s"])
        hops: List[HopRecord] = []
        base_log = dict(request_id=request_id, purpose=purpose, actor_kind=actor.kind, actor_ref=actor.ref())

        for hop_index, (model, conn, spec, step) in enumerate(chain):
            if cancel is not None and cancel.is_set():
                raise AIUnavailable("cancelled", "Запрос отменён", hops)
            provider = conn.provider if conn else None

            def skip(kind: str, message: str):
                hops.append(HopRecord(provider, model.model_id, "skipped", kind, message))
                self._log(s, **base_log, connection_id=conn.id if conn else None, model_db_id=model.id,
                          provider=provider, model=model.model_id, hop=hop_index, status="skipped",
                          error_kind=kind, error_message=message, is_test=bool(spec and spec.test_only))

            if conn is None or spec is None:
                skip("config", "Подключение или провайдер недоступны")
                continue
            if model.status != "active" or conn.status != "active":
                skip("disabled", "Модель или подключение выключены")
                continue
            if route is not None and not route.allow_external and spec.external:
                skip("policy", "Политика маршрута запрещает внешних провайдеров")
                continue
            bkey = f"model:{model.id}"
            if breaker.is_open(bkey):
                skip("breaker", "Модель временно исключена после серии ошибок")
                continue
            max_tokens = int(step.get("max_tokens") or req.max_tokens)
            max_tokens = max(16, min(max_tokens, req.max_tokens, model.max_output_tokens or max_tokens))
            est = estimate_cost(model, input_chars, max_tokens)
            route_cap = route.max_cost_per_request if route is not None else None
            if est is None and (money_limited or route_cap is not None):
                skip("price_unknown", "Цена модели неизвестна, а для маршрута задан лимит стоимости")
                continue
            if route_cap is not None and est is not None and est > Decimal(route_cap):
                skip("cost", "Оценка стоимости выше лимита маршрута")
                continue
            if time.monotonic() >= deadline:
                skip("timeout", "Исчерпано общее время на запрос")
                break

            try:
                reservation = budget.reserve(s, limits, est or Decimal(0))
            except budget.BudgetExceeded as e:
                self._log(s, **base_log, connection_id=conn.id, model_db_id=model.id, provider=provider,
                          model=model.model_id, hop=hop_index, status="denied", error_kind="budget",
                          error_message=str(e), is_test=spec.test_only)
                hops.append(HopRecord(provider, model.model_id, "denied", "budget", str(e)))
                raise AIUnavailable("budget", "Лимит запросов к AI исчерпан", hops)

            sem = _semaphore(int(cfg["max_concurrency"]))
            if not sem.acquire(timeout=5):
                budget.release(s, reservation)
                raise AIUnavailable("busy", "Слишком много одновременных запросов к AI", hops)
            try:
                outcome = self._run_hop(s, model, conn, spec, step, req, max_tokens, res_cfg, deadline,
                                        cancel, hop_index, base_log, hops, reservation)
            finally:
                sem.release()
            if outcome is not None:
                outcome.fallback_used = hop_index > 0 or any(h.status != "ok" for h in hops[:-1])
                outcome.hops = hops
                return outcome
        raise AIUnavailable("all_failed", "Все модели маршрута недоступны", hops)

    def _run_hop(self, s, model, conn, spec, step, req: ChatRequest, max_tokens, res_cfg, deadline, cancel,
                 hop_index, base_log, hops, reservation) -> Optional[GatewayResult]:
        provider = conn.provider
        bkey = f"model:{model.id}"
        try:
            secrets = connection_secrets(conn)
            timeout = min(float(step.get("timeout_s") or req.timeout_s), max(1.0, deadline - time.monotonic()))
            adapter = build_adapter(spec, conn.params or {}, secrets, connection_uid=conn.uid, timeout=timeout,
                                    transport=self.transport, resolver=self.resolver)
        except Exception as exc:
            e = exc if isinstance(exc, ProviderError) else ProviderError("config", f"Сбой подготовки: {type(exc).__name__}")
            budget.release(s, reservation)
            hops.append(HopRecord(provider, model.model_id, "error", e.kind, e.message))
            self._log(s, **base_log, connection_id=conn.id, model_db_id=model.id, provider=provider,
                      model=model.model_id, hop=hop_index, status="error", error_kind=e.kind,
                      error_message=e.message, is_test=spec.test_only)
            return None

        hop_req = ChatRequest(messages=req.messages, system=req.system, max_tokens=max_tokens,
                              temperature=req.temperature if req.temperature is not None else (model.default_params or {}).get("temperature"),
                              json_schema=req.json_schema, json_mode=req.json_mode, timeout_s=timeout,
                              thinking=req.thinking)
        max_attempts = 1 + int(res_cfg["max_retries"])
        sent = False
        last_err: Optional[ProviderError] = None
        try:
            for attempt in range(1, max_attempts + 1):
                if cancel is not None and cancel.is_set():
                    raise ProviderError("cancelled", "Запрос отменён")
                t0 = time.monotonic()
                try:
                    sent = True
                    try:
                        result = adapter.chat(hop_req, model.model_id)
                        text = self._check_output(result.text, hop_req)
                    except ProviderError:
                        raise
                    except Exception as unexpected:  # неожиданная форма ответа и т.п. — не 500
                        raise ProviderError("bad_response", f"Сбой разбора ответа: {type(unexpected).__name__}")
                except ProviderError as e:
                    latency = int((time.monotonic() - t0) * 1000)
                    last_err = e
                    hops.append(HopRecord(provider, model.model_id, "error", e.kind, e.message))
                    self._log(s, **base_log, connection_id=conn.id, model_db_id=model.id, provider=provider,
                              model=model.model_id, hop=hop_index, attempt=attempt, status="error",
                              error_kind=e.kind, error_message=e.message, latency_ms=latency, is_test=spec.test_only)
                    if e.kind == "cancelled":
                        raise
                    if e.retryable:
                        breaker.record_failure(bkey, int(res_cfg["breaker_failures"]), int(res_cfg["breaker_cooldown_s"]))
                    if e.kind in NO_RETRY or attempt >= max_attempts:
                        break
                    delay = min(float(res_cfg["backoff_max_s"]), float(res_cfg["backoff_base_s"]) * 2 ** (attempt - 1))
                    if e.retry_after is not None:
                        delay = max(delay, min(e.retry_after, float(res_cfg["backoff_max_s"])))
                    delay *= random.uniform(0.5, 1.0)  # jitter
                    if time.monotonic() + delay >= deadline or breaker.is_open(bkey):
                        break
                    # Пауза перед повтором прерывается отменой (проверка каждые 0,25 с);
                    # сама отмена срабатывает в начале следующей попытки.
                    remaining = delay
                    while remaining > 0 and not (cancel is not None and cancel.is_set()):
                        step = min(0.25, remaining)
                        self.sleep(step)
                        remaining -= step
                    continue
                latency = int((time.monotonic() - t0) * 1000)
                cost = actual_cost(model, result)
                budget.settle(s, reservation, cost)
                breaker.record_success(bkey)
                self._log(s, **base_log, connection_id=conn.id, model_db_id=model.id, provider=provider,
                          model=model.model_id, hop=hop_index, attempt=attempt, status="ok", latency_ms=latency,
                          input_tokens=result.usage.input_tokens, output_tokens=result.usage.output_tokens,
                          cost=cost, currency=model.currency if cost is not None else None,
                          cost_known=cost is not None, is_test=spec.test_only)
                hops.append(HopRecord(provider, model.model_id, "ok"))
                return GatewayResult(text=text, provider=provider, model=model.model_id, model_db_id=model.id,
                                     input_tokens=result.usage.input_tokens, output_tokens=result.usage.output_tokens,
                                     cost=cost, currency=model.currency if cost is not None else None,
                                     latency_ms=latency, fallback_used=False, is_test=spec.test_only)
        except ProviderError as e:
            if e.kind == "cancelled":
                budget.settle(s, reservation, None) if sent else budget.release(s, reservation)
                raise AIUnavailable("cancelled", "Запрос отменён", hops)
            raise
        finally:
            adapter.ctx.http.close()
        # Неуспех шага: запрос мог стоить денег — списываем оценку (консервативно).
        if sent:
            budget.settle(s, reservation, None)
        else:
            budget.release(s, reservation)
        return None

    @staticmethod
    def _check_output(text: str, req: ChatRequest) -> str:
        if not isinstance(text, str):
            raise ProviderError("bad_response", "Ответ модели — не текст")
        text = text.strip()
        if not text:
            raise ProviderError("bad_response", "Пустой ответ модели")
        if len(text) > MAX_OUTPUT_CHARS:
            raise ProviderError("bad_response", "Слишком длинный ответ модели")
        if req.json_schema or req.json_mode:
            try:
                json.loads(_strip_fence(text))
            except ValueError:
                raise ProviderError("bad_response", "Модель вернула некорректный JSON")
            return _strip_fence(text)
        return text


def _strip_fence(text: str) -> str:
    t = text.strip()
    if t.startswith("```"):
        t = t.split("\n", 1)[1] if "\n" in t else ""
        if t.rstrip().endswith("```"):
            t = t.rstrip()[:-3]
    return t.strip()


_default: Optional[Gateway] = None


def get_gateway() -> Gateway:
    """Зависимость FastAPI; тесты подменяют через app.dependency_overrides."""
    global _default
    if _default is None:
        _default = Gateway()
    return _default
