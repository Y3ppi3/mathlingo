"""
AI Gateway: шифрование секретов, очистка логов, SSRF-защита, адаптеры
провайдеров (по форматам из официальной документации, через MockTransport —
реальных запросов нет), маршрутизация, fallback, бюджеты, breaker.
"""
import base64
import json
import threading
import uuid
from decimal import Decimal

import httpx
import pytest

from app.ai import breaker, budget, netguard
from app.ai import secrets as secretbox
from app.ai.gateway import Actor, AIUnavailable, Gateway
from app.ai.providers import build_adapter
from app.ai.providers.catalog import PROVIDERS
from app.ai.providers.gigachat import clear_token_cache
from app.ai.redact import redact, register_secret
from app.ai.types import ChatMessage, ChatRequest, ProviderError

KEY1 = base64.b64encode(b"1" * 32).decode()
KEY2 = base64.b64encode(b"2" * 32).decode()
PUBLIC_IP = "93.184.216.34"
FAKE_KEY = "sk-test-0123456789abcdefSECRET"  # gitleaks:allow (заведомо фиктивный ключ)


def public_resolver(host, port):
    return [PUBLIC_IP]


@pytest.fixture
def keys(monkeypatch):
    monkeypatch.setenv("AI_SECRETS_KEYS", f"v1:{KEY1}")
    monkeypatch.delenv("AI_SECRETS_ACTIVE_KEY", raising=False)


def req(text="Привет", **kw):
    return ChatRequest(messages=[ChatMessage("user", text)], **kw)


# --------------------------------------------------------------------- secrets
def test_secret_roundtrip_and_aad_binding(keys):
    token = secretbox.encrypt(FAKE_KEY, "conn-1", "api_key")
    assert FAKE_KEY not in token and token.startswith("v1:")
    assert secretbox.decrypt(token, "conn-1", "api_key") == FAKE_KEY
    # Шифртекст нельзя перенести в другое подключение или поле.
    with pytest.raises(secretbox.SecretsUnavailable):
        secretbox.decrypt(token, "conn-2", "api_key")
    with pytest.raises(secretbox.SecretsUnavailable):
        secretbox.decrypt(token, "conn-1", "authorization_key")


def test_secret_refuses_without_key(monkeypatch):
    monkeypatch.delenv("AI_SECRETS_KEYS", raising=False)
    with pytest.raises(secretbox.SecretsUnavailable):
        secretbox.encrypt("x" * 20, "c", "api_key")
    assert secretbox.status()["configured"] is False


def test_secret_rotation(monkeypatch):
    monkeypatch.setenv("AI_SECRETS_KEYS", f"v1:{KEY1}")
    old = secretbox.encrypt(FAKE_KEY, "c", "api_key")
    monkeypatch.setenv("AI_SECRETS_KEYS", f"v2:{KEY2},v1:{KEY1}")
    assert secretbox.needs_rotation(old)
    assert secretbox.decrypt(old, "c", "api_key") == FAKE_KEY
    assert secretbox.encrypt(FAKE_KEY, "c", "api_key").startswith("v2:")
    # Ключ v1 убран — старые записи честно не читаются.
    monkeypatch.setenv("AI_SECRETS_KEYS", f"v2:{KEY2}")
    with pytest.raises(secretbox.SecretsUnavailable):
        secretbox.decrypt(old, "c", "api_key")


def test_secret_bad_key_config(monkeypatch):
    monkeypatch.setenv("AI_SECRETS_KEYS", "v1:short")
    assert secretbox.status()["configured"] is False
    with pytest.raises(secretbox.SecretsUnavailable):
        secretbox.encrypt("x" * 20, "c", "api_key")


def test_redact_patterns():
    register_secret("my-very-own-secret-value")
    s = redact("Authorization: Bearer abcdefghijklmnop x-api-key: zzzzzzzz12345 "  # gitleaks:allow
               "url?key=AIzaSyA1234567890123456789012345 sk-proj-ABCDEFGH12345 my-very-own-secret-value")  # gitleaks:allow
    for leaked in ("abcdefghijklmnop", "zzzzzzzz12345", "AIzaSy", "sk-proj-ABCDEFGH12345", "my-very-own-secret-value"):
        assert leaked not in s
    assert "?key=***" in s


# -------------------------------------------------------------------- netguard
@pytest.mark.parametrize("ip", ["127.0.0.1", "10.0.0.5", "192.168.1.1", "172.16.0.1", "169.254.169.254",
                                "100.64.0.1", "::1", "fd00::1", "fe80::1", "0.0.0.0", "::ffff:127.0.0.1",
                                "224.0.0.1"])
