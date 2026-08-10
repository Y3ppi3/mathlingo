---
name: secure-coding
description: Secure-coding conventions for mathlingo (FastAPI backend + React frontend) — CSRF, cookies, CORS, XSS/output-encoding, SQL injection. Triggers on&#58; XSS, CSRF, XSRF, cookies, session, auth, sanitize, dangerouslySetInnerHTML, CORS, secure code, SQL injection, secrets.
---

# Secure coding — mathlingo

Project-specific rules, not a general OWASP dump. Each rule below reflects the
actual pattern already in this codebase — follow it, don't reinvent it.

## CSRF (mathlingo-backend/main.py)

- Double-submit CSRF middleware already exists (`csrf_protection` in `main.py`).
  It stores `{auth_token: (csrf_token, timestamp)}` in an **in-process Python
  dict** (`csrf_tokens = {}`). This only works with a single worker process —
  if the app is ever run with `uvicorn --workers N>1` or multiple containers,
  tokens issued by one worker won't validate on another. If you touch
  deployment config (`docker-compose.yml`, gunicorn workers), either keep
  worker count at 1 or move `csrf_tokens` to Redis/DB before scaling out.
- `/api/login/`, `/api/register/`, `/api/logout/` and everything under
  `/admin` are exempt from CSRF (admin uses Bearer tokens, not cookies — safe
  to exempt). Don't add new cookie-authenticated state-changing routes to the
  exempt list.
- New POST/PUT/PATCH/DELETE routes that rely on the `token` cookie get CSRF
  checking automatically via the middleware — no per-route work needed.

## Auth cookies (mathlingo-backend/app/routes/users.py)

- Existing `response.set_cookie(...)` calls use `httponly=True, secure=True,
  samesite="strict"`. Any new place that sets the auth cookie must use the
  same three flags — this is what `tests/test_auth.py` asserts on. Never drop
  `secure=True` "for local testing"; use a separate dev cookie/env instead.

## CORS (mathlingo-backend/main.py)

- `allow_credentials=True` is combined with an explicit `origins` allowlist
  (never `"*"`) — that combination is required by browsers anyway, but don't
  "fix" a CORS error by switching `allow_origins` to `"*"` or a regex that's
  too broad; add the specific new origin to the `origins` list instead.

## XSS / output encoding

- React escapes interpolated `{content}` by default — safe as-is, no action needed.
- Every `dangerouslySetInnerHTML` call site in the project must go through
  `sanitizeHtml()` from `mathlingo-frontend/src/utils/sanitizeHtml.ts` (wraps
  `dompurify`, a real dependency in `package.json`). Current call sites, all
  sanitized:
  - `mathlingo-frontend/src/components/adventure/TaskSolver.tsx:212` (`currentTask.content`)
  - `mathlingo-frontend/src/components/adventure/TaskSolver.tsx:234` (`option`)
  - `mathlingo-frontend/src/components/games/DerivFall.tsx:11` (KaTeX output)
  `content`/`options` are admin-authored task data from the backend — treat
  them as untrusted on the frontend regardless (compromised admin account,
  future less-trusted content source). **Never add a new
  `dangerouslySetInnerHTML` without wrapping the value in `sanitizeHtml()`
  first** — that's the one rule that matters here.
- Never build HTML via string concatenation/template literals on the frontend
  and inject via `dangerouslySetInnerHTML` — that reintroduces the same class
  of bug even through `sanitizeHtml()` if done carelessly upstream.

## SQL injection

- All existing queries go through SQLAlchemy's ORM/query builder
  (`db.query(Model).filter(...)`) — parameterized by construction. If you ever
  need raw SQL, use `text()` with bound parameters
  (`db.execute(text("..."), {"param": value})`), never an f-string/`.format()`
  into a query string.

## Secrets

- `app/auth.py` raises at import time if `SECRET_KEY` is missing from `.env`
  rather than falling back to a default — keep this fail-closed pattern for
  any new required secret (don't add `os.getenv("X", "insecure-default")`).
