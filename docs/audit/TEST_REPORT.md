# Test Report

Date: 2026-12-15. Machine: Linux arm64, Python 3.13.5, Node 24.

* **Unavailable here:** Docker, PostgreSQL and Redis. Tests use SQLite and
  fakeredis, as the project's own `conftest.py` intends.
* **Frontend location:** The repository's `mathlingo-frontend/node_modules` was
  installed on macOS: the native rollup binary is missing, so `npm test` and
  `npm run build` fail in place. All frontend commands therefore ran on a copy
  with `npm ci` in a scratch directory, synced with `rsync` after every edit.
  The `node_modules` in the repository were not touched.

## Commands

```bash
# backend (virtualenv outside the repo, requirements-dev.txt)
pytest -q
pip-audit -r requirements.txt
bandit -q -r app main.py -l
alembic upgrade head / downgrade -1      # see Migrations

# frontend (scratch copy, npm ci)
npx tsc -b
npm run lint
npm test
npm run build
npm audit [--omit=dev]

# repository
gitleaks git --redact .
gitleaks dir --redact .
```

## Baseline (before any change) and final results

| Check | Baseline | Final |
|---|---|---|
| Backend pytest | 453 passed, **1 failed**: `test_register_creates_user_and_sets_secure_cookie` failed because the local `.env` sets `APP_ENV=local` (QA-001) | **494 passed**, 0 failed |
| Frontend vitest | 1052 passed | **1054 passed** |
| TypeScript `tsc -b` | Pass | Pass |
| ESLint | 0 errors, 14 warnings | 0 errors, 10 warnings |
| Production build | Pass (scratch copy) | Pass |
| pip-audit | 15 advisories in `pyjwt 2.13.0` | **No known vulnerabilities** |
| bandit (low and above) | Not run before | 5 low findings, all false positives: `random` used for exercise generation, a Redis key prefix flagged as a password, `try/except/pass` in audit-log body parsing |
| npm audit, runtime deps | `mathjs` (high), `katex` (low) | **0** |
| npm audit, all deps | 34 (3 critical, 21 high) | 13 (2 critical, 1 high), **all dev-only** (DEP-004) |
| gitleaks, history | Not run before | 1761 hits in 2 files (SEC-017) |
| gitleaks, working tree | — | 1 hit: the ignored local `.env` |
| axe-core (9 pages) | 32 violation nodes on 8 pages | 18 nodes on 3 pages (UI-30, documented) |
| CSP violations in the browser | — (no CSP) | 0 |
| Horizontal overflow at 375/768/1440 | 0 | 0 |

## Tests added or changed

### New: `mathlingo-backend/tests/test_security_audit.py` (34 tests)

Covers SEC-001 to SEC-016 and the payment placeholder:

* Privilege escalation through a matching email, forged and `alg=none` tokens,
  admin tokens on student routes.
* Bootstrap without or with a wrong secret.
* The admin cookie being httpOnly, Secure and SameSite=strict.
* CSRF on admin routes, CSRF bound to its own session, cross-site Origin.
* Per-account and admin rate limits, spoofed `X-Forwarded-For`.
* Logout revocation, session end after a password reset.
* No reset link in logs, reset tokens hashed in Redis.
* Argon2id with bcrypt upgrade on login, no 72-byte truncation, password
  bounds, unexpected fields, email not writable through the profile.
* Security headers, `no-store`, CORS in production, hidden docs, bounded
  pagination.
* The payment endpoint: authentication, rejection of client prices, disabled
  (503) and enabled-but-unconfigured (501) states.
* A deactivated admin's cookie, CSV import limits, the Origin check in LAN mode
  and behind a proxy that rewrites `Host`.

### New: `mathlingo-backend/tests/test_static_site.py` (6 tests)

Covers:

* Admin pages served on direct navigation.
* JSON 404 still returned for unknown API paths.
* No escape from the build directory.
* The trailing-slash redirect.
* An admin page that shares its URL with an API route.
* `HEAD` requests on the app shell.

### New: `mathlingo-frontend/src/api/csrf.test.ts` (3 tests)

Checks that each request uses the right CSRF scope: student, admin, or the
shared map endpoints.

