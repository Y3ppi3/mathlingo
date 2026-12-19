# Changelog

## Unreleased: AI Gateway, Chubzik 3.0, platform features (2026-12-19)

Details: `docs/PLATFORM_AUDIT.md` (audit, defect list, work log), `docs/AI_*.md`,
`docs/FEATURE_FLAGS.md`, `docs/SYSTEM_HEALTH.md`, `docs/PRODUCTION_READINESS.md`;
verification in `docs/TEST_REPORT.md`. Migrations: `b7c1d2e3f4a5`, `c8d3e4f5a6b7`, `d9e4f5a6b7c8`.

### Added

* AI Gateway (`app/ai/`): 14 providers + a test adapter (OpenAI, Anthropic, DeepSeek, GigaChat, Gemini,
  xAI, Mistral, Qwen/DashScope, YandexGPT, OpenRouter, Ollama, LM Studio, vLLM,
  OpenAI-compatible, test adapter); AES-256-GCM secrets with key rotation; SSRF guard
  with DNS pinning; model registry; per-purpose routes with bounded retries, jitter,
  circuit breaker and fallback; atomic budgets; metadata-only request log.
* Admin «Искусственный интеллект» section with 9 tabs, including Playground with a
  deterministic math suite, prompt registry (versions, diff, preview, rollback),
  usage and limits.
* Chubzik 3.0: modes deterministic / hybrid / ai / off; AI explanations behind the
  `ai_assistant` flag (off by default); cancel button; answer-leak filter.
* Content Studio: `gateway` orders processed by `python -m app.worker`
  (leases, attempts, recovery), math and duplicate checks, idempotency keys, retry.
* Feature flags with role/group/user rules, change log and confirmation for critical
  flags; maintenance mode.
* Student feedback (7 categories), staff inbox, notification center.
* `/readyz`, `X-Request-ID`, JSON logs (`LOG_FORMAT=json`), «Система» page.

### Fixed

* Theme inversion: `.dark` now means dark; the legacy `theme` value is migrated once.
* AI order stuck in `processing` after an unexpected error (now `failed`).
* Race in the monthly AI quota (conditional UPDATE).
* SQL parameters could appear in error logs (`hide_parameters` outside local).
* Teachers could read feedback from all students (now superadmin/content_manager only).

### Changed

* `/admin/ai-queue` redirects to `/admin/ai/content`.
* Chubzik mode `off` now hides hints entirely (API answers 409 `assistant_off`).
* Header: notification bell; nav link padding reduced on 640–1023 px.

## Unreleased: games audit, learning maps, admin panel (2026-12-16)

Details: `docs/GAMES_AUDIT.md`, `docs/LEARNING_ARCHITECTURE.md`, `docs/ADMIN_PANEL.md`;
verification in `docs/TEST_REPORT.md`.

### Fixed

* PostgreSQL: the student learning route and the admin student profile returned 500
  (`could not identify an equality operator for type json`) for students with a
  successful scenario-game attempt. Completed games are now deduplicated by scenario
  id instead of `DISTINCT` over a JSON column. Backend tests can run on PostgreSQL
  via `TEST_DATABASE_URL`, the e2e stand via `E2E_DATABASE_URL`.
* Five scenario games ("Падение производных", "Сборка интегралов", "Приближение",
  "Наполнение", "Наклон") no longer fail with "сценарий не опубликован": validated
  built-in content is served when no admin scenario is published. An admin-withdrawn
  scenario or an unpublished game stays restricted.
* Math: equivalent answers marked wrong in DerivFall (d3, d8, d10); distractors equal
  to correct parts in IntegralBuilder (i2, i4); SeriesFilling vessel scale for
  non-numeric answers (π²/6, ln 2). Migration fixes existing rows only where the old value is unchanged.
* Subject map without an adventure map is no longer a dead end; games launch at
  `/games/{id}` without guessing the subject (old `/subject/…/game/…` links still work).
* Catalog load failure is shown as an error, not as "no games".

### Changed

* Practice games with options: a wrong first answer shows a hint and allows a second
  try for half points; the answer is revealed with an explanation only after the second
  miss. DerivFall (timed drill) and assessments keep their policies.
* Admin navigation grouped (Learning / Content / Analytics / Administration); the
  sidebar collapses on narrow screens. "Учащиеся" (account management) moved to
  "Учётные записи".