def test_blocked_addresses(ip):
    with pytest.raises(ProviderError) as e:
        netguard.resolve_checked("evil.example", 443, allow_private=False, resolver=lambda h, p: [ip])
    assert e.value.kind == "blocked"


def test_metadata_blocked_even_in_local_mode():
    with pytest.raises(ProviderError):
        netguard.resolve_checked("x", 80, allow_private=True, resolver=lambda h, p: ["169.254.169.254"])
    assert netguard.resolve_checked("x", 80, allow_private=True, resolver=lambda h, p: ["127.0.0.1"]) == "127.0.0.1"


def test_mixed_dns_answer_blocked():
    """DNS вернул публичный и внутренний адрес — запрещено целиком."""
    with pytest.raises(ProviderError):
        netguard.resolve_checked("rebind.example", 443, allow_private=False,
                                 resolver=lambda h, p: [PUBLIC_IP, "10.0.0.1"])


def test_custom_url_allowlists(monkeypatch):
    monkeypatch.delenv("AI_ALLOWED_CUSTOM_HOSTS", raising=False)
    monkeypatch.delenv("AI_LOCAL_ENDPOINTS", raising=False)
    with pytest.raises(ProviderError):
        netguard.check_custom_base_url("https://llm.example.com/v1", local=False)
    with pytest.raises(ProviderError):
        netguard.check_custom_base_url("http://localhost:11434/v1", local=True)
    monkeypatch.setenv("AI_ALLOWED_CUSTOM_HOSTS", "llm.example.com")
    monkeypatch.setenv("AI_LOCAL_ENDPOINTS", "localhost:11434")
    netguard.check_custom_base_url("https://llm.example.com/v1", local=False)
    netguard.check_custom_base_url("http://localhost:11434/v1", local=True)
    with pytest.raises(ProviderError):
        netguard.check_custom_base_url("http://llm.example.com/v1", local=False)  # только https
    with pytest.raises(ProviderError):
        netguard.check_custom_base_url("http://localhost:6379/", local=True)  # другой порт
    with pytest.raises(ProviderError):
        netguard.check_custom_base_url("https://user:pass@llm.example.com/v1", local=False)
    with pytest.raises(ProviderError):
        netguard.check_custom_base_url("file:///etc/passwd", local=True)


def test_guarded_transport_pins_ip_keeps_sni_and_never_redirects():
    seen = {}

    def handler(request: httpx.Request):
        seen["host"] = request.url.host
        seen["host_header"] = request.headers["host"]
        seen["sni"] = request.extensions.get("sni_hostname")
        return httpx.Response(302, headers={"location": "http://169.254.169.254/latest"})

    client = netguard.make_client({"api.openai.com"}, transport=httpx.MockTransport(handler),
                                  resolver=public_resolver)
    resp = client.get("https://api.openai.com/v1/models")
    assert resp.status_code == 302  # редирект не выполнен
    assert seen == {"host": PUBLIC_IP, "host_header": "api.openai.com", "sni": "api.openai.com"}
    with pytest.raises(ProviderError):
        client.get("https://evil.example/")  # хост вне списка подключения


# -------------------------------------------------------------------- adapters
def adapter(provider, handler, params=None, secrets=None):
    clear_token_cache()
    return build_adapter(PROVIDERS[provider], params or {}, secrets if secrets is not None else {"api_key": FAKE_KEY},
                         connection_uid="c1", transport=httpx.MockTransport(handler), resolver=public_resolver)


def oai_response(text="Ответ", usage=True):
    body = {"id": "x", "model": "m", "choices": [{"index": 0, "message": {"role": "assistant", "content": text},
                                                   "finish_reason": "stop"}]}
    if usage:
        body["usage"] = {"prompt_tokens": 11, "completion_tokens": 7, "total_tokens": 18}
    return body


def test_openai_request_shape_and_usage():
    captured = {}

    def h(r):
        captured["url"] = str(r.url)
        captured["auth"] = r.headers["authorization"]
        captured["body"] = json.loads(r.content)
        return httpx.Response(200, json=oai_response())

    res = adapter("openai", h).chat(req(system="sys", max_tokens=50, json_mode=True), "gpt-x")
    assert captured["url"] == f"https://{PUBLIC_IP}/v1/chat/completions"
    assert captured["auth"] == f"Bearer {FAKE_KEY}"
    assert captured["body"]["max_completion_tokens"] == 50 and "max_tokens" not in captured["body"]
    assert captured["body"]["messages"][0] == {"role": "system", "content": "sys"}
    assert captured["body"]["response_format"] == {"type": "json_object"}
    assert (res.text, res.usage.input_tokens, res.usage.output_tokens) == ("Ответ", 11, 7)


