# UI/UX Audit

Date: 2026-12-15.

* **Product:** A Russian-language maths learning platform for school pupils and
  students. The main journeys are: home page, registration, picking a level,
  the games catalog, playing a game, the exam trainer and tutors. Staff use a
  separate admin panel.
* **Brand:** Deliberately playful and "tactile": 3D buttons (`btn-3d`), the
  Nunito font, a cat mascot, the Duolingo-inspired palette (`feather`, `macaw`,
  `fox`, ...), light and dark themes. The audit keeps this identity. It removes
  what does not carry meaning (decoration, unsupported claims) instead of
  restyling the product.

## How it was checked

* **Screenshots:** The production build was served by the local backend.
  Headless Chromium took screenshots at **375, 768 and 1440 px** of 4 public
  pages and 6 student pages, plus 5 admin pages at 1440 px. The automatic
  horizontal-overflow check (`scrollWidth > innerWidth`) **found none**.
* **Accessibility:** axe-core 4 (WCAG 2.0/2.1/2.2 A+AA rules) ran on 9 pages
  before and after the changes. Automated checks find only part of the WCAG
  problems, so this is **not** a compliance claim.
* **Not covered:** No manual screen-reader pass and no real touch devices.

## Checklist

| ID | Original problem | Where | Change | Justification | Verification |
|---|---|---|---|---|---|
| UI-01 | Gradient text on the hero brand name, gradient icon tiles in feature cards, gradient CTA banner | `pages/Home.tsx` | Replaced with the solid brand colour (`text-brand`, `bg-brand`) and solid palette tiles | Gradients added no hierarchy; solid brand colour reads the same in both themes | FIXED, screenshots home-375/768/1440 |
| UI-02 | Icons next to text without `aria-hidden`; decorative `Zap` and `GraduationCap` icons | Home | Removed the decorative icons; remaining icons in links and buttons are `aria-hidden` | Icons duplicated adjacent text for screen readers | FIXED (Home). Other pages: NOT TESTED item by item. axe reported no `button-name` or `link-name` violations on 9 pages |
| UI-03 | Pure white backgrounds | Global | No change | Light theme already alternates `white` and `gray-50` sections; the default theme is dark | PASS |
| UI-04 | Colour consistency | `tailwind.config.js` | Semantic tokens already exist (`brand`, `feather`, `macaw`, `fox`, `cardinal`, ...). `brand.DEFAULT` darkened from `#6366F1` to `#5D5FEF` | White text on the old brand colour measured 4.46:1, below AA 4.5:1; new value 4.83:1 | FIXED. axe `color-contrast` on brand buttons resolved on home, login, register, admin login |
| UI-05 | Shadows on static elements | Home | Removed `drop-shadow-xl` on the mascot and `shadow-card-hover` on the static CTA banner | Elevation is kept for overlays and the 3D buttons, which are the brand | FIXED (Home); other pages PASS on visual review |
| UI-06 | Three equal cards | Home features, dashboard stat tiles | Kept: the three home cards now describe three real, equally important sections and link to them | Equal content, equal weight | PASS (justified) |
| UI-07 | Emoji | Game cards, greeting, mascot speech bubble | Kept | Game emoji act as game icons in the catalog and are product content; no emoji in navigation or primary buttons | PASS (justified) |
| UI-08 | Glassmorphism | — | None found | — | NOT APPLICABLE |
| UI-09 | Generic, vague copy | Home hero, features, steps, CTA | Rewrote copy to describe what the product does (one idea per game, mistakes explained, 25 games, exam trainer, tutors). Russian preserved; no i18n framework exists | Specific copy explains the product better than slogans | FIXED (Home). Em dashes elsewhere are grammatical Russian punctuation and were kept |
| UI-10 | Typography | Global | Kept Nunito (Cyrillic subset is loaded by Google Fonts) | Rounded type is part of the brand; Cyrillic renders correctly in screenshots | PASS. See the privacy note on Google Fonts in `PRODUCTION_READINESS.md` |
| UI-11 | Decorative side borders | — | None found on audited pages | — | PASS |
| UI-12 | Unsupported claims | Home hero "лучший способ учить математику"; page title "Лучший в мире способ учить математику"; feature "ИИ придумывает уникальные задачи" | Removed. The title and hero now state what the product is. The AI claim was removed because the AI provider is a mock available only to staff | Claims must be backed by functionality | FIXED |
| UI-13 | Bento grids | — | None found | — | NOT APPLICABLE |
| UI-14 | Decorative terminal or code elements | Home: three tiny (11 px) monospace "formula" chips under the mascot | Removed | Decorative, hard to read, wrapped badly at 375 px | FIXED |
| UI-15 | Generic headline | Home | "MathLingo — математика в интерактивных играх" plus a subtitle about how games work | Says what it is and for whom | FIXED |
| UI-16 | Checkmark lists | — | None found | — | NOT APPLICABLE |
| UI-17 | Pricing tiers | — | None exist; none added. The payment endpoint is a disabled placeholder with no products | Real payments are out of scope | PASS |
| UI-18 | Product demonstration | Home | Feature cards are now links into the real sections (`/games`, `/exam`, `/tutors`). README already has real screenshots | Show real functionality, not fictional | PARTIAL: an interactive demo on the home page was not added (needs product decision) |
| UI-19 | Border radii | Global | No change. `rounded-xl`, `rounded-2xl` and `rounded-3xl` are used consistently by component type (controls, cards, banners) | Coherent already | PASS |
| UI-20 | Purple on black | Dark theme | Brand indigo kept; contrast fixed via UI-04 | It is the established brand colour | PASS after the UI-04 fix |
| UI-21 | Loading, empty and error states | Lazy routes, dashboard, games hub | Not changed. Existing: spinner fallback for lazy routes, empty state on the dashboard ("Пока пусто. Начните с любой игры"), error boundary | Present on the audited journeys | PASS on audited pages; NOT TESTED exhaustively |
| UI-22 | Blurred blobs | Home: `blur-3xl` glow behind the mascot | Removed | Decorative and costly to render on mobile | FIXED |
| UI-23 | Decorative background patterns | Home: four giant fixed-position maths symbols behind all content | Removed | At 375 px they sat behind body text and lowered readability | FIXED |
| UI-24 | Sparkle or AI icons | Home "Автогенерация заданий" card with a Sigma icon advertising AI | Card replaced (see UI-12) | AI generation is not a student feature | FIXED |
| UI-25 | Looping arrow animations | CTA buttons | No looping animation found; static `ArrowRight` icons kept and marked `aria-hidden` | Static arrow on a primary action is meaningful | PASS |
| UI-26 | Terms of service / public offer | Footer | **Not added.** No approved legal text exists, and none was invented | Legal documents must come from the owner | BLOCKED: release requirement in `PRODUCTION_READINESS.md` |
| UI-27 | Privacy policy | Registration collects email and username; Google Fonts transfers visitor IPs; tutor features store personal data | **Not added** for the same reason. No consent banner added: there is no analytics | — | BLOCKED: release requirement |
| UI-28 | Hover effects on non-interactive elements | Home feature cards had `card-interactive` hover plus a scale and rotate effect while not being clickable | Cards are now links, so hover means "clickable"; the rotate/scale effect was removed. Focus: global `focus-visible` rings exist on buttons; added an explicit focus ring on the new card links | Hover must signal interactivity | FIXED (Home) |
| UI-29 | Neon or glow effects | Home glow (UI-22) | Removed | — | FIXED |
| UI-30 | Pastel and low contrast | Muted labels | Fixed the admin-login footer note (2.34:1), the games-hub section headings and footer note (3.66:1), the home footer (3.75:1) and the home CTA paragraph (3.91:1), all to AA. **Remaining:** muted `slate-500`/`gray-400` text on the dashboard, profile settings and tutors pages (axe: 7, 8 and 1 nodes) | The project mixes an inverted theme convention (`.dark` = light theme, see `index.html`) with standard Tailwind usage, so a global replace would change the other theme blindly | PARTIAL |

