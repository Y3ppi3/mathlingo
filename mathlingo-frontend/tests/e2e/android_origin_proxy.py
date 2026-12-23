"""
Локальная модель origin'ов Android-клиента для android-origin.cjs.

В APK фронтенд отдаётся из самого приложения с https://app.mathlingo.space
(Tauri, androidTauriProtocolHostname), а API живёт на https://mathlingo.space.
Этот прокси воспроизводит ту же пару origin'ов на одной машине:

  * Host app.mathlingo.space (или другой из ANDROID_APP_HOSTS) — отдаёт сборку
    dist-android (как ассеты APK), неизвестные пути — index.html (SPA);
  * Host mathlingo.space — проксирует на локальный стенд (local_stand.py,
    APP_ENV=production: кука Secure, SameSite=strict).

TLS — самоподписанный сертификат, который создаётся во временном каталоге;
браузер запускается с --host-resolver-rules и --ignore-certificate-errors.
Только для локальной проверки: слушает 127.0.0.1.

Переменные: PROXY_PORT (8443), STAND_PORT (8765), ANDROID_DIST (каталог сборки),
ANDROID_APP_HOSTS (через запятую; по умолчанию app.mathlingo.space и
app.example.test — второй для отрицательной проверки «другой сайт»).
"""
import http.client
import json
import mimetypes
import os
import ssl
import subprocess
import sys
import tempfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DIST = Path(os.environ.get("ANDROID_DIST") or ROOT / "dist-android")
PORT = int(os.environ.get("PROXY_PORT", "8443"))
STAND = int(os.environ.get("STAND_PORT", "8765"))
APP_HOSTS = {h.strip() for h in os.environ.get("ANDROID_APP_HOSTS", "app.mathlingo.space,app.example.test").split(",") if h.strip()}
API_HOST = "mathlingo.space"
# CSP приложения — та, что Tauri отдаёт в APK (src-tauri/tauri.conf.json).
_CSP = json.loads((ROOT / "src-tauri" / "tauri.conf.json").read_text())["app"]["security"]["csp"]
APP_CSP = "; ".join(f"{k} {v}" for k, v in _CSP.items())
HOP_BY_HOP = {"connection", "keep-alive", "transfer-encoding", "upgrade", "proxy-connection", "te", "trailer"}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):  # тихо: вывод зашумляет журнал теста
        pass

    def _host(self) -> str:
        return (self.headers.get("Host") or "").split(":")[0].lower()

    def _static(self):
        path = self.path.split("?", 1)[0]
        target = (DIST / path.lstrip("/")).resolve()
        if not str(target).startswith(str(DIST.resolve())) or not target.is_file():
            target = DIST / "index.html"
        body = target.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", mimetypes.guess_type(target.name)[0] or "application/octet-stream")
        if target.suffix == ".html":
            self.send_header("Content-Security-Policy", APP_CSP)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _proxy(self):
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length) if length else None
        headers = {k: v for k, v in self.headers.items() if k.lower() not in HOP_BY_HOP}
        conn = http.client.HTTPConnection("127.0.0.1", STAND, timeout=30)
        conn.request(self.command, self.path, body=body, headers=headers)
        resp = conn.getresponse()
        data = resp.read()
        self.send_response(resp.status)
        for k, v in resp.getheaders():
            if k.lower() in HOP_BY_HOP or k.lower() == "content-length":
                continue
            self.send_header(k, v)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)
        conn.close()

    def _route(self):
        host = self._host()
        if host in APP_HOSTS:
            if self.command in ("GET", "HEAD"):
                return self._static()
            self.send_error(405)
            return None
        if host == API_HOST:
            return self._proxy()
        self.send_error(421)
        return None

    do_GET = do_HEAD = do_POST = do_PUT = do_PATCH = do_DELETE = do_OPTIONS = _route


def main():
    tmp = Path(tempfile.mkdtemp(prefix="android-origin-"))
    cert, key = tmp / "cert.pem", tmp / "key.pem"
    names = ",".join(f"DNS:{h}" for h in sorted(APP_HOSTS | {API_HOST}))
    subprocess.run(
        ["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=mathlingo-local",
         "-addext", f"subjectAltName={names}", "-keyout", str(key), "-out", str(cert)],
        check=True, capture_output=True,
    )
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(cert, key)
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    server.socket = ctx.wrap_socket(server.socket, server_side=True)
    print(f"android-origin proxy https://127.0.0.1:{PORT} app={sorted(APP_HOSTS)} api={API_HOST}->:{STAND}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        sys.exit(0)


if __name__ == "__main__":
    main()
