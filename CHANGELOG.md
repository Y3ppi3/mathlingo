# Changelog

## Unreleased: security and quality audit (2026-12-15)

Details: `docs/audit/` (SECURITY_AUDIT, PENETRATION_TEST_REPORT, UI_UX_AUDIT,
TEST_REPORT, PRODUCTION_READINESS).

### Security

* **Critical:** A student token is no longer accepted as an admin credential
  when the emails match (SEC-001).
* Creating the first admin over HTTP requires `ADMIN_BOOTSTRAP_TOKEN`; new
  script `scripts/create_admin.py` (SEC-002).
* The admin session moved from `localStorage` to the httpOnly cookie
  `admin_token`. New endpoints `GET /admin/me` and `POST /admin/logout`. CSRF
  is now enforced on admin routes, and cross-site `Origin` is rejected
  (SEC-003, SEC-004).
* Redis rate limits on login, admin login, registration and password reset,
  returning 429 with `Retry-After` (SEC-005).
* Sessions: JWTs carry `iat`/`jti`. Logout revokes the token on the server.
  Password reset and deactivation end all sessions (new column
  `token_valid_after`, migration `c1e7a9d24b30`). JWT lifetime equals cookie
  lifetime (SEC-006).
* Reset links are no longer written to production logs, reset tokens are
  stored hashed, and single use is atomic (SEC-007).
* Argon2id for new password hashes; bcrypt hashes upgrade on login. Password
  length is 8 to 1024 characters, and login timing is uniform (SEC-008).
* CSP and security headers; HSTS behind `HSTS_ENABLED`; `no-store` on the API
  (SEC-009).
* Production CORS no longer trusts localhost; API docs are hidden in
  production; generic 500 handler (SEC-010, SEC-011).
* The demo admin needs its own `DEMO_ADMIN_PASSWORD` (SEC-013).
* Strict request schemas, bounded pagination and CSV import limits (SEC-014 to
  SEC-016).
* Disabled payment placeholder `POST /api/payments/create`: returns 503 or
  501, takes no client prices, has no products.

### Fixes

* Admin pages open directly and survive a refresh in the single-container
  build: they used to return a JSON 404 or raw API JSON (ARCH-001).
* `GET /api/subjects` without the trailing slash works in the production
  build: the games hub showed no subjects (ARCH-002).
* Tests no longer depend on the developer's `.env` (QA-001).
* `HEAD` requests on the app shell return 200 instead of 405 (INFRA-006).

* **BUG-001:** The header logo leads to `/dashboard` for a signed-in user and
  to `/` for a guest. While the session is being checked, clicking it does
  nothing.
* **BUG-002:** The avatar shows right after login, with no reload. The
  profile now lives in one place (`AuthContext`) and is loaded only from
  `GET /api/me`. The profile cache in `localStorage` is gone (it outlived the
  session and showed another account's data). A sign-in or sign-out in
  another tab, or an expired session mid-use, makes the app re-check the
  session. If the avatar image fails to load, the initial is shown instead.

### Dependencies

* `pyjwt` 2.13.0 → 2.15.1; `argon2-cffi` added; unused `python-jose` removed.
* `mathjs` 14 → 15.3.0 (prototype-pollution advisories); `katex` 0.16 → 0.19.1.

### Infrastructure

* The production image runs as a non-root user and has a `HEALTHCHECK`.
* Compose drops capabilities and sets `no-new-privileges` and a memory limit.
* GitHub Actions CI: tests, type checks, lint, pip-audit, bandit, npm audit,
  gitleaks.

### UI and accessibility

* The home page no longer claims to be "the best way" or advertises AI task
  generation that students cannot use. Feature cards describe and link to real
  sections.
* Decorative gradients, blur, glow, background symbols and formula chips were
  removed.
* The brand colour is slightly darker so white text meets WCAG AA. Several
  muted texts reach AA. `lang="ru"`. The profile username field has a label.
* The inline theme script moved to `public/theme-init.js` (needed for the CSP).

### Migration notes

* Run `alembic upgrade head` (adds two nullable columns).
* In production, a `SECRET_KEY` shorter than 32 characters now stops the app
  at startup. Check `.env.prod` and the Render settings before redeploying
  (Render's generated key is long enough).
* Admins must log in again: old admin tokens in `localStorage` are ignored and
  removed.
* Student sessions keep working until they expire.
* Set the new environment variables listed in
  `docs/audit/PRODUCTION_READINESS.md`.
* Run `npm install` in `mathlingo-frontend` (new `mathjs`/`katex` versions).
