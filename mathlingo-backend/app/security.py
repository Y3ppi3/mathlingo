"""
HTTP-level protections: CSRF, Origin checks and security headers.

CSRF model (synchronizer token, stored in Redis):

* A token is issued on GET /api/me (student session, cookie ``token``) and on
  GET /admin/me (staff session, cookie ``admin_token``) in the X-CSRF-Token
  response header, keyed by the session cookie it belongs to.
* Every POST/PUT/PATCH/DELETE that carries a session cookie must echo a valid
  token in the X-CSRF-Token request header. The token must belong to one of the
  session cookies present on the request.
* Requests authenticated with an ``Authorization`` header skip the check: a
  browser never attaches that header on its own, and when the header is
  present the auth layer ignores cookies entirely (app/auth.py, _credential).
* Before the audit, every path under /admin skipped the check because the
  admin panel used a Bearer token from localStorage, while the admin
  dependency silently accepted the student cookie too (SEC-003). Admin sessions
  now live in a cookie and are protected like everything else.

SameSite=strict on the cookies remains an additional layer, not the only one.
"""
import hmac
import logging
import os
import re
import secrets
from typing import Iterable, Optional
from urllib.parse import urlsplit

from fastapi import Request
from fastapi.responses import JSONResponse

from app.auth import ADMIN_COOKIE, USER_COOKIE
from app.services import cache

logger = logging.getLogger("mathlingo.security")

CSRF_TOKEN_EXPIRY = 3600
CSRF_HEADER = "X-CSRF-Token"
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}

# Endpoints reachable without a session, or where a stale cookie must not block
# the flow. Login CSRF is limited by SameSite=strict and the Origin check below.
CSRF_EXEMPT_PATHS = {
    "/api/login/", "/api/register/", "/api/logout/",
    "/admin/login", "/admin/login/mfa", "/admin/logout",
    "/api/password-reset/request", "/api/password-reset/confirm",
}

# Which GET issues a token for which session cookie.
CSRF_ISSUERS = {"/api/me": USER_COOKIE, "/admin/me": ADMIN_COOKIE}


def csrf_key(session_token: str) -> str:
    return f"csrf:{session_token}"


def _session_cookies(request: Request) -> list:
    return [v for v in (request.cookies.get(USER_COOKIE), request.cookies.get(ADMIN_COOKIE)) if v]


def _origin_allowed(request: Request, allowed_origins: Iterable[str], origin_regex: Optional[str] = None) -> bool:
    origin = request.headers.get("origin")
    if origin is None:
        # Non-browser clients and some same-origin requests send no Origin;
        # the CSRF token is the actual protection in that case.
        return True
    if origin == "null":
        return False
    if origin.rstrip("/") in allowed_origins:
        return True
    if origin_regex and re.fullmatch(origin_regex, origin.rstrip("/")):
        # APP_ENV=local only: the same LAN pattern CORS accepts (phone on the
        # local network, see README).
        return True
    # The browser itself states that the request is same-origin; it cannot be
    # set by page scripts. Covers proxies that rewrite the Host header.
    if request.headers.get("sec-fetch-site") == "same-origin":
        return True
    host = request.headers.get("host", "")
    return urlsplit(origin).netloc.lower() == host.lower()


def make_csrf_middleware(allowed_origins: Iterable[str], origin_regex: Optional[str] = None):
    allowed = {o.rstrip("/") for o in allowed_origins}

    async def csrf_protection(request: Request, call_next):
        method = request.method
        path = request.url.path

        if method in SAFE_METHODS:
            response = await call_next(request)
            cookie_name = CSRF_ISSUERS.get(path)
            if cookie_name and method == "GET" and response.status_code == 200:
                session = request.cookies.get(cookie_name)
                if session and "authorization" not in request.headers:
                    token = secrets.token_urlsafe(32)
                    await cache.run_off_loop(
                        cache.get_client().setex, csrf_key(session), CSRF_TOKEN_EXPIRY, token)
                    response.headers[CSRF_HEADER] = token
            return response

        sessions = _session_cookies(request)
        header_auth = "authorization" in request.headers

        if sessions and not header_auth and not _origin_allowed(request, allowed, origin_regex):
            logger.warning("csrf_origin_rejected path=%s origin=%r", path, request.headers.get("origin"))
            return JSONResponse({"detail": "Недопустимый источник запроса"}, status_code=403)

        if path in CSRF_EXEMPT_PATHS or not sessions or header_auth:
            return await call_next(request)

        supplied = request.headers.get(CSRF_HEADER)
        if not supplied:
            return JSONResponse({"detail": "CSRF-токен отсутствует"}, status_code=403)

        client = cache.get_client()
        for session in sessions:
            stored: Optional[str] = await cache.run_off_loop(client.get, csrf_key(session))
            if stored and hmac.compare_digest(stored, supplied):
                return await call_next(request)

        logger.warning("csrf_token_rejected path=%s", path)
        return JSONResponse({"detail": "Недействительный CSRF-токен"}, status_code=403)

    return csrf_protection


# ---------------------------------------------------------------------------
# Security headers
# ---------------------------------------------------------------------------

def _csp() -> str:
    extra_connect = os.getenv("CSP_CONNECT_SRC", "").split()
    directives = [
        "default-src 'self'",
        "script-src 'self'",
        # Stylesheets: own bundle plus Google Fonts (index.html).
        "style-src 'self' https://fonts.googleapis.com",
        # KaTeX output is injected as sanitized HTML and positions glyphs with
        # style="" attributes; without this formulas render broken. Only
        # attributes are allowed inline, never <style> elements or scripts.
        "style-src-attr 'unsafe-inline'",
        "font-src 'self' https://fonts.gstatic.com data:",
        "img-src 'self' data: blob:",
        "connect-src " + " ".join(["'self'", *extra_connect]),
        "frame-ancestors 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "object-src 'none'",
    ]
    return "; ".join(directives)


def _flag(name: str) -> bool:
    return os.getenv(name, "").strip().lower() in {"1", "true", "yes", "on"}


API_PATH_PREFIXES = ("/api", "/admin", "/gamification")
DOCS_PATHS = ("/docs", "/redoc", "/openapi.json")


def make_security_headers_middleware():
    csp = _csp()
    hsts = _flag("HSTS_ENABLED")

    async def security_headers(request: Request, call_next):
        response = await call_next(request)
        headers = response.headers
        path = request.url.path

        headers.setdefault("X-Content-Type-Options", "nosniff")
        headers.setdefault("X-Frame-Options", "DENY")
        headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()")
        headers.setdefault("Cross-Origin-Opener-Policy", "same-origin")
        headers.setdefault("Cross-Origin-Resource-Policy", "same-origin")
        if not path.startswith(DOCS_PATHS):
            # Swagger UI (local development only) loads its assets from a CDN.
            headers.setdefault("Content-Security-Policy", csp)
        if hsts:
            # Without includeSubDomains/preload: those affect the whole domain
            # and are hard to undo; enable them deliberately at the edge.
            headers.setdefault("Strict-Transport-Security", "max-age=31536000")
        if path.startswith(API_PATH_PREFIXES):
            # Personal data must not land in shared or browser caches.
            headers.setdefault("Cache-Control", "no-store")
        return response

    return security_headers