def test_usage_absent_stays_unknown():
    res = adapter("mistral", lambda r: httpx.Response(200, json=oai_response(usage=False))).chat(req(), "m")
    assert res.usage.input_tokens is None and not res.usage.reported


def test_deepseek_json_requires_word_json():
    body = {}

    def h(r):
        body.update(json.loads(r.content))
        return httpx.Response(200, json=oai_response("{}"))

    adapter("deepseek", h).chat(req(json_mode=True), "deepseek-chat")
    assert "JSON" in body["messages"][0]["content"] and body["max_tokens"]


def test_yandex_auth_folder_and_model_uri():
    seen = {}

    def h(r):
        seen.update(auth=r.headers["authorization"], project=r.headers["openai-project"], body=json.loads(r.content))
        return httpx.Response(200, json=oai_response())

    adapter("yandex", h, params={"folder_id": "b1gfolder"}).chat(req(), "yandexgpt-5.1")
    assert seen["auth"] == f"Api-Key {FAKE_KEY}" and seen["project"] == "b1gfolder"
    assert seen["body"]["model"] == "gpt://b1gfolder/yandexgpt-5.1"


@pytest.mark.parametrize("status,kind", [(401, "auth"), (403, "permission"), (404, "model_unavailable"), (429, "rate_limit"), (500, "server"),
                                         (503, "server"), (504, "timeout"), (402, "quota"), (400, "bad_request")])
def test_error_classification_without_secret_leak(status, kind):
    a = adapter("openai", lambda r: httpx.Response(status, json={"error": {"message": f"bad key {FAKE_KEY}"}},
                                                 headers={"retry-after": "3"}))
    with pytest.raises(ProviderError) as e:
        a.chat(req(), "m")
    assert e.value.kind == kind and e.value.status == status
    assert FAKE_KEY not in e.value.message and FAKE_KEY not in str(e.value)
    if status == 429:
        assert e.value.retry_after == 3.0



@pytest.mark.parametrize("status,body,kind", [
    # OpenAI: исчерпан баланс — 429 с code insufficient_quota, а не лимит частоты
    (429, {"error": {"message": "You exceeded your current quota", "type": "insufficient_quota", "code": "insufficient_quota"}}, "quota"),
    # Anthropic: месячный лимит расходов — 429 с details.error_code
    (429, {"type": "error", "error": {"type": "rate_limit_error", "message": "usage limits",
                                      "details": {"error_code": "enforced_spend_limit_reached"}}}, "quota"),
    (429, {"type": "error", "error": {"type": "rate_limit_error", "message": "Number of requests exceeded"}}, "rate_limit"),
    (400, {"type": "error", "error": {"type": "invalid_request_error", "message": "Your credit balance is too low"}}, "quota"),
    (402, {"error": {"message": "Insufficient Balance"}}, "quota"),
    (400, {"error": {"message": "The model `gpt-x` does not exist", "code": "model_not_found"}}, "model_unavailable"),
    (400, {"error": {"code": 400, "message": "API key not valid. Please pass a valid API key.", "status": "INVALID_ARGUMENT"}}, "auth"),
    (400, {"error": {"message": "max_tokens: must be positive"}}, "bad_request"),
])
def test_error_taxonomy_from_official_bodies(status, body, kind):
    a = adapter("openai", lambda r: httpx.Response(status, json=body))
    with pytest.raises(ProviderError) as e:
        a.chat(req(), "m")
    assert e.value.kind == kind
    assert e.value.retryable is (kind == "rate_limit")


def test_tls_failure_is_separate_class_not_retried():
    import ssl

    def bad_cert(r):
        try:
            raise ssl.SSLCertVerificationError(1, "[SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed")
        except ssl.SSLError as inner:
            raise httpx.ConnectError("handshake failed", request=r) from inner

    with pytest.raises(ProviderError) as e:
        adapter("openai", bad_cert).chat(req(), "m")
    assert e.value.kind == "tls" and not e.value.retryable


@pytest.mark.parametrize("etype,code,kind", [
    ("overloaded_error", None, "server"), ("authentication_error", None, "auth"),
    ("permission_error", None, "permission"), ("billing_error", None, "quota"),
    ("rate_limit_error", "enforced_spend_limit_reached", "quota"), ("rate_limit_error", None, "rate_limit"),
    ("something_new", None, "bad_response"),
])
def test_anthropic_mid_stream_error_events(etype, code, kind):
    from app.ai.providers.anthropic import STREAM_ERROR_KINDS
    assert STREAM_ERROR_KINDS.get("not_found_error") == "model_unavailable"
    err = {"type": etype, "message": "x"}
    if code:
        err["details"] = {"error_code": code}
    sse = ('event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":3}}}\n\n'
           f'event: error\ndata: {json.dumps({"type": "error", "error": err})}\n\n')
    a = adapter("anthropic", lambda r: httpx.Response(200, text=sse, headers={"content-type": "text/event-stream"}))
    with pytest.raises(ProviderError) as e:
        list(a.stream(req(), "claude-x"))
    assert e.value.kind == kind


