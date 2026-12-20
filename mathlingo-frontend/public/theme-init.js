// Applies the saved appearance before the first paint, so the page does not flash
// (docs/APPEARANCE.md). A separate file rather than an inline <script>: the
// Content-Security-Policy allows scripts from 'self' only (app/security.py).
// Mirrors src/appearance/{registry,storage,apply}.ts — appearance.test.ts runs
// this file and the TypeScript code on the same storage cases and compares <html>.
//   .dark — dark scheme (standard Tailwind convention);
//   data-style — absent = Classic; data-accent — absent = brand indigo;
//   .ml-reduce-motion / .ml-reduce-transparency — explicit user choice.
// Keys: "mathlingo.appearance" (active) → legacy "mathlingo.theme" → oldest
// "theme" (inverted meaning, read once, flipped). Unknown values fall back to
// the defaults; a migrated user always gets the Classic style.
(function () {
  var root = document.documentElement;
  var SCHEMES = ['light', 'dark', 'system'];
  var STYLES = ['classic', 'glass', 'soft', 'minimal'];
  var ACCENTS = ['indigo', 'violet', 'teal', 'rose'];
  var a = { scheme: 'system', style: 'classic', accent: 'indigo', motion: 'system', transparency: 'system' };
  function pick(list, v, d) { return typeof v === 'string' && list.indexOf(v) >= 0 ? v : d; }
  try {
    var raw = localStorage.getItem('mathlingo.appearance');
    var o = null;
    if (raw) { try { o = JSON.parse(raw); } catch (e) { o = null; } }
    if (o && typeof o === 'object') {
      a.scheme = pick(SCHEMES, o.scheme, 'system');
      a.style = pick(STYLES, o.style, 'classic');
      a.accent = pick(ACCENTS, o.accent, 'indigo');
      a.motion = pick(['system', 'reduced'], o.motion, 'system');
      a.transparency = pick(['system', 'reduced'], o.transparency, 'system');
    } else {
      var saved = localStorage.getItem('mathlingo.theme');
      if (saved === 'light' || saved === 'dark') a.scheme = saved;
      else {
        var legacy = localStorage.getItem('theme');
        if (legacy === 'light') a.scheme = 'dark';
        else if (legacy === 'dark') a.scheme = 'light';
      }
    }
  } catch (e) { /* storage blocked */ }
  var osDark = !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  var dark = a.scheme === 'system' ? osDark : a.scheme === 'dark';
  if (dark) root.classList.add('dark'); else root.classList.remove('dark');
  root.style.colorScheme = dark ? 'dark' : 'light';
  if (a.style === 'classic') root.removeAttribute('data-style'); else root.setAttribute('data-style', a.style);
  if (a.accent === 'indigo') root.removeAttribute('data-accent'); else root.setAttribute('data-accent', a.accent);
  if (a.motion === 'reduced') root.classList.add('ml-reduce-motion'); else root.classList.remove('ml-reduce-motion');
  if (a.transparency === 'reduced') root.classList.add('ml-reduce-transparency'); else root.classList.remove('ml-reduce-transparency');
})();