## Other accessibility fixes

* `<html lang="en">` → `lang="ru"`: screen readers used English pronunciation
  for Russian text (WCAG 3.1.1).
* The username field in profile settings had a visual label that was not
  associated with the input (axe `label`, critical). Fixed with `htmlFor`.
* Already present and verified:
  * `prefers-reduced-motion` support (`index.css`).
  * Global `focus-visible` rings.
  * A meta description is now set.

## axe-core results

| Page | Before | After |
|---|---|---|
| Home | color-contrast (4 nodes) | color-contrast (0) |
| Login, register | color-contrast (2, 1) | 0 |
| Admin login | color-contrast (2) | 0 |
| Games hub | color-contrast (4) | 0 |
| Dashboard | color-contrast (7), link-in-text-block (2) | Unchanged: open (UI-30) |
| Profile settings | color-contrast (8), label (1, critical) | label fixed; color-contrast (8) open |
| Tutors | color-contrast (1) | Open |
| Exam | 0 | 0 |

All "after" values were measured on the final production build.

## Design-system notes

The project already has a single design system: Tailwind tokens in
`tailwind.config.js`, component classes (`btn-3d`, `card-interactive`,
`card-soft`) in `index.css`, and reusable `components/ui`. No second system
was introduced. Recommended next steps, not done here:

1. Replace the inverted `.dark` convention with a standard one, so contrast can
   be fixed with tokens rather than per element.
2. Add semantic text tokens (`text-muted`, `text-subtle`) with verified contrast
   in both themes.
3. Self-host Nunito.
4. `public/favicon.svg` and `public/temp/*` weigh 328 KB each. The favicon is
   downloaded on every first visit and should be optimised. `public/temp` looks
   unused.