@pytest.mark.parametrize("exc", [httpx.RemoteProtocolError, httpx.ReadError, httpx.ConnectError])
def test_connection_dropped_mid_request_is_unavailable(exc):
    """Провайдер оборвал соединение во время запроса → unavailable (повторяемая ошибка, fallback)."""
    def drop(r):
        raise exc("peer closed connection", request=r)

    with pytest.raises(ProviderError) as e:
        adapter("openai", drop).chat(req(), "m")
    assert e.value.kind == "unavailable" and e.value.retryable
    assert FAKE_KEY not in str(e.value)

def test_timeout_and_bad_json():
    def boom(r):
        raise httpx.ReadTimeout("slow", request=r)

    with pytest.raises(ProviderError) as e:
        adapter("openai", boom).chat(req(), "m")
    assert e.value.kind == "timeout"
    with pytest.raises(ProviderError) as e:
        adapter("openai", lambda r: httpx.Response(200, text="<html>")).chat(req(), "m")
    assert e.value.kind == "bad_response"
    with pytest.raises(ProviderError) as e:
        adapter("openai", lambda r: httpx.Response(200, json={"choices": []})).chat(req(), "m")
    assert e.value.kind == "bad_response"


def sse(*events, done=True, comments=False):
    lines = []
    if comments:
        lines.append(": OPENROUTER PROCESSING\n\n")
    lines += [f"data: {json.dumps(e)}\n\n" for e in events]
    if done:
        lines.append("data: [DONE]\n\n")
    return httpx.Response(200, headers={"content-type": "text/event-stream"}, content="".join(lines).encode())


def test_openai_compat_stream_with_usage_and_comments():
    chunks = [{"model": "m", "choices": [{"delta": {"content": "При"}}]},
              {"model": "m", "choices": [{"delta": {"content": "вет"}, "finish_reason": "stop"}]},
              {"model": "m", "choices": [], "usage": {"prompt_tokens": 3, "completion_tokens": 2}}]
    out = list(adapter("openrouter", lambda r: sse(*chunks, comments=True)).stream(req(), "m"))
    assert out[:2] == ["При", "вет"]
    assert out[-1].text == "Привет" and out[-1].usage.output_tokens == 2


def test_openrouter_mid_stream_error():
    chunks = [{"choices": [{"delta": {"content": "a"}}]}, {"error": {"code": 502, "message": "upstream"}}]
    with pytest.raises(ProviderError) as e:
        list(adapter("openrouter", lambda r: sse(*chunks)).stream(req(), "m"))
    assert e.value.kind == "server"


def test_stream_cancel():
    ev = threading.Event()
    ev.set()
    chunks = [{"choices": [{"delta": {"content": "a"}}]}]
    with pytest.raises(ProviderError) as e:
        list(adapter("openai", lambda r: sse(*chunks)).stream(req(), "m", cancel=ev))
    assert e.value.kind == "cancelled"


def test_mistral_models_bare_array():
    a = adapter("mistral", lambda r: httpx.Response(200, json=[{"id": "mistral-small-latest"}]))
    assert a.list_models()[0]["id"] == "mistral-small-latest"


def test_anthropic_shape_stream_and_refusal():
    seen = {}

    def h(r):
        seen.update(headers=dict(r.headers), body=json.loads(r.content), path=r.url.path)
        return httpx.Response(200, json={"model": "claude-x", "stop_reason": "end_turn",
                                          "content": [{"type": "text", "text": "Ок"}],
                                          "usage": {"input_tokens": 5, "output_tokens": 1}})

    res = adapter("anthropic", h).chat(req(system="S", temperature=0.2, json_schema={"type": "object"}), "claude-x")
    assert seen["path"] == "/v1/messages"
    assert seen["headers"]["x-api-key"] == FAKE_KEY and seen["headers"]["anthropic-version"] == "2026-10-21"
    assert "temperature" not in seen["body"] and seen["body"]["system"] == "S"
    assert seen["body"]["output_config"]["format"]["type"] == "json_schema"
    assert (res.text, res.usage.input_tokens, res.usage.output_tokens) == ("Ок", 5, 1)

    events = [{"type": "message_start", "message": {"model": "claude-x", "usage": {"input_tokens": 9}}},
              {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}},
              {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "Да"}},
              {"type": "message_delta", "delta": {"stop_reason": "end_turn"}, "usage": {"output_tokens": 4}},
              {"type": "message_stop"}]
    out = list(adapter("anthropic", lambda r: sse(*events, done=False)).stream(req(), "claude-x"))
    assert out[0] == "Да" and out[-1].usage.input_tokens == 9 and out[-1].usage.output_tokens == 4

    refusal = {"model": "claude-x", "stop_reason": "refusal", "content": [], "usage": {}}
    with pytest.raises(ProviderError):
        adapter("anthropic", lambda r: httpx.Response(200, json=refusal)).chat(req(), "claude-x")


