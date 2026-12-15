# Production Readiness

Date: 2026-12-15.

**Verdict: not production-ready yet.**

* The code-level Critical and High findings are fixed and retested locally.
* Release blockers remain (section 3): staff MFA, legal documents, an email
  provider, and verifying the deployed state after redeploy.
* The demo stand can run on the new code once sections 3.1 and 3.2 are done.

## 1. Findings summary

### All findings

| ID | Severity | Status | Summary |
|---|---|---|---|
| SEC-001 | Critical | FIXED | Student account with a staff email received admin rights |
| SEC-002 | High | FIXED | First superadmin creatable without credentials |
| SEC-005 | High | FIXED | No rate limiting on login, registration or reset |
| SEC-013 | High | FIXED | Demo admin shared the public demo password |
| DEP-001 | High | FIXED | `pyjwt 2.13.0`: 15 advisories → 2.15.1 |
| DEP-002 | High | FIXED | `mathjs` prototype pollution (GHSA-29qv-4j9f-fjw5, GHSA-jvff-x2qm-6286) → 15.3.0; `katex` (low) → 0.19.1; 1054 frontend tests pass |
| ARCH-001 | High | FIXED | In the production build, admin pages returned JSON 404 or raw API JSON on direct navigation or refresh |
| SEC-003 | Medium | FIXED | `/admin` exempt from CSRF while cookies were accepted |
| SEC-004 | Medium | FIXED | Admin JWT in localStorage → httpOnly cookie |
| SEC-006 | Medium | FIXED | No server-side logout or session invalidation; JWT outlived its cookie |
| SEC-007 | Medium | FIXED | Reset links logged in production; tokens stored in plaintext; non-atomic single use |
| SEC-008 | Medium | FIXED | No password bounds; bcrypt 72-byte truncation; login timing oracle → Argon2id |
| SEC-009 | Medium | FIXED | No CSP or security headers |
| SEC-018 | Medium | FIXED | Map routes had their own JWT parsing without active or revocation checks |
| ARCH-002 | Medium | FIXED | Catch-all route disabled trailing-slash redirects → `/api/subjects` 404 in production |
| QA-002 | Medium | FIXED | No security regression tests → 40 backend + 3 frontend tests added |
| SEC-017 | Medium | PARTIAL | `.env` (signing key, dev DB password) and `debug.log` (expired JWTs) in git history |
| SEC-019 | Medium | FAIL | No MFA for staff accounts |
| DEP-004 | Medium | PARTIAL | 13 npm advisories left in dev and test tooling (vitest/tinypool, picomatch, minimatch, glob); fixing needs a vitest 4 upgrade. Not shipped to users |
| INFRA-001 | Medium | PARTIAL | Container ran as root without a health check → non-root user + HEALTHCHECK added; image not built here |
| INFRA-004 | Medium | PARTIAL | No CI → `.github/workflows/ci.yml` (tests, audits, bandit, gitleaks; read-only token); not run yet |
| QA-003 | Medium | BLOCKED | Alembic chain not verifiable without PostgreSQL; new migration verified in isolation |
| SEC-010 | Low | FIXED | Production CORS fell back to localhost origins with credentials |
| SEC-011 | Low | FIXED | OpenAPI and docs public in production; no generic 500 handler |
| SEC-014 | Low | FIXED | Unexpected fields silently accepted (mass-assignment hygiene) |
| SEC-015 | Low | FIXED | Unbounded `limit` and `skip` |
| SEC-016 | Low | FIXED | CSV import without size, row or encoding limits |
| SEC-020 | Low | FIXED | Non-constant-time CSRF comparison |
| SEC-021 | Low | FIXED | CSRF tokens printed by `console.log` in development |
| DEP-003 | Low | FIXED | Unused `python-jose` (with known advisories) removed |
| ARCH-003 | Low | FIXED | No logging configuration; `print` only → structured `mathlingo.security` log |
| QA-001 | Low | FIXED | Test results depended on the developer's `.env` |
| INFRA-002 | Low | PARTIAL | Compose: `no-new-privileges`, `cap_drop: ALL`, memory limit added; not run |
| INFRA-003 | Low | FAIL | `cloudflared:latest` and other images not pinned by digest; Redis without a password (internal network only) |
| INFRA-006 | Low | FIXED | `HEAD /` returned 405 (some uptime checkers use HEAD) |
| SEC-012 | Informational | PARTIAL | Registration reveals an existing email (throttled; accepted trade-off) |
| INFRA-005 | Informational | NOT TESTED | 46 MB `MathlingoControlPanel.exe` committed to the repository; binary not audited |