### Changed, each because of an intended behaviour change

* **`test_admin_security.py`:** Bootstrap tests now send the bootstrap secret,
  and the register response must not contain a token.
* **`test_auth.py`:** JWT lifetime now equals cookie lifetime (1 day instead of
  7).
* **`test_password_reset.py`:** The token is taken from the captured email,
  because Redis holds only its hash.
* **`conftest.py`:** Pins `APP_ENV=production` (QA-001), and
  `authorization_header` uses `create_admin_token`.
* **`studentApi.test.ts`:** The client must no longer send tokens from
  `localStorage`. The two old tests asserted the opposite, so they were
  replaced by one.

No test was deleted to make the suite pass. The two removed frontend tests
encoded the vulnerable behaviour (SEC-004).

## Browser end-to-end run

Headless Chromium against the local production build, with the patched
backend at `APP_ENV=production`:

* Public pages: `/`, `/login`, `/register`, `/admin/login` at 375, 768 and
  1440 px.
* Student UI login, then `/dashboard`, `/games`, `/profile/settings`, `/exam`,
  `/tutors` and `/games/leaderboard` at the same three widths.
* Student CSRF: PUT without the token → 403, with the token → 200. The session
  cookie is invisible to JS. A student calling an admin API → 401.
* Admin UI login, which lands on `/admin/overview`; no token in storage.
  Pages `/admin/overview`, `/admin/students`, `/admin/content`, `/admin/games`
  and `/admin/tutors` load. Admin CSRF: 403 without the token, 200 with it.
  The UI logout button leads to `/admin/login`, after which `/admin/me` → 401.
* UI-driven changes through the new axios CSRF layer:
  * Student saves a new username in profile settings → `PUT /api/me/update`
    200, and the new name is returned by `/api/me`.
  * Admin changes a student's level in the users table → 200.
  * Admin creates a task through the task form → 200.
  * Admin creates a staff account with the same payload as the staff panel → 200.
* Game screens `/games/gauss_jordan`, `integrator_shield`, `limit_reach`,
  `convergence_solitaire`, `balance-scales` and `/subject/1/game/deriv-fall`:
  0 CSP violations, 0 page errors. DerivFall shows "temporarily unavailable"
  on the bare test database (no scenario data), so no KaTeX formula rendered.
* CSP probe in the browser: an inserted `style="..."` attribute applies (what
  KaTeX needs), while an inserted `<style>` element and an inline `onerror`
  handler are blocked and reported (`style-src-elem`, `script-src-attr`).
* The production bundle contains no `eval(` or `new Function(`, so
  `script-src` without `'unsafe-eval'` is safe for mathjs 15.

Screenshots live in the scratch directory of this session; they are not
committed.

## Migrations

* **Full chain:** BLOCKED. The existing migrations use PostgreSQL-only DDL (for
  example `ALTER COLUMN ... DROP DEFAULT`) and fail on SQLite, and no Postgres
  was available.
* **New migration `c1e7a9d24b30`:** Verified on its own on SQLite (stamp the
  previous head, then upgrade and downgrade). The columns were added and then
  removed. It only adds nullable columns, a metadata-only operation in
  PostgreSQL.

## Not verified, and why

| Item | Reason |
|---|---|
| Production Docker image build, non-root user, HEALTHCHECK | No Docker on this machine |
| CI workflow | Runs only on GitHub; not pushed |
| Rate-limit IP keying behind Render or Cloudflare | Requires the real proxies |
| KaTeX formulas rendered inside a game under CSP | Formula games need scenario data that the test database lacks; the CSP mechanism they rely on was verified separately (see the browser run) |
| Email delivery | No provider configured |
| Coverage percentage | No coverage tool configured in the project; not added |
| Mac `node_modules` | Out of date with the new lockfile; run `npm install` there |

## Scripts

Run against a scratch SQLite database:

* `scripts/seed_demo.py` skips the admin when `DEMO_ADMIN_PASSWORD` is missing
  or equals `DEMO_PASSWORD`, and creates it with a separate password otherwise.
  The demo password does not open the admin account.
* `scripts/create_admin.py` creates an account with an Argon2id hash and rejects
  a password shorter than 8 characters (exit code 1).