def test_gemini_native_shape_key_in_header_not_url():
    seen = {}

    def h(r):
        seen.update(url=str(r.url), key=r.headers.get("x-goog-api-key"), body=json.loads(r.content))
        return httpx.Response(200, json={"candidates": [{"content": {"parts": [{"text": "Hi"}]}, "finishReason": "STOP"}],
                                          "usageMetadata": {"promptTokenCount": 4, "candidatesTokenCount": 2}})

    res = adapter("gemini", h).chat(req(system="S", max_tokens=77, json_schema={"type": "object"}), "gemini-x")
    assert seen["url"].endswith("/v1beta/models/gemini-x:generateContent") and FAKE_KEY not in seen["url"]
    assert seen["key"] == FAKE_KEY
    assert seen["body"]["generationConfig"]["maxOutputTokens"] == 77
    assert seen["body"]["generationConfig"]["responseMimeType"] == "application/json"
    assert seen["body"]["systemInstruction"]["parts"][0]["text"] == "S"
    assert (res.text, res.usage.input_tokens, res.usage.output_tokens) == ("Hi", 4, 2)


def test_gigachat_oauth_cache_refresh_and_schema_format():
    calls = {"oauth": 0, "chat": 0}
    bodies = []

    def h(r):
        if r.extensions.get("sni_hostname") == "ngw.devices.sberbank.ru":
            calls["oauth"] += 1
            assert r.headers["authorization"] == "Basic AUTHKEY123456"
            assert r.headers["rquid"] and b"scope=GIGACHAT_API_PERS" in r.content
            return httpx.Response(200, json={"access_token": f"tok{calls['oauth']}", "expires_at": 4102444800000})
        calls["chat"] += 1
        bodies.append(json.loads(r.content))
        if calls["chat"] == 1:
            return httpx.Response(401, json={"message": "expired"})
        assert r.headers["authorization"] == "Bearer tok2"
        return httpx.Response(200, json=oai_response())

    a = adapter("gigachat", h, params={"scope": "GIGACHAT_API_PERS"}, secrets={"authorization_key": "AUTHKEY123456"})
    res = a.chat(req(json_schema={"type": "object"}), "GigaChat-2")
    assert res.text == "Ответ" and calls == {"oauth": 2, "chat": 2}
    assert bodies[0]["response_format"] == {"type": "json_schema", "schema": {"type": "object"}, "strict": True}


def test_local_provider_requires_allowlist(monkeypatch):
    monkeypatch.delenv("AI_LOCAL_ENDPOINTS", raising=False)
    with pytest.raises(ProviderError):
        adapter("ollama", lambda r: httpx.Response(200), params={"base_url": "http://localhost:11434/v1"}, secrets={})
    monkeypatch.setenv("AI_LOCAL_ENDPOINTS", "localhost:11434")
    a = build_adapter(PROVIDERS["ollama"], {"base_url": "http://localhost:11434/v1"}, {}, connection_uid="c",
                      transport=httpx.MockTransport(lambda r: httpx.Response(200, json=oai_response())),
                      resolver=lambda h, p: ["127.0.0.1"])
    assert a.chat(req(), "llama").text == "Ответ"


# --------------------------------------------------------------------- gateway
def make_conn(db, provider="openai", params=None, status="active", secrets=None):
    from app.models import AIConnection
    uid = str(uuid.uuid4())
    enc = {k: secretbox.encrypt(v, uid, k) for k, v in (secrets if secrets is not None else {"api_key": FAKE_KEY}).items()}
    c = AIConnection(uid=uid, provider=provider, name=provider, params=params or {}, secrets=enc, secret_hints={},
                     status=status)
    db.add(c)
    db.commit()
    return c


def make_model(db, conn, model_id="m1", price=None, **kw):
    from app.models import AIModel
    m = AIModel(connection_id=conn.id, model_id=model_id, display_name=model_id, capabilities={},
                default_params={}, input_price_per_mtok=price, output_price_per_mtok=price,
                currency="USD" if price is not None else None, **kw)
    db.add(m)
    db.commit()
    return m