### Totals

| Severity | Total | FIXED | PARTIAL | FAIL | BLOCKED | NOT TESTED |
|---|---|---|---|---|---|---|
| Critical | 1 | 1 | 0 | 0 | 0 | 0 |
| High | 6 | 6 | 0 | 0 | 0 | 0 |
| Medium | 15 | 9 | 4 | 1 | 1 | 0 |
| Low | 13 | 11 | 1 | 1 | 0 | 0 |
| Informational | 2 | 0 | 1 | 0 | 0 | 1 |
| **Total** | **37** | **27** | **6** | **2** | **1** | **1** |

### UI checklist (30 items, details in `UI_UX_AUDIT.md`)

* FIXED 13
* PASS 10
* NOT APPLICABLE 3
* PARTIAL 2 (UI-18, UI-30)
* BLOCKED 2 (UI-26, UI-27: legal texts)

## 2. Configuration

### Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `SECRET_KEY` | Yes | JWT signing key, at least 32 characters in production (startup fails otherwise). `python -c "import secrets; print(secrets.token_urlsafe(48))"` |
| `DATABASE_URL` | Yes | PostgreSQL URL (startup fails without it) |
| `REDIS_URL` | Yes | Redis is mandatory: CSRF, rate limits, logout denylist, reset tokens |
| `APP_ENV` | No (default `production`) | `local` relaxes cookie flags and CORS, and enables docs. Never set `local` on a public host |
| `ADMIN_BOOTSTRAP_TOKEN` | No | Allows creating the first admin over HTTP with the `X-Admin-Bootstrap-Token` header. Unset after use. Alternative: `python scripts/create_admin.py` |
| `TRUSTED_CLIENT_IP_HEADER` | Behind a proxy | `X-Forwarded-For` (Render), `CF-Connecting-IP` (Cloudflare tunnel). Wrong value = forgeable rate-limit keys |
| `HSTS_ENABLED` | No | `true` only when the host is HTTPS-only (set in `render.yaml`) |
| `CORS_ORIGINS` | No | Only if the frontend is served from another origin |
| `CSP_CONNECT_SRC` | No | Extra `connect-src` origins in that case |
| `API_DOCS_ENABLED` | No | Exposes `/docs` in production; keep off |
| `PAYMENTS_ENABLED` | No | Keep off; see section 5 |
| `RL_*` | No | Rate-limit thresholds (`app/services/rate_limit.py`) |
| `FRONTEND_BASE_URL` | For password reset | Base of the link in the reset email |
| `DEMO_PASSWORD`, `DEMO_EMAIL`, `DEMO_ADMIN_EMAIL`, `DEMO_ADMIN_PASSWORD` | Demo only | The admin password must differ from the demo password and be at least 12 characters |
| `DB_POOL_SIZE`, `DB_MAX_OVERFLOW`, `WEB_CONCURRENCY` | No | Sizing |

### HTTPS and TLS

* **Where TLS ends:** At Render, or at Cloudflare for the tunnel profile. The
  app itself speaks HTTP behind the proxy. Certificates are issued by Render or
  Cloudflare.
* **Secure cookies:** Session cookies are `Secure` in production, so the site
  must only be reached via HTTPS. Plain HTTP will look like "login does not
  work".
* **HTTP → HTTPS redirect:** Belongs at the edge. Render does it by default. In
  Cloudflare, enable "Always Use HTTPS".
* **HSTS:** Without `includeSubDomains` or `preload`. Add those only after
  checking every subdomain of `mathlingo.space`.
* **Verification:** None of this was checked on the live hosts.

### Authentication

| Session | Cookie | Lifetime | Revocation |
|---|---|---|---|
| Student | `token` | 1 day; 30 days with "remember me" | Logout (denylist), password reset and deactivation (`token_valid_after`) |
| Staff | `admin_token` | 8 h | Logout and deactivation |

* **Cookie flags:** HttpOnly, Secure, SameSite=strict and `Path=/`.
* **No `__Host-` prefix:** Renaming the cookies would log everyone out and
  needs coordinated client changes. Recommended later.
* **CSRF:** The header `X-CSRF-Token`. Tokens are issued by `GET /api/me` and
  `GET /admin/me`.

### Database and secrets

* Use a dedicated least-privilege role: DML on the app's tables. DDL rights are
  needed only for the migration step; ideally run migrations as a separate role.
* Do not expose Postgres or Redis publicly. The compose file publishes neither.
* Keep secrets in the hosting provider's secret store (Render env vars,
  `.env.prod` on the host), never in the repository. `.gitignore` and
  `.dockerignore` already exclude them. CI runs gitleaks.

