"""
Вычищение секретов из строк, которые уходят в журнал, БД, ответы API и
сообщения об ошибках. Известные значения секретов регистрируются при
расшифровке (register_secret); дополнительно срезаются типовые формы ключей
и токенов — на случай, если значение не зарегистрировано.
"""
import re
import threading
from typing import Iterable

_lock = threading.Lock()
_known: set[str] = set()

# (шаблон, замена). Замена сохраняет имя поля, чтобы сообщение оставалось понятным.
_PATTERNS = [
    (re.compile(r"(?i)\b(authorization|x-api-key|api-key|x-goog-api-key)(\s*[:=]\s*)(bearer\s+|basic\s+|api-key\s+)?[^\s,;\"']+"), r"\1\2***"),
    (re.compile(r"(?i)\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}"), r"\1 ***"),
    (re.compile(r"(?i)([?&](?:key|api_key|apikey|token|access_token)=)[^&\s\"']+"), r"\1***"),
    (re.compile(r"\bsk-[A-Za-z0-9_-]{8,}"), "***"),
    (re.compile(r"\bAIza[0-9A-Za-z_-]{20,}"), "***"),
]

MAX_LEN = 2000


def register_secret(value: str) -> None:
    if value and len(value) >= 6:
        with _lock:
            _known.add(value)


def redact(text: object, extra: Iterable[str] = ()) -> str:
    s = "" if text is None else str(text)
    with _lock:
        known = set(_known)
    known |= {e for e in extra if e and len(e) >= 6}
    for v in sorted(known, key=len, reverse=True):
        s = s.replace(v, "***")
    for pattern, repl in _PATTERNS:
        s = pattern.sub(repl, s)
    return s[:MAX_LEN]