def make_route(db, purpose, models, **kw):
    from app.models import AIRoute
    r = AIRoute(purpose=purpose, enabled=True, chain=[{"model": m.id} for m in models], **kw)
    db.add(r)
    db.commit()
    return r


class Router:
    """MockTransport: ответ выбирается по model из тела запроса."""

    def __init__(self, behaviors):
        self.behaviors = behaviors
        self.calls = []

    def __call__(self, r):
        body = json.loads(r.content)
        model = body["model"]
        self.calls.append(model)
        b = self.behaviors[model]
        if isinstance(b, int):
            return httpx.Response(b, json={"error": {"message": f"fail {FAKE_KEY}"}})
        return httpx.Response(200, json=oai_response(b))


def gw(router):
    return Gateway(transport=httpx.MockTransport(router), resolver=public_resolver, sleep=lambda s: None)


@pytest.fixture
def ai_db(client, db, keys):
    breaker._local.clear()
    yield db


def test_gateway_disabled_without_route(ai_db):
    with pytest.raises(AIUnavailable) as e:
        gw(Router({})).chat(ai_db, "hint", req(), Actor("student", 1))
    assert e.value.reason == "disabled"


def test_gateway_fallback_on_primary_failure_and_log_without_secrets(ai_db):
    from app.models import AIRequestLog
    c = make_conn(ai_db)
    m1, m2 = make_model(ai_db, c, "primary"), make_model(ai_db, c, "backup")
    make_route(ai_db, "hint", [m1, m2])
    router = Router({"primary": 500, "backup": "Подсказка"})
    res = gw(router).chat(ai_db, "hint", req("Задача 2+2", system="sys"), Actor("student", 7))
    assert res.text == "Подсказка" and res.model == "backup" and res.fallback_used
    assert router.calls == ["primary", "primary", "backup"]  # один повтор на 5xx, затем fallback
    logs = ai_db.query(AIRequestLog).order_by(AIRequestLog.id).all()
    assert [l.status for l in logs] == ["error", "error", "ok"]
    dump = json.dumps([{k: str(v) for k, v in l.__dict__.items() if not k.startswith("_")} for l in logs])
    assert FAKE_KEY not in dump and "Задача 2+2" not in dump and "sys" not in [l.error_message for l in logs]
    assert logs[-1].actor_ref.startswith("u:") and "7" != logs[-1].actor_ref
    assert logs[-1].input_tokens == 11 and logs[-1].cost is None and logs[-1].cost_known is False


def test_gateway_all_down_raises_unavailable(ai_db):
    c = make_conn(ai_db)
    m1, m2 = make_model(ai_db, c, "a"), make_model(ai_db, c, "b")
    make_route(ai_db, "hint", [m1, m2])
    with pytest.raises(AIUnavailable) as e:
        gw(Router({"a": 503, "b": 401})).chat(ai_db, "hint", req(), Actor("student", 1))
    assert e.value.reason == "all_failed"
    assert {h.error_kind for h in e.value.hops} == {"server", "auth"}


def test_gateway_auth_error_not_retried(ai_db):
    c = make_conn(ai_db)
    m = make_model(ai_db, c, "a")
    make_route(ai_db, "hint", [m])
    router = Router({"a": 401})
    with pytest.raises(AIUnavailable):
        gw(router).chat(ai_db, "hint", req(), Actor("student", 1))
    assert router.calls == ["a"]


@pytest.mark.parametrize("status", [403, 404, 402])
def test_gateway_permission_model_quota_not_retried_not_breaker_but_fallback(ai_db, status):
    """Права, модель, баланс: повтор бесполезен и не открывает breaker, но запасная модель пробуется."""
    c = make_conn(ai_db)
    m1, m2 = make_model(ai_db, c, "a"), make_model(ai_db, c, "b")
    make_route(ai_db, "hint", [m1, m2])
    for _ in range(4):
        router = Router({"a": status, "b": "ok"})
        res = gw(router).chat(ai_db, "hint", req(), Actor("student", 1))
        assert router.calls == ["a", "b"] and res.fallback_used
    assert breaker.state(f"model:{m1.id}")["failures"] == 0 and not breaker.is_open(f"model:{m1.id}")