### Added

* Game status (published/archived), learning maps with drafts, validation, versions
  and a default map; student groups; assignments of games or map versions to students
  or groups with evidence-based completion; student route with fallback
  individual → group → default → automatic → catalog.
* Admin sections: overview of what needs attention, games registry with preview,
  map editor, groups, assignments, student profiles. Game preview reuses the real
  game components and writes nothing.
* Student "Мой маршрут" and "Задания" on the games hub.
* Migration `aa15a3bb0067` (tested on PostgreSQL 17 up/down/up).
* i18n namespaces `learning` and `adminLearning` (ru, en, de, zh-Hans).
* Tests: `tests/test_learning.py`, `builtinContent.test.ts`, `practiceAttempt.test.ts`,
  `learningContext.test.ts`, browser `games-smoke.cjs` and `learning-flow.cjs`.

## Unreleased: Android client, phase 1 (2026-12-16)

Details: `docs/ANDROID_CLIENT.md`; verification in `docs/TEST_REPORT.md`
("Android-клиент, фаза 1").

### Added

* Android client built with Tauri 2.13 (`mathlingo-frontend/src-tauri`):
  package `space.mathlingo.app`, version 0.1.0 (versionCode 1), minSdk 26,
  target/compile SDK 37, arm64-v8a (plus x86_64 in debug builds for
  emulators). The shared React frontend is bundled into the APK
  (`npm run build:android` → `dist-android`) and served locally from
  `https://app.mathlingo.space`.
* Launcher and adaptive icons generated from the approved Chubzik app icon;
  splash and system bars use the app background.
* Platform layer `src/platform`: a build-time `IS_ANDROID_APP` flag, so the
  web bundle carries no Tauri code. Android-only behaviour:
  * system Back closes an open modal, asks for a second press to leave an
    exercise or to exit from the root screen, otherwise goes back in history;
  * external https links open in the system browser;
  * offline / server-unreachable banner with retry;
  * on resume after 30 s in background the session is revalidated, and CSS
    animations pause while the app is hidden.
* Native shell: the webview may only load the app's own origin (other https
  pages open in the browser, other schemes are dropped); insets for system
  bars, display cutouts and the keyboard; the cookie store is flushed on
  pause; app data backup and device transfer are disabled.
* npm scripts: `build:android`, `dev:android`, `android:init`,
  `android:dev`, `android:studio`, `android:build:debug`,
  `android:build:release`.
* `tests/e2e/android-origin.cjs` with `android_origin_proxy.py`: the
  session flow (login, CSRF, restart, expiry, logout, account switch, CSP)
  in the app's origin model, in Chromium.

### Changed

* Production config: `CORS_ORIGINS=https://app.mathlingo.space` in
  `docker-compose.prod.yml` and `render.yaml`. This is the only backend-side
  change, and it is configuration only: the app is the same site as the API,
  so the existing `SameSite=Strict` HttpOnly cookie and CSRF flow work
  unchanged.
* `vite.config.ts`: in `android` mode, stale files under `public/temp` are
  left out of the app bundle. ESLint ignores `dist-android` and `src-tauri`.

## Unreleased: Chubzik motion refinement (2026-12-16)

Details: `docs/MASCOT_SYSTEM.md` ("Один Чубзик — много мест", "Анимация"),
`docs/TEST_REPORT.md` (Phase 3, before/after numbers).

### Changed

* Motion is driven by a two-stage critically damped spring (`spring.ts`)
  instead of timed tweens. It runs on fixed 1 ms substeps, so it behaves the
  same at any frame rate. A frame longer than 250 ms (background tab)
  snaps to rest. A retarget keeps the current position and velocity, so an
  interrupted flight continues from where it is.
* While seated on a content anchor, the layer uses document coordinates
  (`position: absolute`), so the browser scrolls it together with the page.
  This removes the one-frame lag behind scroll (final probe, old build: up
  to 6–9 px during slow scroll and one frame left at the old place, 1830–3667 px
  away, after an instant page jump; now ≤ 0.01 px).
* Anchor selection is section-based, with hysteresis:
  * a reading line that shifts toward the end of the page;
  * enter, keep and leave bands;
  * a return lock on the place just left;
  * no new places accepted during fast scroll.
  This removes the ping-pong at section boundaries (±90 px oscillation at
  six boundaries, 1440 px: 23 returns → 0).
