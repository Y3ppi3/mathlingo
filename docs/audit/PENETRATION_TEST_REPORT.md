# Penetration Test Report

Date: 2026-12-15.

## Environment and scope

* **Target:** A local instance only, at `http://127.0.0.1:8765`.
  * The production build of the frontend was served by the patched backend
    (`APP_ENV=production`, Secure cookies, CSP on).
  * The database was a SQLite file and Redis was replaced by fakeredis.
  * Data was synthetic: one superadmin, two students, one subject.
* **Out of scope and not touched:** www.mathlingo.space, the Render service,
  Cloudflare, GitHub and any third-party service. No production data was used.
* **Methods:** Manual, non-destructive requests, automated pytest attack
  scenarios, and headless Chromium. No high-volume or denial-of-service traffic:
  rate limits were tested with at most 11 requests.

### Limitations

* No PostgreSQL. Behaviour specific to the database, including transaction
  isolation under concurrent requests, was not exercised.
* No reverse proxy, so header-trust behaviour behind Render or Cloudflare was
  tested only in unit tests.
* No real email provider.

## Tools

pytest 8 with httpx TestClient, curl, Chromium with puppeteer-core 23, axe-core 4,
gitleaks 8.30.1 (checksum verified), pip-audit, bandit, and npm audit.

## Findings before remediation (confirmed by reproduction)

| ID | Scenario | Result before | Result after |
|---|---|---|---|
| SEC-001 | Register a student with a staff email, then call `/admin/admins` and `/admin/users` | **200: full staff access** | 401/403 |
| SEC-002 | `POST /admin/register` on an empty admin table, without credentials | **200: superadmin created** | 403 (no or wrong bootstrap secret) |
| SEC-003 | Cookie-authenticated `PUT /admin/...` without a CSRF token | Accepted (path exempt) | 403 |
| SEC-004 | Read the admin credential from JS after login | `localStorage.adminToken` present | No token in storage; `document.cookie` empty |
| SEC-005 | 11 wrong logins for one account | All processed | 429 with `Retry-After` |
| SEC-006 | Replay a token after logout | 200 | 401 |
| SEC-006 | Use a token issued before a password reset | 200 | 401 |
| SEC-007 | Reset link in server stdout (production provider) | Printed | Not printed; Redis holds only the hash |
| SEC-010 | CORS preflight from `http://localhost:5173` in production | Allowed with credentials | No ACAO header |
| SEC-011 | `GET /openapi.json`, `/docs` in production | 200 | 404 |
| ARCH-001 | Open `/admin/login` directly in the production build | JSON 404, admin panel unreachable | App shell |
| ARCH-001 | Refresh `/admin/tutors` | Raw JSON from the API | App shell (navigation requests only) |
| ARCH-002 | `GET /api/subjects` (no slash) in the production build | 404, so the games hub showed no subjects | 307 to `/api/subjects/` |

### Sanitized reproduction for SEC-001

1. `POST /api/register/` with body `{"username":"x","email":"<staff email>","password":"<any 8+ chars>"}`.
   It returns 200 and sets the `token` cookie.
2. `GET /admin/admins` with that cookie returned 200 and the staff list before
   the fix.

## Attack scenarios that were correctly rejected

| Scenario | Expected | Observed |
|---|---|---|
| Forged JWT, wrong key | 401 | 401 |
| JWT with `alg=none` | 401 | 401 |
| `Authorization: Bearer null` on admin endpoint | 401 | 401 |
| Admin token used on a student endpoint | 401 | 401 |
| CSRF token of another student's session | 403 | 403 |
| Cross-site `Origin` with a valid CSRF token | 403 | 403 |
| Missing CSRF token, student session (browser) | 403 | 403 |
| Spoofed `X-Forwarded-For` to dodge per-IP limit | Same bucket | Same bucket, 429 |
| SQL injection strings in login email | 400/422, no error | 400, 400, 422 |
| `<img onerror>` as username | 422 | 422 |
| 2000-character password at login | 422 | 422 |
| Extra fields (`is_active`, `email`, `amount`) | 422 | 422 |
| `limit=100000`, `limit=-1` | 422 | 422 |
| Non-UTF-8 and over-2 MB CSV import | 400 / 413 | 400 / 413 |
| `/.env`, `/../.env`, `/%2e%2e/.env`, `/.git/config`, `/app/main.py` | No file content | SPA HTML shell or 404, never the file |
| Student `GET /admin/users` | 401/403 | 401 |
| Anonymous `DELETE /admin/users/1` | 401 | 401 |
| Payment request with client-supplied `amount` | 422 | 422 |
| Payment request while disabled | 503 | 503 |
| Payment request without a session | 401 | 401 |
| Cross-tenant tutor data (other tutor's students, materials, sessions) | 403/404 | 403/404 (existing `tests/test_tutors.py`, all passing) |
| Injected `<style>` element / inline `onerror` handler in the page | Blocked by CSP | Blocked (`style-src-elem`, `script-src-attr` reported) |
| `HEAD /` | 200 | 200 (was 405) |

## Not tested

* Behaviour under concurrent duplicate requests on PostgreSQL. The reset-token
  race is closed by atomic `GETDEL`, verified with fakeredis only.
* Rate limits behind the real proxies.
* The production container image (no Docker on the test machine).
* The deployed sites.
* Active scanning with DAST tools such as ZAP. The tools were not available, and
  the scope stays local.

## Unresolved

* SEC-019: No MFA for staff (FAIL).
* SEC-017: Secrets in git history (needs owner action).

None of the confirmed vulnerabilities above remain exploitable on the local
instance. That doesn't mean the application is free of vulnerabilities.