def test_gateway_backoff_sleep_interrupted_by_cancel(ai_db):
    """Отмена во время паузы между повторами: пауза обрывается, повтор не отправляется."""
    import threading
    c = make_conn(ai_db)
    m = make_model(ai_db, c, "a")
    make_route(ai_db, "hint", [m])
    cancel = threading.Event()
    slept = []

    def sleep(s):
        slept.append(s)
        cancel.set()

    router = Router({"a": 503})
    g = Gateway(transport=httpx.MockTransport(router), resolver=public_resolver, sleep=sleep)
    with pytest.raises(AIUnavailable) as e:
        g.chat(ai_db, "hint", req(), Actor("student", 1), cancel=cancel)
    assert e.value.reason == "cancelled" and router.calls == ["a"]
    assert len(slept) == 1 and slept[0] <= 0.25  # один короткий отрезок, а не вся пауза


def test_gateway_no_fallback_when_disabled_for_route(ai_db):
    c = make_conn(ai_db)
    m1, m2 = make_model(ai_db, c, "a"), make_model(ai_db, c, "b")
    make_route(ai_db, "hint", [m1, m2], allow_fallback=False)
    router = Router({"a": 500, "b": "ok"})
    with pytest.raises(AIUnavailable):
        gw(router).chat(ai_db, "hint", req(), Actor("student", 1))
    assert "b" not in router.calls


def test_gateway_policy_blocks_external_provider(ai_db):
    c = make_conn(ai_db)
    m = make_model(ai_db, c, "a")
    make_route(ai_db, "hint", [m], allow_external=False)
    router = Router({"a": "ok"})
    with pytest.raises(AIUnavailable) as e:
        gw(router).chat(ai_db, "hint", req(), Actor("student", 1))
    assert router.calls == [] and e.value.hops[0].error_kind == "policy"


def test_gateway_breaker_opens_and_skips(ai_db):
    from app.ai import settings as s
    s.put(ai_db, "resilience", {"breaker_failures": 2, "max_retries": 0}, None)
    c = make_conn(ai_db)
    m1, m2 = make_model(ai_db, c, "flaky"), make_model(ai_db, c, "stable")
    make_route(ai_db, "hint", [m1, m2])
    router = Router({"flaky": 500, "stable": "ok"})
    g = gw(router)
    for _ in range(3):
        g.chat(ai_db, "hint", req(), Actor("system"))
    assert router.calls.count("flaky") == 2  # третий раз пропущен breaker'ом
    assert breaker.state(f"model:{m1.id}")["open"]


def test_gateway_secret_key_missing_falls_back(ai_db, monkeypatch):
    c1 = make_conn(ai_db)
    m1 = make_model(ai_db, c1, "a")
    c2 = make_conn(ai_db, provider="mock", secrets={})
    m2 = make_model(ai_db, c2, "mock-small")
    make_route(ai_db, "hint", [m1, m2])
    monkeypatch.delenv("AI_SECRETS_KEYS")  # ключ шифрования пропал после сохранения
    monkeypatch.setenv("AI_ALLOW_MOCK_PROVIDER", "true")
    res = gw(Router({})).chat(ai_db, "hint", req(), Actor("system"))
    assert res.is_test and res.text.startswith("[тест]")
    assert res.hops[0].error_kind == "config"


def test_gateway_request_limit_per_user(ai_db):
    from app.ai import settings as s
    s.put(ai_db, "limits", {"per_user_daily_requests": 2}, None)
    c = make_conn(ai_db)
    make_route(ai_db, "hint", [make_model(ai_db, c, "a")])
    g = gw(Router({"a": "ok"}))
    g.chat(ai_db, "hint", req(), Actor("student", 5))
    g.chat(ai_db, "hint", req(), Actor("student", 5))
    with pytest.raises(AIUnavailable) as e:
        g.chat(ai_db, "hint", req(), Actor("student", 5))
    assert e.value.reason == "budget"
    g.chat(ai_db, "hint", req(), Actor("student", 6))  # другой ученик не затронут


def test_gateway_cost_limit_requires_known_price(ai_db):
    from app.ai import settings as s
    s.put(ai_db, "limits", {"global_daily_cost": 1.0}, None)
    c = make_conn(ai_db)
    no_price = make_model(ai_db, c, "a")
    priced = make_model(ai_db, c, "b", price=Decimal("2.0"))
    make_route(ai_db, "hint", [no_price, priced])
    router = Router({"a": "ok", "b": "ok"})
    res = gw(router).chat(ai_db, "hint", req(), Actor("system"))
    assert res.model == "b" and router.calls == ["b"]
    assert res.cost == Decimal("2.0") * 18 / Decimal(1_000_000)


def test_gateway_budget_exhausted_by_cost(ai_db):
    from app.ai import settings as s
    s.put(ai_db, "limits", {"global_daily_cost": 0.0001}, None)
    c = make_conn(ai_db)
    make_route(ai_db, "hint", [make_model(ai_db, c, "b", price=Decimal("100"))])
    with pytest.raises(AIUnavailable) as e:
        gw(Router({"b": "ok"})).chat(ai_db, "hint", req(), Actor("system"))
    assert e.value.reason == "budget"


