"""
Настоящий сетевой путь без внешней сети: локальный OpenAI-совместимый
сервер-заглушка (HTTP и HTTPS с собственным CA). Проверяет то, чего не видит
MockTransport: соединение по закреплённому IP с SNI по имени хоста проходит
проверку сертификата, а сертификат на другое имя — отвергается.
"""
import datetime
import json
import ssl
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import httpx
import pytest
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID

from app.ai import netguard
from app.ai.providers import _tls_verify, build_adapter
from app.ai.providers.catalog import PROVIDERS
from app.ai.types import ChatMessage, ChatRequest


class Stub(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        if self.path.endswith("/models"):
            self._json({"object": "list", "data": [{"id": "stub-model"}]})
        else:
            self.send_response(404)
            self.end_headers()

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        Stub.last_host = self.headers.get("Host")
        if body.get("stream"):
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            for chunk in ({"choices": [{"delta": {"content": "Сте"}}]}, {"choices": [{"delta": {"content": "пень"}}]},
                          {"choices": [], "usage": {"prompt_tokens": 4, "completion_tokens": 2}}):
                self.wfile.write(f"data: {json.dumps(chunk)}\n\n".encode())
            self.wfile.write(b"data: [DONE]\n\n")
            return
        self._json({"model": body["model"], "choices": [{"message": {"content": "Привет из заглушки"}}],
                    "usage": {"prompt_tokens": 7, "completion_tokens": 3}})

    def _json(self, obj):
        data = json.dumps(obj).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def serve(ssl_ctx=None):
    srv = ThreadingHTTPServer(("127.0.0.1", 0), Stub)
    if ssl_ctx is not None:
        srv.socket = ssl_ctx.wrap_socket(srv.socket, server_side=True)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    return srv


def make_pki(tmp_path, leaf_name):
    now = datetime.datetime.now(datetime.timezone.utc)
    ca_key = ec.generate_private_key(ec.SECP256R1())
    ca_name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "MathLingo Test CA")])
    ca = (x509.CertificateBuilder().subject_name(ca_name).issuer_name(ca_name).public_key(ca_key.public_key())
          .serial_number(x509.random_serial_number()).not_valid_before(now - datetime.timedelta(minutes=5))
          .not_valid_after(now + datetime.timedelta(days=1))
          .add_extension(x509.BasicConstraints(ca=True, path_length=None), critical=True)
          .add_extension(x509.KeyUsage(digital_signature=True, key_cert_sign=True, crl_sign=True,
                                       content_commitment=False, key_encipherment=False, data_encipherment=False,
                                       key_agreement=False, encipher_only=False, decipher_only=False), critical=True)
          .add_extension(x509.SubjectKeyIdentifier.from_public_key(ca_key.public_key()), critical=False)
          .sign(ca_key, hashes.SHA256()))
    key = ec.generate_private_key(ec.SECP256R1())
    leaf = (x509.CertificateBuilder().subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, leaf_name)]))
            .issuer_name(ca_name).public_key(key.public_key()).serial_number(x509.random_serial_number())
            .not_valid_before(now - datetime.timedelta(minutes=5)).not_valid_after(now + datetime.timedelta(days=1))
            .add_extension(x509.SubjectAlternativeName([x509.DNSName(leaf_name)]), critical=False)
            .add_extension(x509.ExtendedKeyUsage([x509.oid.ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
            .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(ca_key.public_key()), critical=False)
            .sign(ca_key, hashes.SHA256()))
    ca_pem, cert_pem, key_pem = tmp_path / "ca.pem", tmp_path / "leaf.pem", tmp_path / "leaf.key"
    ca_pem.write_bytes(ca.public_bytes(serialization.Encoding.PEM))
    cert_pem.write_bytes(leaf.public_bytes(serialization.Encoding.PEM))
    key_pem.write_bytes(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                          serialization.NoEncryption()))
    server_ctx = ssl.create_default_context(ssl.Purpose.CLIENT_AUTH)
    server_ctx.load_cert_chain(cert_pem, key_pem)
    return ca_pem, server_ctx