### Monitoring and logging

* **Security events:** Logged to stdout as `mathlingo.security`: login success
  and failure, admin login failures, rate-limit hits, CSRF/Origin rejections,
  admin creation, bootstrap denial, password reset completion, emails dropped.
  Passwords, tokens and cookies are never logged. Emails are not logged either;
  the audit log stores the attempted email for admin logins, as before.
* **Errors:** Unhandled exceptions are logged with a traceback as
  `mathlingo.errors`. The client gets a generic 500.
* **Audit log:** Database `audit_log` for every mutating `/admin` request
  (pre-existing).
* **Needed in production:**
  * Log retention, typically 30 to 90 days, at the hosting provider.
  * Alerts on bursts of `rate_limit_exceeded`, `csrf_*` and `login_failed
    kind=admin`.
  * An uptime check on `/healthz`.

### Backup and recovery

* **Current state:** Render's free Postgres expires and is recreated. That is
  acceptable for a demo, not for real user data.
* **Production needs:**
  * Daily automated backups with point-in-time recovery if available, kept for
    at least 7 days.
  * A restore drill before launch.
* **Redis:** Its data (CSRF tokens, rate counters, denylist) may be lost
  without data loss for users. The cost: logged-out tokens become valid again
  until they expire.

### Credential rotation

* **`SECRET_KEY`:** Rotate when leaked or when staff leave. Rotation logs
  everyone out.
* **Database password:** Change it on the host, then update `DATABASE_URL`.
* **Staff passwords:** On suspicion of compromise, deactivate the account;
  that ends its sessions.
* **Historic key (SEC-017):** The `SECRET_KEY` from git history must never be
  used again. Decide whether to purge the history (`git filter-repo` +
  force-push, needs approval and re-cloning).

## 3. Release blockers

1. **Redeploy and inspect the live data.** The live site probably runs the
   vulnerable code (SEC-001, SEC-002).
   * After deploying, check the `admins` table for accounts you did not create.
   * Check `audit_log` for unexpected `/admin` activity.
   * Check whether any student account shares an email with a staff account.
2. **Rotate the demo admin password** if the stand was seeded with
   `DEMO_ADMIN_EMAIL` (SEC-013). Set `DEMO_ADMIN_PASSWORD`.
3. **MFA for staff (SEC-019).** TOTP (e.g. `pyotp`) with enrolment, recovery
   codes and re-authentication for staff management. Needs a product decision.
4. **Legal documents (UI-26, UI-27).**
   * A privacy policy covering: email, username, learning progress, tutor
     relations and session data; Google Fonts (visitor IP sent to Google);
     hosting in the US (Render).
   * Terms of use. A public offer only once payments exist.
   * They must be written or approved by the owner or a lawyer. No legal text
     was invented here.
   * If the audience includes minors, check the age and consent rules that
     apply.
5. **Email provider.** Password reset is non-functional in production until a
   provider is implemented in `app/services/email.py`.
6. **Verify what could not be verified here:**
   * Build the image and check that it runs as a non-root user.
   * Run `alembic upgrade head` on a staging PostgreSQL.
   * Run CI once on GitHub.
   * Confirm the rate-limit IP keying behind the proxy.

## 4. Before scaling up (not blockers for the demo)

* Pin container images by digest (INFRA-003).
* Upgrade vitest to 4.x to clear the dev advisories (DEP-004).
* Self-host fonts.
* Fix the remaining contrast issues (UI-30).
* Remove `MathlingoControlPanel.exe` from the repository or publish its source
  and build (INFRA-005).

## 5. Future payment integration

The placeholder `POST /api/payments/create` (see `SECURITY_AUDIT.md` section 5)
fixes the contract. A real integration must:

1. **Server-side catalogue:** Products and plans in the database, with prices
   in integer minor units and a currency code. The price is taken from the
   catalogue, never from the request.
2. **Idempotency:** A unique constraint on `(user_id, idempotency_key)`. Retries
   return the existing payment.
3. **Payment status changes only via webhooks:**
   * Verify the provider's signature (HMAC or asymmetric) on the raw body.
   * Reject old timestamps (replay window).
   * Store processed event ids for deduplication.
   * Exempt only the webhook path from CSRF, and document it.
4. **Access only after confirmation:** Grant access in the same transaction
   that records the confirmed payment, never from the client.
5. **Reconciliation:** A daily job comparing the provider's settlements with
   local records, alerting on mismatches.
6. **No card data in the app:** Use the provider's hosted page or widget.
7. **Legal prerequisites:** A public offer, refund policy and receipts as
   required where the business operates.
