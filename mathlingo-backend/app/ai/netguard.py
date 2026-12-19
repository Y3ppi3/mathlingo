"""
Защита исходящих запросов к LLM от SSRF.

Принципы (docs/AI_SECURITY.md):
* У публичных провайдеров адрес API зашит в каталоге (app/ai/providers/catalog.py);
  администратор выбирает регион из списка, но не вводит URL.
* Свой адрес допустим только у «OpenAI-совместимого» и локальных серверов, только
  superadmin'у, и только если хост есть в списке, заданном в окружении сервера:
      AI_ALLOWED_CUSTOM_HOSTS=llm.example.com,api.example.org:8443   (только https)
      AI_LOCAL_ENDPOINTS=localhost:11434,ollama:11434,host.docker.internal:1234
      (локальный режим включается тем, что список не пуст; http разрешён)
* Перед соединением имя резолвится, КАЖДЫЙ адрес проверяется, соединение идёт
  на проверенный IP (DNS rebinding не проходит: второго резолва нет), а TLS
  проверяется по исходному имени через SNI — сертификат по-прежнему обязателен.
* Редиректы не выполняются никогда (ключ не уйдёт на чужой хост).
* Облачные metadata-адреса (169.254.0.0/16, fd00:ec2::254 и т.п.) запрещены
  даже для локального режима.
"""
from __future__ import annotations

import ipaddress
import os
import socket
from typing import Callable, Iterable, List, Optional, Tuple
from urllib.parse import urlsplit

import httpx

from app.ai.types import ProviderError

Resolver = Callable[[str, int], List[str]]

_CGNAT = ipaddress.ip_network("100.64.0.0/10")
_ALWAYS_BLOCKED = [
    ipaddress.ip_network("169.254.0.0/16"),   # link-local, в т.ч. 169.254.169.254 (metadata)
    ipaddress.ip_network("fe80::/10"),
    ipaddress.ip_network("fd00:ec2::/32"),    # AWS IMDS по IPv6
    ipaddress.ip_network("0.0.0.0/8"),
    ipaddress.ip_network("::/128"),
]


def _env_list(name: str) -> List[str]:
    return [x.strip().lower() for x in os.getenv(name, "").split(",") if x.strip()]


def custom_hosts() -> List[str]:
    return _env_list("AI_ALLOWED_CUSTOM_HOSTS")


def local_endpoints() -> List[str]:
    return _env_list("AI_LOCAL_ENDPOINTS")


def local_mode_enabled() -> bool:
    return bool(local_endpoints())


def _host_port(url: str) -> Tuple[str, str, int]:
    parts = urlsplit(url)
    scheme = (parts.scheme or "").lower()
    host = (parts.hostname or "").lower()
    if scheme not in ("http", "https") or not host:
        raise ProviderError("blocked", "Адрес должен начинаться с http:// или https:// и содержать хост")
    if parts.username or parts.password:
        raise ProviderError("blocked", "Учётные данные в адресе запрещены")
    port = parts.port or (443 if scheme == "https" else 80)
    return scheme, host, port


def _matches(host: str, port: int, entries: Iterable[str]) -> bool:
    for e in entries:
        h, sep, p = e.rpartition(":") if e.count(":") == 1 else (e, "", "")
        if not sep:
            h, p = e, ""
        if h == host and (not p or p == str(port)):
            return True
    return False


def check_custom_base_url(url: str, *, local: bool) -> None:
    """Проверка при сохранении подключения (без сети)."""
    scheme, host, port = _host_port(url)
    if local:
        if not local_mode_enabled():
            raise ProviderError("blocked", "Локальные LLM не разрешены на этом сервере (AI_LOCAL_ENDPOINTS пуст)")
        if not _matches(host, port, local_endpoints()):
            raise ProviderError("blocked", f"Адрес {host}:{port} не входит в AI_LOCAL_ENDPOINTS")
        return
    if scheme != "https":
        raise ProviderError("blocked", "Для внешнего сервера нужен https")
    if not _matches(host, port, custom_hosts()):
        raise ProviderError("blocked", f"Хост {host} не входит в AI_ALLOWED_CUSTOM_HOSTS")


def _blocked_ip(ip: ipaddress._BaseAddress, *, allow_private: bool) -> Optional[str]:
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    for net in _ALWAYS_BLOCKED:
        if ip in net:
            return "служебный или metadata-адрес"
    if ip.is_multicast or ip.is_unspecified or ip.is_reserved:
        return "служебный адрес"
    if not allow_private and (ip.is_private or ip.is_loopback or ip in _CGNAT):
        return "внутренний адрес"
    return None


def system_resolver(host: str, port: int) -> List[str]:
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except socket.gaierror:
        raise ProviderError("unavailable", f"Хост {host} не найден (DNS)")
    return list(dict.fromkeys(i[4][0] for i in infos))


def resolve_checked(host: str, port: int, *, allow_private: bool, resolver: Resolver = system_resolver) -> str:
    try:
        literal = ipaddress.ip_address(host)
        addrs = [str(literal)]
    except ValueError:
        addrs = resolver(host, port)
    if not addrs:
        raise ProviderError("unavailable", f"Хост {host} не резолвится")
    for a in addrs:
        reason = _blocked_ip(ipaddress.ip_address(a.split("%")[0]), allow_private=allow_private)
        if reason:
            # Все адреса, а не первый: иначе ответ DNS из «хорошего» и «плохого»
            # адресов позволил бы попасть во внутреннюю сеть.
            raise ProviderError("blocked", f"Хост {host} указывает на {reason}")
    return addrs[0]


class GuardedTransport(httpx.BaseTransport):
    """
    Транспорт, который соединяется только с проверенным IP. Хост и SNI
    остаются исходными, поэтому сертификат проверяется по имени сервера.
    allowed_hosts — хосты, к которым это подключение вообще может обращаться
    (защита от того, что адрес подменят посреди работы адаптера).
    """

    def __init__(self, allowed_hosts: Iterable[str], *, allow_private: bool = False,
                 inner: Optional[httpx.BaseTransport] = None, resolver: Resolver = system_resolver,
                 verify: object = True):
        self.allowed_hosts = {h.lower() for h in allowed_hosts}
        self.allow_private = allow_private
        self.inner = inner or httpx.HTTPTransport(verify=verify, retries=0)
        self.resolver = resolver

    def handle_request(self, request: httpx.Request) -> httpx.Response:
        host = (request.url.host or "").lower()
        if host not in self.allowed_hosts:
            raise ProviderError("blocked", f"Запрос к неразрешённому хосту {host}")
        port = request.url.port or (443 if request.url.scheme == "https" else 80)
        ip = resolve_checked(host, port, allow_private=self.allow_private, resolver=self.resolver)
        if ip != host:
            request.url = request.url.copy_with(host=ip)
            if request.url.scheme == "https":
                request.extensions = {**request.extensions, "sni_hostname": host}
        # Host-заголовок уже выставлен httpx по исходному URL при создании запроса.
        return self.inner.handle_request(request)

    def close(self) -> None:
        self.inner.close()


def make_client(allowed_hosts: Iterable[str], *, allow_private: bool = False, timeout: float = 30.0,
                transport: Optional[httpx.BaseTransport] = None, resolver: Resolver = system_resolver,
                verify: object = True) -> httpx.Client:
    guarded = GuardedTransport(allowed_hosts, allow_private=allow_private, inner=transport,
                               resolver=resolver, verify=verify)
    return httpx.Client(transport=guarded, timeout=timeout, follow_redirects=False, trust_env=False)