* There are now three transit types: place, hop (fade out where it was,
  appear at the target) and a short flight. Chubzik no longer flies across
  the whole viewport, and no longer hovers at stale coordinates after a page
  jump or route change (login → dashboard: 4 stale frames → 0).
* The dashboard welcome ↔ header pair is driven by centers, with a
  log-space size interpolation and no flips at the ends. The full body
  turns into the head gradually (`--ck-compact`) instead of an instant icon
  swap at 46 px.
* Secondary motion:
  * the body leans in the direction of motion (anticipation);
  * it stretches with speed and squashes on landing;
  * ears and tuft follow through.
* Animations:
  * every keyframe starts and ends at the rest pose;
  * idle is layered (breathing, blink, ear twitch, glance, posture);
  * the wave moves only the paw, with a stand-in rest paw so no frame is
    missing it;
  * celebrate is one controlled jump with squash and stretch;
  * expression changes use a short blink-swap (90 + 160 ms);
  * reactions last whole motion cycles.
* Landing demo: the hint text appears immediately. Chubzik thinks for about
  0.45 s, then points with a lightbulb.

### Fixed

* On a non-scrolling page (login), the reading line no longer jumps to the
  bottom of the window, so Chubzik sits at the form again. Anchors outside
  a `<section>` use `<main>` as their section.
* After a window resize or rotation, the anchor just left can be selected
  again right away. A degenerate viewport (< 50 px) is ignored.
* The return lock is cleared for good once the scroll leaves its band.
  Before, it re-armed on coming back to the same scroll position. If the
  place had been left without scrolling (a briefly short window), Chubzik
  then stayed stuck in the header at the top of the landing page.
* Header → hero at the top of the page, 1440 px, no longer crosses the
  "MathLingo" heading. Before a flight, the spring is simulated per leading
  axis against the text and controls in the viewport (`pickRoute`,
  `coverCost`). A cleaner axis wins; if every path would cover text, the
  flight becomes a hop. At 1440 px the header slot sits left of the logo
  and the heading lies between the header and the hero slot, so this case
  is now a hop. At 768 px the hero is right under the header and stays a
  flight.

### Tests

* `tests/e2e/mascot-motion.cjs` and `motion-probe.cjs` measure jumps,
  scroll lag, flips, long flights, text overlap, stale coordinates, reduced
  motion, long tasks and dropped frames at 1440, 768 and 375 px.
* `mascot-record.cjs` and `frames-to-gif.py` produce screencast recordings.
* New unit tests cover the spring, selection, transit choice, pair
  geometry and resize handling, path cost and route choice, and the return
  lock after scrolling away.
* `MM-L14` checks header → hero at the top of the landing page at every
  width: no frame covers text by more than 25 %, and touches stay at or below 3 %
  of frames.

## Unreleased: Chubzik 2.0 (2026-12-15)

Details: `docs/MASCOT_SYSTEM.md`, `docs/BRAND_IDENTITY.md`,
`docs/LEARNING_ASSISTANT.md` (coverage matrix), `docs/TEST_REPORT.md`.

### Added

* Chubzik V2, redrawn from the approved reference sheets. It has a round
  cream body, turquoise ears, a two-lobed tuft, two whiskers per side and no
  plus signs. One renderer with separate layers: 9 palettes, 8 styles,
  40 expressions, 13 props and 28 motions, each with its own keyframes. A
  priority controller (travel > reaction > scene > idle) cancels stale
  timers.
* "One mascot, many places". A single renderer lives in a fixed transition
  layer, and pages reserve fixed-size anchors, so there is no layout shift.
  * Landing: the mascot travels hero → demo → features → CTA, and back on
    scroll-up. The header is the fallback.
  * Dashboard: the mascot moves between the welcome area and the header, tied
    to the scroll position.
  * Reduced motion makes it snap to place instead of flying. The layer does
    not capture clicks.
* "My Chubzik" in profile settings: palette and style, live preview, an
  expression and motion preview, an animations toggle, reset, save and
  discard. Draft and saved states are separate; failed saves can be retried
  and roll back.
  * Stored on the server: `PUT /api/me/mascot` and `GET /api/me` → `mascot`.
    Migration `e3b8c41f7a20` adds three nullable columns.
  * Guests and signed-out users see the classic look. Nothing is stored in
    `localStorage`.
