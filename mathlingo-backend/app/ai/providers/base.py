"""
Базовый класс адаптера и общие HTTP-помощники: единая классификация ошибок,
очистка секретов, разбор SSE, отмена потока.
"""
from __future__ import annotations

import json
import threading
from dataclasses import dataclass, field
from typing import Any, Dict, Iterator, List, Optional, Union

import httpx

from app.ai.providers.catalog import ProviderSpec
from app.ai.redact import redact
from app.ai.types import ChatRequest, ChatResult, ProviderError, classify_status, transport_kind

MAX_RESPONSE_BYTES = 2_000_000


@dataclass
class ConnContext:
    spec: ProviderSpec
    base_url: str
    http: httpx.Client
    secrets: Dict[str, str] = field(default_factory=dict)
    params: Dict[str, str] = field(default_factory=dict)
    connection_uid: str = ""


StreamItem = Union[str, ChatResult]


class ProviderAdapter:
    def __init__(self, ctx: ConnContext):
        self.ctx = ctx

    # --- интерфейс -------------------------------------------------------
    def chat(self, req: ChatRequest, model: str) -> ChatResult:
        raise NotImplementedError

    def stream(self, req: ChatRequest, model: str, cancel: Optional[threading.Event] = None) -> Iterator[StreamItem]:
        """Отдаёт куски текста, последним — ChatResult (итог с usage)."""
        result = self.chat(req, model)
        yield result.text
        yield result

    def list_models(self) -> List[Dict[str, Any]]:
        raise ProviderError("bad_request", "Провайдер не предоставляет список моделей")

    def test_connection(self) -> Dict[str, Any]:
        """Проверка без генерации (бесплатная), если API это позволяет."""
        models = self.list_models()
        return {"ok": True, "models": len(models)}

    # --- помощники -------------------------------------------------------
    def _secret_values(self) -> List[str]:
        return [v for v in self.ctx.secrets.values() if v]

    def _err(self, kind: str, message: str, status: Optional[int] = None, retry_after: Optional[float] = None) -> ProviderError:
        return ProviderError(kind, redact(message, self._secret_values()), status, retry_after)

    def _url(self, path: str) -> str:
        return f"{self.ctx.base_url.rstrip('/')}/{path.lstrip('/')}"

    def _raise_for(self, resp: httpx.Response) -> None:
        if 300 <= resp.status_code < 400:
            raise self._err("bad_response", f"Неожиданный редирект ({resp.status_code}); редиректы не выполняются", resp.status_code)
        if resp.status_code >= 400:
            retry_after = None
            ra = resp.headers.get("retry-after")
            if ra:
                try:
                    retry_after = float(ra)
                except ValueError:
                    retry_after = None
            try:
                body = resp.read()[:600].decode("utf-8", "replace")
            except Exception:
                body = ""
            raise self._err(classify_status(resp.status_code, body), f"HTTP {resp.status_code}: {body}", resp.status_code, retry_after)

    def _request(self, method: str, url: str, *, headers: Dict[str, str], json_body: Any = None,
                 data: Any = None, timeout: float = 30.0) -> Any:
        try:
            resp = self.ctx.http.request(method, url, headers=headers, json=json_body, data=data, timeout=timeout)
        except ProviderError:
            raise
        except httpx.TimeoutException:
            raise self._err("timeout", f"Превышено время ожидания ({timeout:.0f} с)")
        except httpx.HTTPError as e:
            raise self._err(transport_kind(e), f"Сетевая ошибка: {type(e).__name__}: {e}")
        self._raise_for(resp)
        if len(resp.content) > MAX_RESPONSE_BYTES:
            raise self._err("bad_response", "Слишком большой ответ провайдера")
        try:
            return resp.json()
        except ValueError:
            raise self._err("bad_response", "Ответ провайдера — не JSON", resp.status_code)

    def _sse(self, url: str, *, headers: Dict[str, str], json_body: Any, timeout: float,
             cancel: Optional[threading.Event]) -> Iterator[Dict[str, Any]]:
        """События SSE как dict. Комментарии (`: ...`) пропускаются, `[DONE]` завершает."""
        try:
            with self.ctx.http.stream("POST", url, headers=headers, json=json_body, timeout=timeout) as resp:
                self._raise_for(resp)
                size = 0
                for line in resp.iter_lines():
                    if cancel is not None and cancel.is_set():
                        raise ProviderError("cancelled", "Запрос отменён")
                    size += len(line)
                    if size > MAX_RESPONSE_BYTES:
                        raise self._err("bad_response", "Слишком большой поток ответа")
                    if not line or line.startswith(":") or not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if data == "[DONE]":
                        return
                    try:
                        yield json.loads(data)
                    except ValueError:
                        raise self._err("bad_response", "Некорректный фрагмент потока")
        except ProviderError:
            raise
        except httpx.TimeoutException:
            raise self._err("timeout", f"Превышено время ожидания потока ({timeout:.0f} с)")
        except httpx.HTTPError as e:
            raise self._err(transport_kind(e), f"Сетевая ошибка потока: {type(e).__name__}: {e}")


def as_int(value: Any) -> Optional[int]:
    """Число токенов из ответа: int или строка (Yandex присылает строки)."""
    if value is None or isinstance(value, bool):
        return None
    try:
        n = int(value)
    except (TypeError, ValueError):
        return None
    return n if n >= 0 else None