def test_gateway_rejects_oversized_and_invalid_json(ai_db):
    c = make_conn(ai_db)
    make_route(ai_db, "content_review", [make_model(ai_db, c, "a")])
    with pytest.raises(AIUnavailable) as e:
        gw(Router({"a": "ok"})).chat(ai_db, "content_review", req("x" * 50000), Actor("system"))
    assert e.value.reason == "too_large"
    with pytest.raises(AIUnavailable) as e:
        gw(Router({"a": "не json"})).chat(ai_db, "content_review", req(json_mode=True), Actor("system"))
    assert e.value.hops[-1].error_kind == "bad_response"


def test_budget_reserve_is_atomic_under_concurrency(ai_db):
    """N потоков против лимита K: успешных резервов ровно K (на PostgreSQL — по-настоящему параллельно)."""
    from sqlalchemy.orm import sessionmaker
    bind = ai_db.get_bind()
    IS_SQLITE = bind.dialect.name == "sqlite"
    TestingSessionLocal = sessionmaker(bind=bind)
    day, _ = budget.period_keys()
    limit = 5
    ok, denied = [], []
    lock = threading.Lock()

    def worker():
        s = TestingSessionLocal()
        try:
            budget.reserve(s, [budget.Limit("race", day, limit)], Decimal(0))
            with lock:
                ok.append(1)
        except budget.BudgetExceeded:
            with lock:
                denied.append(1)
        finally:
            s.close()

    threads = [threading.Thread(target=worker) for _ in range(20)]
    if IS_SQLITE:  # SQLite в памяти с одним соединением — проверяем последовательно
        for _ in range(20):
            worker()
    else:
        for t in threads:
            t.start()
        for t in threads:
            t.join()
    assert len(ok) == limit and len(denied) == 20 - limit


def _reserved(db):
    from sqlalchemy import func
    from app.models import AIUsageCounter
    db.expire_all()
    return db.query(func.coalesce(func.sum(AIUsageCounter.reserved_requests), 0)).scalar()


def test_reservations_always_closed(ai_db, monkeypatch):
    """После любого исхода (успех, fallback, все упали, отказ бюджета, отмена) резервов не остаётся."""
    from app.ai import settings as s
    c = make_conn(ai_db)
    m1, m2 = make_model(ai_db, c, "a"), make_model(ai_db, c, "b")
    make_route(ai_db, "hint", [m1, m2])
    gw(Router({"a": 500, "b": "ok"})).chat(ai_db, "hint", req(), Actor("system"))
    assert _reserved(ai_db) == 0
    with pytest.raises(AIUnavailable):
        gw(Router({"a": 500, "b": 503})).chat(ai_db, "hint", req(), Actor("system"))
    assert _reserved(ai_db) == 0
    ev = threading.Event()
    ev.set()
    with pytest.raises(AIUnavailable):
        gw(Router({"a": "ok", "b": "ok"})).chat(ai_db, "hint", req(), Actor("system"), cancel=ev)
    assert _reserved(ai_db) == 0
    s.put(ai_db, "limits", {"per_admin_daily_requests": 0}, None)
    with pytest.raises(AIUnavailable):
        gw(Router({"a": "ok"})).chat(ai_db, "hint", req(), Actor("admin", 1))
    assert _reserved(ai_db) == 0


def test_unexpected_adapter_exception_is_contained(ai_db, monkeypatch):
    """Непредусмотренное исключение адаптера = bad_response, fallback, резерв закрыт."""
    from app.ai.providers.openai_compat import OpenAICompatAdapter
    c = make_conn(ai_db)
    c2 = make_conn(ai_db, provider="mock", secrets={})
    make_route(ai_db, "hint", [make_model(ai_db, c, "a"), make_model(ai_db, c2, "mock-small")])
    monkeypatch.setenv("AI_ALLOW_MOCK_PROVIDER", "true")
    monkeypatch.setattr(OpenAICompatAdapter, "chat", lambda self, r, m: (_ for _ in ()).throw(AttributeError("x")))
    res = gw(Router({})).chat(ai_db, "hint", req(), Actor("system"))
    assert res.is_test and res.hops[0].error_kind == "bad_response"
    assert _reserved(ai_db) == 0


def test_gemini_malformed_candidates_is_bad_response():
    a = adapter("gemini", lambda r: httpx.Response(200, json={"candidates": ["x"]}))
    with pytest.raises(Exception):
        a.chat(req(), "g")