* Brand:
  * a two-colour MathLingo wordmark with a curved turquoise underline;
  * V2 favicon (SVG plus a PNG fallback), apple-touch icon, manifest icons and
    `manifest.webmanifest`;
  * a personalised tab icon for signed-in students, set as a `data:` SVG.
    The CSP is unchanged.
* Interactive landing demo. It has a real answer field with no prefilled
  answer, client-side checking, three curated hints that contain no numbers,
  and mascot reactions. It makes no API calls.
* A neutral, hint-free mascot note in the skill diagnostic and the pre/post
  quizzes (restricted assessment modes).
* A dev-only gallery (`gallery.html`) that uses the production renderer. It
  is not part of the build.
* Brand exporter `scripts/export-brand.tsx` (V2) and PNG renderer
  `scripts/render-icons.cjs`. puppeteer-core is not a dependency.
* Browser scenario `tests/e2e/mascot-journey.cjs`.

### Changed

* The header shows the V2 mascot anchor and the wordmark instead of
  `logo.png` and the purple gradient text. Logo routing (BUG-001) is
  unchanged. The footer shows only the wordmark.
* The dashboard and landing page no longer render separate mascots. One
  character travels between their sections.
* Translations for the new mascot, demo and assistant strings are added in all
  four languages. The old demo script keys are removed.

### Archived (moved, not overwritten)

* V1 app logos and favicon → `src/assets/mascot/legacy/v1/`.
* V1 brand sheets and logo concepts A/B/C → `docs/brand/legacy/v1/`.
* V1 generator and palettes → `scripts/legacy/`.

## Unreleased: languages, cookie consent, mascot and hint assistant (2026-12-15)

Details: `docs/INTERNATIONALIZATION.md`, `docs/COOKIE_CONSENT.md`,
`docs/BRAND_IDENTITY.md`, `docs/MASCOT_SYSTEM.md`, `docs/LEARNING_ASSISTANT.md`,
`docs/TECHNICAL_DEBT_CLEANUP.md`, `docs/TEST_REPORT.md`.

### Added

* Interface in Russian (default), English, German and Simplified Chinese.
  Built on i18next with lazy-loaded languages, typed keys and plural forms.
  Switchers sit in the footer and in the avatar menu. The choice is saved on
  the device for guests and in the account for students (`PUT /api/me/locale`,
  migration `d7a3e5b19c42`). `<html lang>` follows the language.
* Cookie consent: a banner, a settings dialog and withdrawal from the footer.
  The only optional category is the Google-hosted Nunito font, which is no
  longer requested before consent. Consent records are versioned. No legal
  texts are included: they are for the owner to supply.
* Chubzik, the mascot, redrawn from the approved reference art (no plus
  signs). It is an SVG component with 10 states, 3 palettes and an emo
  variant. Animation is CSS only, respects reduced motion and pauses
  offscreen.
* Hint assistant in the exam trainer, server-side and deterministic. It gives
  four levels (idea, method, next step, a worked analogue with different
  numbers) and never reveals the answer. It requires sign-in, is CSRF
  protected and rate limited (`POST /api/exam/tasks/{id}/hint`). It offers
  help after two wrong answers; the offer can be turned off. Using hints costs
  no points.
* New landing page with the mascot and an animated hint demo.
* Three logo concepts with all variants, icons and a local comparison page in
  `docs/brand/`. The production logo is unchanged until the owner chooses.
* Local browser scenarios in `mathlingo-frontend/tests/e2e/`.

### Removed

* `utils/LocalUserStorage.ts` (`saveLocalUserData`, `updateLocalUserData`,
  `getLocalUserData`, `initUserDataSync`). The purge of the old keys by
  explicit list is kept.

### Fixes

* A profile request that finished after sign-out could show the old profile
  on the login page.
* The profile menu re-opened when the avatar was clicked to close it.
* A guest's language choice is carried into an account that has none.
* On phones narrower than 420 px the guest header overlapped: the wordmark ran
  into "Log in" and the sign-up button was cut off. Below that width the
  header now shows only the mark.

### Dependencies

* `i18next`, `react-i18next`.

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
