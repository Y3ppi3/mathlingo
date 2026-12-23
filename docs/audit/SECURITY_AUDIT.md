# Security Audit

Date: 2026-12-15. Scope: this repository (`mathlingo-backend`, `mathlingo-frontend`,
`Dockerfile.prod`, `docker-compose.prod.yml`, `render.yaml`, git history).
The deployed sites (www.mathlingo.space, the Render service) were **not** tested.
Every result below comes from code review, automated tests and a locally
started instance.

Status vocabulary: PASS, FIXED (implemented and retested), PARTIAL, FAIL,
BLOCKED, NOT TESTED, NOT APPLICABLE. No CVSS scores are given: the deployment
facts needed to score environmental metrics (e.g. whether the GitHub
repository is public, which admin accounts exist in production) were not
available.

## 1. Architecture overview

| Part | Technology | Notes |
|---|---|---|
| API | FastAPI 0.141, SQLAlchemy 2, Pydantic 2, Alembic | Sync endpoints in a thread pool |
| Data | PostgreSQL (prod), SQLite (tests) | 30 Alembic migrations |
| Cache / state | Redis (mandatory) | CSRF tokens, reset tokens, rate limits, token denylist, response cache |
| Frontend | React 19, Vite 6, Tailwind 3, axios | Served by the API process in production (single origin) |
| Auth | HS256 JWT in httpOnly cookies | Student cookie `token`, staff cookie `admin_token` (new) |
| Deployment | One container (`Dockerfile.prod`), Render blueprint, or local compose + Cloudflare tunnel | TLS terminates at Render / Cloudflare |
| CI | None before the audit | `.github/workflows/ci.yml` added |

Account model: `users` (students; a student becomes a *tutor* through an
approved `TutorProfile`) and `admins` (staff with RBAC role `superadmin`,
`content_manager` or `teacher`) are **separate tables**. Their emails are not
linked and email ownership is never verified.

## 2. Attack surface

* Public: `/api/login/`, `/api/register/`, `/api/password-reset/*`,
  `/admin/login`, `/admin/register` (bootstrap), `/healthz`, static frontend.