def test_local_http_server_chat_stream_and_models(monkeypatch):
    srv = serve()
    port = srv.server_address[1]
    try:
        monkeypatch.setenv("AI_LOCAL_ENDPOINTS", f"127.0.0.1:{port}")
        a = build_adapter(PROVIDERS["ollama"], {"base_url": f"http://127.0.0.1:{port}/v1"}, {}, connection_uid="c")
        res = a.chat(ChatRequest(messages=[ChatMessage("user", "hi")]), "stub-model")
        assert res.text == "Привет из заглушки" and res.usage.input_tokens == 7
        out = list(a.stream(ChatRequest(messages=[ChatMessage("user", "hi")]), "stub-model"))
        assert out[-1].text == "Степень" and out[-1].usage.output_tokens == 2
        assert a.list_models()[0]["id"] == "stub-model"
        a.ctx.http.close()
        # Без allowlist тот же адрес недоступен.
        monkeypatch.setenv("AI_LOCAL_ENDPOINTS", "localhost:1")
        with pytest.raises(Exception):
            build_adapter(PROVIDERS["ollama"], {"base_url": f"http://127.0.0.1:{port}/v1"}, {}, connection_uid="c")
    finally:
        srv.shutdown()


def test_https_pinned_ip_verifies_certificate_by_hostname(tmp_path):
    ca_pem, server_ctx = make_pki(tmp_path, "llm.test")
    srv = serve(server_ctx)
    port = srv.server_address[1]
    try:
        client_ctx = ssl.create_default_context(cafile=str(ca_pem))
        client = netguard.make_client({"llm.test"}, allow_private=True, resolver=lambda h, p: ["127.0.0.1"],
                                      verify=client_ctx)
        r = client.post(f"https://llm.test:{port}/v1/chat/completions", json={"model": "m", "messages": []})
        assert r.status_code == 200 and r.json()["choices"][0]["message"]["content"] == "Привет из заглушки"
        assert Stub.last_host == f"llm.test:{port}"  # Host — исходное имя, соединение — на IP
        # Сертификату без доверенного CA соединение не верит (проверка TLS включена).
        untrusted = netguard.make_client({"llm.test"}, allow_private=True, resolver=lambda h, p: ["127.0.0.1"])
        with pytest.raises(httpx.ConnectError):
            untrusted.get(f"https://llm.test:{port}/v1/models")
    finally:
        srv.shutdown()


def test_https_wrong_hostname_rejected(tmp_path):
    ca_pem, server_ctx = make_pki(tmp_path, "other.test")  # сертификат выписан на другое имя
    srv = serve(server_ctx)
    port = srv.server_address[1]
    try:
        client = netguard.make_client({"llm.test"}, allow_private=True, resolver=lambda h, p: ["127.0.0.1"],
                                      verify=ssl.create_default_context(cafile=str(ca_pem)))
        with pytest.raises(httpx.ConnectError, match="Hostname mismatch"):
            client.get(f"https://llm.test:{port}/v1/models")
    finally:
        srv.shutdown()


def test_gigachat_extra_ca_bundle(tmp_path, monkeypatch):
    ca_pem, _ = make_pki(tmp_path, "x.test")
    monkeypatch.setenv("AI_GIGACHAT_CA_BUNDLE", str(ca_pem))
    ctx = _tls_verify(PROVIDERS["gigachat"])
    assert isinstance(ctx, ssl.SSLContext) and ctx.verify_mode == ssl.CERT_REQUIRED and ctx.check_hostname
    assert _tls_verify(PROVIDERS["openai"]) is True
    monkeypatch.setenv("AI_GIGACHAT_CA_BUNDLE", str(tmp_path / "missing.pem"))
    with pytest.raises(Exception):
        _tls_verify(PROVIDERS["gigachat"])