* Student session: ~60 `/api/*` and `/gamification/*` endpoints, including
  tutor features (other users' data, IDOR-relevant).
* Staff session: ~90 `/admin/*` endpoints, CSV import (the only file upload),
  AI-pipeline admin (mock provider, no external calls).
* No outbound HTTP from the backend (no SSRF surface), no XML, no pickle/YAML,
  no shell execution, no server-side templates.
* Rich HTML: task content is rendered with `dangerouslySetInnerHTML` after
  `bleach` on the server and DOMPurify in the browser.

## 3. Threat model (summary)

| Actor | Goal | Main controls |
|---|---|---|
| Anonymous internet user | Gain staff rights, take over accounts, enumerate users, brute-force logins | Separate token types, bootstrap secret, rate limits, uniform errors |
| Registered student | Read or modify other students' data, escalate to staff/tutor | Object-level checks in tutor routes, RBAC from DB, extra="forbid" |
| Malicious website (CSRF) | Make a logged-in user/admin perform actions | Synchronizer CSRF token, Origin check, SameSite=strict |
| XSS payload in content | Steal sessions | httpOnly cookies only (no tokens in JS), CSP `script-src 'self'`, bleach + DOMPurify |
| Someone with log / Redis access | Reuse credentials | Reset links no longer logged, reset tokens stored hashed |
| Leaked historic secrets | Forge tokens | Current key differs from leaked one (see SEC-017) |

## 4. Findings

The totals by severity and status are in `PRODUCTION_READINESS.md`, section 1.

### SEC-001: Student account gains full admin rights through a matching email. Critical. FIXED

* **Classification:** CWE-863 Incorrect Authorization. OWASP A01:2021, API5:2023 (BFLA).
* **Location:** `mathlingo-backend/app/auth.py`, `get_admin_current_user` (pre-audit version).
* **Root cause:** When a token was not an admin token, the function looked up a
  `User` by the token's email and then returned the `Admin` row **with the same
  email**. Registration does not verify email ownership.
* **Impact:** Anyone who knows or guesses a staff email registers a student
  account with it and gets that staff member's role, superadmin included. This
  grants user deletion, staff creation and content changes. Admin endpoints were
  also CSRF-exempt (SEC-003).
* **Reproduction (sanitized, local):** `POST /api/register/` with a staff email
  returns 200, then `GET /admin/admins` with the received cookie returns 200
  with the staff list. Confirmed in a local pytest run before the fix.
* **Fix:** Admin authentication now requires a token whose `role == "admin"`,
  an existing, active `Admin` row, and a token issued after the account's
  `token_valid_after`. Student authentication rejects admin tokens. The
  duplicated JWT parsing in `gamification_maps.py` was removed (SEC-018).
* **Verification:** `tests/test_security_audit.py::test_student_registered_with_admin_email_gets_no_admin_access`,
  `test_student_bearer_token_with_admin_email_is_rejected`,
  `test_admin_token_is_not_a_student_session`, `test_forged_role_claim_needs_the_signing_key`. The browser run against the local instance shows
  `GET /admin/users` with a student session returning 401.
* **Production note:** If the live site runs the pre-audit code, it is
  exploitable there. Review `audit_log` and the `admins`/`users` tables for
  student accounts whose email equals a staff email.

### SEC-002: First superadmin could be created by anyone. High. FIXED

* **Classification:** CWE-306 Missing Authentication for Critical Function. OWASP A07/A01.
* **Location:** `app/routes/admin.py`, `register_admin`.
* **Root cause:** While the `admins` table was empty, `POST /admin/register`
  created a superadmin without any credential. `render.yaml` does not set
  `DEMO_ADMIN_EMAIL`, so a fresh production database has no admin.
* **Impact:** Whoever calls the endpoint first after deployment or a database
  reset owns the installation. The rating is High rather than Critical only
  because it depends on the admin table being empty.
* **Fix:** Bootstrap requires the header `X-Admin-Bootstrap-Token` to match the
  `ADMIN_BOOTSTRAP_TOKEN` environment variable, compared in constant time with a
  minimum length of 16. Without the variable, HTTP bootstrap is closed. Added
  `scripts/create_admin.py` for creating staff accounts from a shell.
* **Verification:** `test_admin_bootstrap_is_closed_without_secret`,
  `test_admin_bootstrap_rejects_wrong_secret`, updated `tests/test_admin_security.py`.

### SEC-003: Admin endpoints exempt from CSRF while accepting cookies. Medium. FIXED

* **Classification:** CWE-352. OWASP A01.
* **Root cause:** The middleware skipped every `/admin*` path on the assumption
  that admin requests use a Bearer header. The admin dependency, however, also
  accepted the student `token` cookie (see SEC-001).
* **Fix:** New `app/security.py`. Every mutating request that carries a session
  cookie (`token` or `admin_token`) must send an `X-CSRF-Token` bound to one of
  those sessions. Requests with an `Authorization` header skip the check, which
  is safe because the auth layer then ignores cookies entirely. The comparison is
  constant-time. A cross-site `Origin` is rejected (403). Accepted origins are:
  the configured CORS origins, the LAN pattern (only with `APP_ENV=local`),
  `Sec-Fetch-Site: same-origin` (set by the browser, robust against proxies
  that rewrite `Host`), and a match with the `Host` header.
* **Verification:** `test_admin_cookie_mutation_requires_csrf`,
  `test_csrf_token_of_student_session_is_bound_to_that_session`,
  `test_cross_site_origin_is_rejected_for_cookie_requests`, existing
  `tests/test_csrf.py`. In Chromium against the local instance, a student or
  admin PUT without the token returns 403 and with the token returns 200.

### SEC-004: Admin bearer token stored in localStorage. Medium. FIXED

* **Classification:** CWE-922 Insecure Storage of Sensitive Information.
* **Root cause:** `/admin/login` returned the JWT in the body and the frontend
  kept it in `localStorage.adminToken`. Any XSS in the admin panel could
  exfiltrate a long-lived admin credential.
* **Fix:** `/admin/login` sets an httpOnly, Secure, SameSite=strict cookie
  `admin_token` (8 h) and returns no token. Added `GET /admin/me` (issues the
  admin CSRF token) and `POST /admin/logout` (revokes the token). On the frontend,
  `src/api/csrf.ts` shares CSRF handling between the student and admin clients,
  and `src/utils/adminSession.ts` keeps only non-secret UI hints (id, name, role)
  and deletes any legacy `adminToken`. Bearer headers remain supported for API
  clients and tests.
* **Verification:** `test_admin_login_sets_httponly_cookie_and_returns_no_token`.
  In the browser run after admin login, `localStorage` holds no token,
  `document.cookie` is empty, admin pages load, and logout through the UI makes
  `/admin/me` return 401.

### SEC-005: No rate limiting on authentication. High. FIXED

* **Classification:** CWE-307. OWASP A07, API4:2023.
* **Fix:** `app/services/rate_limit.py` uses Redis fixed windows, shared by all
  workers. It returns 429 with `Retry-After`.

  | Endpoint | Per account | Per IP |
  |---|---|---|
  | `/api/login/` | 10 / 15 min | 50 / 15 min |
  | `/admin/login` | 5 / 15 min | 20 / 15 min |
  | `/api/register/` | | 10 / h |
  | `/api/password-reset/request` | 3 / h per email (pre-existing) | 10 / h |
  | `/api/password-reset/confirm` | | 20 / h |
  | `/api/payments/create` | 10 / h | |

  All thresholds can be overridden with `RL_*` environment variables. Account
  counters expire on their own and reset after a successful login, so there is
  no permanent lockout. The client IP comes from the socket unless
  `TRUSTED_CLIENT_IP_HEADER` names a proxy header (set for Render and
  Cloudflare in the deployment files). A spoofed `X-Forwarded-For` is ignored
  by default.
* **Verification:** `test_login_is_rate_limited_per_account`,
  `test_admin_login_is_rate_limited`,
  `test_spoofed_forwarded_for_does_not_change_the_bucket`. Per-IP keying behind
  Render or Cloudflare is **NOT TESTED** because production was not touched.

### SEC-006: Sessions could not be revoked. Medium. FIXED

* **Classification:** CWE-613 Insufficient Session Expiration.
* **Root cause:** Stateless JWTs had no `jti` or `iat`. Logout only deleted the
  cookie, and a password reset left all existing tokens valid. A student JWT
  lived 7 days while its cookie lived 1 day.
* **Fix:**
  * Tokens carry `iat` and `jti`. Logout puts the `jti` on a Redis denylist
    until expiry and deletes the session's CSRF key.
  * New nullable column `token_valid_after` on `users` and `admins` (migration
    `c1e7a9d24b30`). Tokens issued earlier are rejected. It is set by password
    reset and by user deactivation, both single and bulk.
  * JWT lifetime equals cookie lifetime: 1 day, 30 days with "remember me",
    8 h for admins.
* **Verification:** `test_logout_revokes_the_token_server_side`,
  `test_password_reset_ends_existing_sessions`,
  `test_deactivated_admin_cookie_stops_working`, updated `test_auth.py`.
* **Residual risk:** If Redis data is lost, the logout denylist is lost too, so
  logged-out tokens become valid again until they expire (at most 1 or 30 days).
  `token_valid_after` is stored in the database and is not affected.

### SEC-007: Password-reset link written to production logs. Medium. FIXED

* **Classification:** CWE-532, CWE-640.
* **Root cause:** No email provider is configured. `MockEmailProvider` printed
  the whole email, reset link included, and production used it too. Anyone
  with hosting-log access could reset any account. Reset tokens sat in Redis
  in plaintext, and their single use was check-then-delete, which is racy.
* **Fix:**
  * Outside `APP_ENV=local`, `UnconfiguredEmailProvider` logs only that an email
    was not sent.
  * Redis keys hold `sha256(token)`.
  * Single use relies on atomic `GETDEL`.
  * The endpoints are rate-limited per IP.
* **Verification:** `test_production_email_provider_never_logs_the_body`,
  `test_reset_token_is_stored_hashed`, `tests/test_password_reset.py` (single use).
* **Consequence:** Password reset does not work in production until a real
  email provider is connected. It didn't work before either, since the link only
  went to the log. Listed as a release blocker.

### SEC-008: Password storage and policy. Medium. FIXED

* **Classification:** CWE-521, CWE-916, CWE-208.
* **Root cause:** Registration had no minimum or maximum password length.
  bcrypt silently uses only the first 72 bytes. Login skipped hashing for
  unknown emails, a timing oracle for enumeration.
* **Fix:**
  * Argon2id (`argon2-cffi`, passlib defaults) for new hashes. Existing bcrypt
    hashes are verified and transparently re-hashed on the next successful
    login (`verify_and_update`).
  * Passwords must be 8 to 1024 characters with no truncation, and usernames
    2 to 50 characters without control characters or `<>`.
  * When the account doesn't exist, a dummy verification runs.
* **Verification:** `test_new_hashes_are_argon2id_and_bcrypt_is_upgraded_on_login`,
  `test_password_longer_than_72_bytes_is_not_truncated`,
  `test_registration_enforces_password_bounds`.
* **Note:** The bcrypt re-hash on first login changes the stored hash. It does
  not invalidate sessions, because `token_valid_after` is not touched.

### SEC-009: Missing security headers. Medium. FIXED

* **Fix:** The outermost middleware sets:
  * `Content-Security-Policy`: `default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; style-src-attr 'unsafe-inline'; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`
  * `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
    `Referrer-Policy: strict-origin-when-cross-origin`, a restrictive
    `Permissions-Policy`, COOP `same-origin`, CORP `same-origin`.
  * `Cache-Control: no-store` on API responses.
  * HSTS (`max-age=31536000`, without `includeSubDomains` or `preload`) only
    when `HSTS_ENABLED=true`. It is enabled in `render.yaml`, where HTTPS is
    always on.
* **Justified exception:** `style-src-attr 'unsafe-inline'`. KaTeX positions
  glyphs with `style=""` attributes inside sanitized HTML. This allows inline
  style **attributes** only, not `<style>` elements or any script. No
  `unsafe-inline` or `unsafe-eval` for scripts.
* **Supporting change:** The inline theme script in `index.html` was moved to
  `public/theme-init.js`.
* **Verification:** `test_security_headers_present`,
  `test_api_responses_are_not_cached`. A headless Chromium run over 10 student
  pages, 5 admin pages and 4 public pages at three widths recorded **0 CSP
  violations**. Six game screens opened with 0 violations. A browser probe
  confirmed that inserted `style=""` attributes apply while `<style>` elements
  and inline event handlers are blocked. The bundle contains no `eval` or
  `new Function`. A KaTeX formula inside a game was not rendered: the test
  database has no scenario data.

### SEC-010: Production CORS trusted localhost origins. Low. FIXED

* **Root cause:** With `CORS_ORIGINS` empty, production fell back to the
  localhost dev list with `allow_credentials=True`. Methods and headers were `*`.
* **Fix:** Dev origins are allowed only when `APP_ENV=local`. Methods and
  headers are explicit lists.
* **Verification:** `test_production_cors_does_not_trust_localhost`.

### SEC-011: API documentation and error details in production. Low. FIXED

* `/docs`, `/redoc` and `/openapi.json` are disabled unless `APP_ENV=local` or
  `API_DOCS_ENABLED=true`. They were checked with `test_api_docs_hidden_in_production`.
* A catch-all exception handler returns `{"detail":"Внутренняя ошибка сервера"}`
  and logs the traceback server-side. During the local run it hid a
  response-validation error that would otherwise have reached logs only, as
  intended.

### SEC-012: Registration reveals whether an email is registered. Informational. PARTIAL

`/api/register/` answers "Email уже используется". This stays as a deliberate
usability trade-off: without email verification there is no other way to
explain the refusal. Enumeration is now throttled (10 registrations per IP per
hour). Login and password-reset responses are uniform.

### SEC-013: Demo admin reused the public demo password. High. FIXED (configuration)

* `scripts/seed_demo.py` created the demo superadmin with `DEMO_PASSWORD`, the
  password of the demo student account that is meant to be handed out.
* It now needs a separate `DEMO_ADMIN_PASSWORD` of at least 12 characters that
  differs from `DEMO_PASSWORD`. Otherwise no admin is created.
* **Manual action:** If a stand was seeded with `DEMO_ADMIN_EMAIL`, change that
  admin's password.

### SEC-014: Mass assignment and unexpected fields. Low. FIXED

* Auth, profile and payment schemas use `extra="forbid"`. For example,
  `PUT /api/me/update` with `email` now returns 422 instead of being silently
  ignored. Writable profile fields are explicit: `username` and `avatarId`.
* `avatarId` now clears the avatar only when sent explicitly as `null`.
  Previously an omitted field also cleared it.
* Checked by `test_registration_rejects_unexpected_fields` and
  `test_profile_update_cannot_change_email`.

### SEC-015: Unbounded pagination. Low. FIXED

`skip` and `limit` on admin and public list endpoints are bounded with
`limit ≤ 500` and `skip ≥ 0`, enforced as `Query(...)`. Checked by
`test_pagination_is_bounded`.

### SEC-016: CSV import without limits. Low. FIXED

`POST /admin/tasks/import-csv` is the only upload endpoint.

* **Before:** It read files of any size into memory, and non-UTF-8 content
  caused a 500.
* **Now:**
  * The size cap is 2 MB (413 above it).
  * The cap is 2000 rows.
  * Invalid encoding returns 400.
  * Rows go through the existing Pydantic and bleach validation.

The file is never stored. It is checked by
`test_csv_import_rejects_non_utf8_and_oversized_files`.

### SEC-017: Secrets in git history. Medium. PARTIAL (history unchanged)

Gitleaks 8.30.1 (`git` mode, 120 commits; values redacted) found:

* **`mathlingo-backend/.env`:** committed in 11 commits, the most recent being
  `9feadff` and `bc00dfa` (v.0.1.4a, 2026-08-10), after the earlier hygiene
  commit `ec30365`.
  * Contents: `SECRET_KEY` (JWT signing key), `DATABASE_URL` with the dev
    database password, `REDIS_URL`.
  * The current local `SECRET_KEY` has a **different** fingerprint from the
    committed one, and Render generates its own key. So the leaked key is a
    historic dev key.
  * Anyone with access to the history can still forge tokens for any
    environment that ever ran with it.
* **`mathlingo-backend/debug.log`:** 1750 JWTs, committed in 2025 and in
  `bc00dfa`/`9feadff`, removed from `HEAD` later. They are signed with the
  leaked key, and all are long expired by their `exp`.
* **Working tree:** Only the ignored local `.env` was flagged, which is expected.

Required actions (not performed: they need the owner's decision):

1. Confirm that no running environment uses the leaked `SECRET_KEY`. If unsure,
   rotate it, which logs everyone out.
2. Change the Postgres password if the dev database is reachable from anywhere
   but localhost.
3. Optionally purge `.env` and `debug.log` from history with `git filter-repo`
   and force-push. This rewrites history, so it needs explicit approval and
   coordination with every clone.

`.gitignore` already covers `.env`, `debug.log` and `.env.prod`. The CI
workflow now runs gitleaks on every push.

### SEC-018: Duplicate JWT handling in adventure-map routes. Medium. FIXED

`gamification_maps.py` had its own `SECRET_KEY` copy and three hand-written
token parsers that skipped `is_active` and revocation checks. All three now use
`app.auth.get_any_user`.

### SEC-019: No second factor for staff accounts. Medium. FAIL

The requirement asks for TOTP or WebAuthn for administrators. It is not
implemented. Enrolment, recovery and UI are a feature of their own, and adding
a dependency (`pyotp`) plus new tables needs a product decision.

Mitigations in place:

* Admin rate limits (5 attempts per 15 minutes per account).
* An 8 h admin session that can be revoked.
* An audit log for every mutating `/admin` request.
* The separate bootstrap secret.

This is listed as a release blocker for public production, not for the demo
stand.

### SEC-020: CSRF token comparison not constant-time. Low. FIXED

`hmac.compare_digest` is now used, together with a stronger token
(`token_urlsafe(32)`).

### SEC-021: Leftover debug output of CSRF tokens in the browser. Low. FIXED

`studentApi.ts` logged CSRF tokens with `console.log`. Production builds
stripped `console.log`, but development consoles still showed them. The
new module never logs tokens.

### Not applicable or passing categories

| Category | Status | Reason |
|---|---|---|
| SQL injection | PASS | All queries go through the SQLAlchemy ORM with bound parameters; no raw SQL with user input. Local probes (`' OR '1'='1`, comment injection) returned 400/422. |
| NoSQL injection | NOT APPLICABLE | Redis keys are built from validated values only |
| Stored/DOM XSS | PASS | React escaping; the only `dangerouslySetInnerHTML` sites go through DOMPurify (frontend) and bleach (backend); usernames now reject `<>`; CSP blocks inline script |
| IDOR/BOLA (tutors) | PASS | Every tutor route filters by `tutor_id == current.id` / `student_id == current.id`; covered by `tests/test_tutors.py` and `test_permission_matrix_gaps.py` |
| SSRF | NOT APPLICABLE | No outbound HTTP requests from the backend |
| XXE / insecure deserialization / command injection | NOT APPLICABLE | No XML, pickle, YAML or shell execution |
| Open redirect | PASS | No user-controlled redirect targets in backend or login flow |
| Path traversal | PASS | Static files are confined to the build directory (`resolve()` + parent check); probes returned the SPA shell, never files; `tests/test_static_site.py` |
| Payments / price tampering | PASS (inactive) | No payment logic existed. A disabled placeholder was added (section 5) |
| Weak crypto | PASS | HS256 with key-length check (≥32 in production), Argon2id, `secrets` for tokens. `random` is used only for exercise generation (bandit B311, false positive) |

## 5. Payment placeholder

`POST /api/payments/create` (in `app/routes/payments.py`):

* It requires a student session and a CSRF token, and is rate-limited.
* It accepts only `product_code` and `idempotency_key`. Price, amount, currency
  and status fields are rejected with 422.
* It answers 503 `payments_disabled` unless `PAYMENTS_ENABLED=true`, and 501
  `payment_provider_not_configured` when enabled.
* It never marks anything paid, never grants access, and invents no products.

Covered by `test_payment_endpoint_*`. Requirements for a real integration are
in `PRODUCTION_READINESS.md`.

## 6. Access-control matrix

Server-side checks. "Own" means the object filter uses the caller's id.

| Operation | Anonymous | Student | Tutor (approved) | teacher | content_manager | superadmin |
|---|---|---|---|---|---|---|
| Register / log in / reset password | ✅ | ✅ | ✅ | — | — | — |
| Staff login | ✅ (with credentials) | — | — | ✅ | ✅ | ✅ |
| Create first admin | Only with `ADMIN_BOOTSTRAP_TOKEN` | ❌ | ❌ | ❌ | ❌ | — |
| Create staff accounts | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ |
| Own profile, level, games, exam, attempts | ❌ | ✅ own | ✅ own | ❌ | ❌ | ❌ |
| Tutor marketplace, apply as tutor | ❌ | ✅ | ✅ | ❌ | ❌ | ❌ |
| Tutor's students, assignments, sessions, materials | ❌ | ❌ | ✅ own students only | ❌ | ❌ | ❌ |
| View tutor material | ❌ | Only from own active tutor | ✅ own | ❌ | ❌ | ❌ |
| Payment initialisation (inactive) | ❌ | ✅ | ✅ | ❌ | ❌ | ❌ |
| Read admin lists (users, subjects, tasks, diagnostics) | ❌ | ❌ | ❌ | ✅ | ✅ | ✅ |
| Create/edit/publish content, AI pipeline, maps | ❌ | ❌ | ❌ | ❌ | ✅ | ✅ |
| Review (approve / request changes) | ❌ | ❌ | ❌ | ✅ | ❌ (four-eyes) | ✅ |
| Quality analytics, game analytics, flags | ❌ | ❌ | ❌ | ✅ | ✅ | ✅ |
| Override a student's level | ❌ | ❌ | ❌ | ✅ | ✅ | ✅ |
| Activate/deactivate/delete users, delete subjects/tasks, AI quotas | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ |
| Tutor moderation | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ |
| Audit log | ❌ | ❌ | ❌ | ❌ | Own actions only | ✅ |

The rows come from `app/routes/_admin_rbac.py` and the route dependencies. The
existing suites `test_permission_matrix_gaps.py`, `test_admin_security.py`,
`test_tutors.py` and `test_tutor_moderation.py` cover them, and all pass.

## 7. Remaining risks

1. **SEC-019:** No MFA for staff.
2. **SEC-017:** Historic secrets remain in git history.
3. **Production state unknown:** The live site may still run the pre-audit code
   (SEC-001, SEC-002 exploitable there) until redeployed. Check the `admins`
   table and the audit log for unexpected staff accounts.
4. **Unverified proxy keying:** Rate-limit IP keying behind Render and
   Cloudflare is configured but not verified.
5. **Unverified image:** The production Docker image was not built here (no
   Docker available).
6. **Password reset:** Unusable in production until an email provider is
   connected.
7. **Dev-only npm advisories:** These remain (DEP-004); they are not part of
   the shipped bundle.
8. **Third-party fonts:** Google Fonts loads from Google's servers, which sends
   visitors' IP addresses to a third party. This is a privacy and legal topic
   (see `PRODUCTION_READINESS.md`).
